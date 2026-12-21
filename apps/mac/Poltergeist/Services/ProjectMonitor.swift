import Foundation
import os.log

@MainActor
@Observable
final class ProjectMonitor {
    static let defaultDirectory =
        ProcessInfo.processInfo.environment["POLTERGEIST_STATE_DIR"]
        ?? FileManager.default.temporaryDirectory.appendingPathComponent("poltergeist").path
    static let shared = ProjectMonitor(directory: defaultDirectory)
    static let projectsDidUpdateNotification = Notification.Name("ProjectsDidUpdate")

    private static let iso8601Formatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private let logger = Logger(subsystem: "com.poltergeist.monitor", category: "ProjectMonitor")
    private let poltergeistDirectory: String

    private(set) var projects: [Project] = []
    private(set) var buildQueue = BuildQueueInfo(
        queuedBuilds: [],
        activeBuilds: [],
        recentBuilds: []
    )

    private var fileWatcher: FileWatcher?
    private var updateTimer: Timer?
    private var debounceTimer: Timer?
    private var isMonitoring = false

    private var buildHistory: [CompletedBuild] = []
    private let maxHistorySize = 50

    private let debounceInterval: TimeInterval = 1.0

    private var lastBuildQueueUpdate = Date.distantPast
    private let buildStateDebounceInterval: TimeInterval = 2.0

    private var isScanning: Bool = false

    init(directory: String) {
        poltergeistDirectory = directory
    }

    func startMonitoring() {
        guard !isMonitoring else {
            logger.debug("Project monitoring already active")
            return
        }
        isMonitoring = true
        logger.info("Starting project monitoring...")

        createPoltergeistDirectory()

        scanForProjects()

        setupFileWatcher()

        // Set up periodic updates for heartbeat checks
        updateTimer = Timer.scheduledTimer(withTimeInterval: 5.0, repeats: true) { _ in
            Task { @MainActor in
                guard self.isMonitoring else { return }
                self.scanForProjects()
            }
        }
    }

    func stopMonitoring() {
        guard isMonitoring else { return }
        logger.info("Stopping project monitoring...")
        debounceTimer?.invalidate()
        debounceTimer = nil
        updateTimer?.invalidate()
        updateTimer = nil
        fileWatcher?.stop()
        fileWatcher = nil
        isMonitoring = false
    }

    private func createPoltergeistDirectory() {
        do {
            try FileManager.default.createDirectory(
                atPath: poltergeistDirectory,
                withIntermediateDirectories: true,
                attributes: nil
            )
        } catch {
            logger.error("Failed to create directory: \(error.localizedDescription)")
        }
    }

    private func setupFileWatcher() {
        fileWatcher = FileWatcher(path: poltergeistDirectory) { [weak self] in
            // Debounce rapid file changes to avoid excessive scanning on the main actor
            Task { @MainActor in
                self?.debouncedScanForProjects()
            }
        }
        fileWatcher?.start()
    }

    private func debouncedScanForProjects() {
        debounceTimer?.invalidate()

        debounceTimer = Timer.scheduledTimer(withTimeInterval: debounceInterval, repeats: false) {
            [weak self] _ in
            Task { @MainActor in
                self?.scanForProjects()
            }
        }
    }

    func scanForProjects() {
        guard !isScanning else { return }
        isScanning = true
        defer { isScanning = false }

        do {
            let files = try FileManager.default.contentsOfDirectory(atPath: poltergeistDirectory)
            var projectMap: [String: Project] = [:]
            for file in files where file.hasSuffix(".state") {
                processStateFile(file, projectMap: &projectMap)
            }
            updateProjectsList(from: projectMap)
        } catch {
            logger.error("❌ Failed to scan directory: \(error.localizedDescription)")
        }
    }

    private func processStateFile(_ file: String, projectMap: inout [String: Project]) {
        let filePath = "\(poltergeistDirectory)/\(file)"

        do {
            let data = try Data(contentsOf: URL(fileURLWithPath: filePath))
            let state = try JSONDecoder().decode(PoltergeistState.self, from: data)

            guard let hash = Self.projectHash(in: file) else {
                logger.warning("Invalid state file name: \(file)")
                return
            }
            let projectKey = "\(state.projectPath)-\(hash)"

            var project =
                projectMap[projectKey]
                ?? Project(
                    path: state.projectPath,
                    name: state.projectName,
                    hash: hash
                )

            let targetState = createTargetState(from: state)
            updateBuildQueue(from: state, targetState: targetState)
            checkForStatusChangesAndNotify(project: project, state: state, targetState: targetState)

            project.targets[state.target] = targetState
            projectMap[projectKey] = project
        } catch {
            handleStateFileError(file: file, error: error)
        }
    }

    // Project and target names may both contain hyphens. The JSON holds both names.
    private static func projectHash(in file: String) -> String? {
        let stem = file.dropLast(".state".count)
        guard let match = stem.firstMatch(of: /-([a-f0-9]{8})-/) else { return nil }
        return String(match.1)
    }

    private func createTargetState(from state: PoltergeistState) -> TargetState {
        let heartbeat = Self.iso8601Formatter.date(from: state.process.lastHeartbeat)
        let icon = IconLoader.shared.loadIcon(from: state, projectPath: state.projectPath)

        return TargetState(
            target: state.target,
            isActive: state.process.isActive
                && !TargetState.isStale(heartbeat: heartbeat, at: Date()),
            lastHeartbeat: heartbeat,
            lastBuild: state.lastBuild.map { build in
                let buildTimestamp = Self.iso8601Formatter.date(from: build.timestamp)
                let buildStartTime = build.startTime.flatMap {
                    Self.iso8601Formatter.date(from: $0)
                }

                return BuildInfo(
                    status: build.monitorStatus,
                    timestamp: buildTimestamp ?? Date(),
                    errorSummary: build.errorSummary?.isEmpty == true ? nil : build.errorSummary,
                    buildTime: build.buildTime,
                    gitHash: build.gitHash,
                    startTime: buildStartTime
                )
            },
            icon: icon
        )
    }

    private func checkForStatusChangesAndNotify(
        project: Project, state: PoltergeistState, targetState: TargetState
    ) {
        if let existingProject = projects.first(where: { $0.path == state.projectPath }),
            let existingTarget = existingProject.targets[state.target],
            let newStatus = targetState.lastBuild?.status,
            existingTarget.lastBuild?.status != newStatus
        {
            NotificationManager.shared.notifyBuildStatusChange(
                project: project,
                target: state.target,
                newStatus: newStatus,
                errorSummary: targetState.lastBuild?.errorSummary
            )
        }
    }

    private func handleStateFileError(file: String, error: Error) {
        // Skip logging errors for obviously invalid test files to reduce noise
        if file.hasPrefix("test-") || file.hasPrefix("main-queue-test-") {
            logger.debug("Skipping invalid test file: \(file)")
            return
        }

        switch error {
        case DecodingError.dataCorrupted:
            logger.warning("❌ Invalid JSON in state file: \(file)")
        case DecodingError.keyNotFound(let key, _):
            logger.warning("❌ Missing key '\(key.stringValue)' in state file: \(file)")
        case DecodingError.typeMismatch(let type, _):
            logger.warning("❌ Type mismatch for \(type) in state file: \(file)")
        case DecodingError.valueNotFound(let type, _):
            logger.warning("❌ Missing value for \(type) in state file: \(file)")
        default:
            logger.warning("❌ Failed to process state file \(file): \(error.localizedDescription)")
        }
    }

    private func updateProjectsList(from projectMap: [String: Project]) {
        let oldProjectCount = projects.count
        projects = Array(projectMap.values).sorted { $0.name < $1.name }

        if projects.count != oldProjectCount {
            logger.info("📊 Project count changed: \(oldProjectCount) → \(self.projects.count)")
        }

        cleanBuildQueueForRemovedProjects()

        NotificationCenter.default.post(name: Self.projectsDidUpdateNotification, object: nil)
    }

    private func cleanBuildQueueForRemovedProjects() {
        let names = Set(projects.map(\.name))
        let active = buildQueue.activeBuilds.filter { names.contains($0.project) }
        let queued = buildQueue.queuedBuilds.filter { names.contains($0.project) }
        let recent = buildQueue.recentBuilds.filter { names.contains($0.project) }
        guard
            active.count != buildQueue.activeBuilds.count
                || queued.count != buildQueue.queuedBuilds.count
                || recent.count != buildQueue.recentBuilds.count
        else { return }

        buildQueue = BuildQueueInfo(
            queuedBuilds: queued, activeBuilds: active, recentBuilds: recent)
        buildHistory.removeAll { !names.contains($0.project) }
    }

    func removeProject(_ project: Project) {
        var removedCount = 0
        var failedCount = 0

        for target in project.targets.keys {
            // Check the current filename first and remove at most one file per target.
            let candidates = [
                "\(project.name)-\(project.hash)-\(target).state",
                "\(project.name)-\(target)-\(project.hash).state",
                "\(project.name)_\(project.hash)_\(target).state",
                "\(project.name).\(project.hash).\(target).state",
            ]
            guard
                let file = candidates.first(where: {
                    FileManager.default.fileExists(atPath: "\(poltergeistDirectory)/\($0)")
                })
            else {
                logger.warning("State file not found for \(project.name):\(target)")
                continue
            }
            do {
                try FileManager.default.removeItem(atPath: "\(poltergeistDirectory)/\(file)")
                removedCount += 1
            } catch {
                logger.error("Failed to remove state file \(file): \(error.localizedDescription)")
                failedCount += 1
            }
        }
        logger.info(
            "Removed \(removedCount) state files for \(project.name), \(failedCount) failed")

        // Rescan after a small delay to ensure filesystem operations complete
        Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(100))
            self?.scanForProjects()
        }
    }

    func cleanupInactiveProjects() {
        logger.info("Cleaning up inactive projects...")

        let inactiveProjects = projects.filter { project in
            project.targets.values.allSatisfy { !$0.isActive }
        }

        for project in inactiveProjects {
            removeProject(project)
        }

        Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(200))
            self?.cleanBuildQueueForRemovedProjects()
        }
    }

    func refreshProjects() {
        logger.info("Refreshing projects...")
        Task { @MainActor in
            self.scanForProjects()
        }
    }

    // MARK: - Build Queue Management

    private func updateBuildQueue(from state: PoltergeistState, targetState: TargetState) {
        let projectName = state.projectName
        let targetName = state.target

        var activeBuilds = buildQueue.activeBuilds
        if let build = targetState.lastBuild, build.isBuilding {
            let active = ActiveBuild(
                target: targetName,
                project: projectName,
                startedAt: build.startTime ?? build.timestamp,
                estimatedDuration: state.lastBuild?.estimatedDuration,
                progress: build.buildProgress,
                currentPhase: state.lastBuild?.currentPhase
            )
            if let index = activeBuilds.firstIndex(where: {
                $0.target == targetName && $0.project == projectName
            }) {
                activeBuilds[index] = active
            } else {
                activeBuilds.append(active)
            }
        } else {
            activeBuilds.removeAll { $0.target == targetName && $0.project == projectName }

            if let build = targetState.lastBuild {
                addCompletedBuild(
                    target: targetName,
                    project: projectName,
                    build: build
                )
            }
        }

        let newBuildQueue = BuildQueueInfo(
            queuedBuilds: buildQueue.queuedBuilds,
            activeBuilds: activeBuilds,
            recentBuilds: Array(buildHistory.prefix(10))
        )

        // Only debounce changes that leave activity and the active count unchanged.
        let now = Date()
        if buildQueue.activeBuilds.count != newBuildQueue.activeBuilds.count
            || buildQueue.hasActivity != newBuildQueue.hasActivity
            || now.timeIntervalSince(lastBuildQueueUpdate) >= buildStateDebounceInterval
        {
            buildQueue = newBuildQueue
            lastBuildQueueUpdate = now
        }
    }

    private func addCompletedBuild(target: String, project: String, build: BuildInfo) {
        let isDuplicate = buildHistory.contains { completedBuild in
            completedBuild.target == target && completedBuild.project == project
                && abs(completedBuild.completedAt.timeIntervalSince(build.timestamp)) < 1.0
        }

        if !isDuplicate {
            let completedBuild = CompletedBuild(
                target: target,
                project: project,
                startedAt: build.startTime ?? build.timestamp,
                completedAt: build.timestamp,
                status: build.status,
                duration: build.buildTime ?? 0,
                errorSummary: build.errorSummary,
                gitHash: build.gitHash
            )

            buildHistory.insert(completedBuild, at: 0)

            if buildHistory.count > maxHistorySize {
                buildHistory = Array(buildHistory.prefix(maxHistorySize))
            }

            logger.debug("Added completed build: \(project):\(target) - \(build.status)")
        }
    }

    func getBuildStatistics() -> BuildStatistics {
        BuildStatistics(history: buildHistory, active: buildQueue.activeBuilds.count)
    }
}

struct BuildStatistics {
    let totalBuilds24h: Int
    let successfulBuilds24h: Int
    let averageBuildTime: TimeInterval
    let currentActiveBuilds: Int

    init(history: [CompletedBuild], active: Int, now: Date = Date()) {
        let cutoff = now.addingTimeInterval(-24 * 60 * 60)
        let recent = history.filter { $0.completedAt > cutoff }
        totalBuilds24h = recent.count
        successfulBuilds24h = recent.filter { $0.wasSuccessful }.count
        averageBuildTime =
            recent.isEmpty ? 0 : recent.reduce(0) { $0 + $1.duration } / Double(recent.count)
        currentActiveBuilds = active
    }

    var successRate: Double {
        totalBuilds24h == 0 ? 1.0 : Double(successfulBuilds24h) / Double(totalBuilds24h)
    }
}
