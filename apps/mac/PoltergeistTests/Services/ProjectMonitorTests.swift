import Foundation
import Testing

@testable import Poltergeist

extension Tag {
    @Tag static var services: Self
    @Tag static var integration: Self
}

@Suite("Project monitoring", .tags(.services, .integration))
@MainActor
final class ProjectMonitorTests {
    let directory: URL
    let monitor: ProjectMonitor

    init() throws {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        monitor = ProjectMonitor(directory: directory.path)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    deinit {
        try? FileManager.default.removeItem(at: directory)
    }

    private func write(_ file: String, target: String, status: String = "success") throws {
        let json = """
            {
                "version": "1.0", "projectName": "my-project", "projectPath": "/test/my-project",
                "target": "\(target)", "configPath": "/test/my-project/poltergeist.config.json",
                "process": {
                    "pid": 1234, "isActive": true,
                    "startTime": "2025-01-01T10:00:00.000Z", "lastHeartbeat": "2025-01-01T10:05:00.000Z"
                },
                "lastBuild": {
                    "status": "\(status)", "timestamp": "2025-01-01T10:04:30.000Z",
                    "startTime": "2025-01-01T10:04:00.000Z", "gitHash": "abc123", "buildTime": 30.5,
                    "currentPhase": "compiling", "estimatedDuration": 35
                },
                "appInfo": {"bundleId": "com.test.app"}
            }
            """
        try json.write(
            to: directory.appendingPathComponent(file), atomically: true, encoding: .utf8)
    }

    @Test("A failing CLI test target has no application metadata")
    func failedTests() throws {
        let json = """
            {
                "version":"1.0","projectPath":"/work/sample","projectName":"sample",
                "target":"suite","targetType":"test","configPath":"/work/sample/.poltergeist.json",
                "process":{"pid":42,"isActive":true,"hostname":"example",
                    "startTime":"2025-01-01T10:00:00.000Z","lastHeartbeat":"2025-01-01T10:05:00.000Z"},
                "lastBuild":{"status":"failure","timestamp":"2025-01-01T10:04:00.000Z",
                    "errorSummary":"test failed","duration":1100,"buildTime":1.1}
            }
            """
        let file = directory.appendingPathComponent("sample-70918271-suite.state")
        try json.write(to: file, atomically: true, encoding: .utf8)
        monitor.scanForProjects()
        let project = try #require(monitor.projects.first)
        let build = try #require(project.targets["suite"]?.lastBuild)
        #expect(project.overallStatus == .failed)
        #expect(build.status == "failed")
        #expect(build.errorSummary == "test failed")
        #expect(build.buildTime == 1.1)
        let record = try JSONDecoder().decode(PoltergeistState.self, from: Data(json.utf8))
        #expect(record.appInfo == nil)
        #expect(record.lastBuild?.status == "failure")
    }

    @Test("One scan groups hyphenated targets and ignores bad files")
    func scan() throws {
        try write("my-project-a1b2c3d4-main-app.state", target: "main-app")
        try write("my-project-a1b2c3d4-tests.state", target: "tests", status: "failed")
        try write("my-project-a1b2c3d4-lib.state", target: "lib", status: "building")
        for name in [
            "invalid.state", "bad-1234-app.state", "bad-123456789-app.state",
            "bad-ZZZZZZZZ-app.state", "bad-12345678.state", "bad-12345678-app.log",
        ] {
            try write(name, target: "invalid")
        }
        let corrupt = directory.appendingPathComponent("bad-12345678-app.state")
        try Data("{".utf8).write(to: corrupt)
        #expect(throws: DecodingError.self) {
            try JSONDecoder().decode(PoltergeistState.self, from: Data(contentsOf: corrupt))
        }

        monitor.scanForProjects()
        #expect(monitor.projects.count == 1)
        let project = try #require(monitor.projects.first)
        #expect(project.path == "/test/my-project")
        #expect(project.name == "my-project")
        #expect(project.hash == "a1b2c3d4")
        #expect(project.sortedTargets.map(\.key) == ["lib", "main-app", "tests"])
        #expect(project.overallStatus == .failed)
        let target = try #require(project.targets["main-app"])
        #expect(!target.isActive)
        #expect(target.lastBuild?.status == "success")
        #expect(target.lastBuild?.gitHash == "abc123")
        #expect(target.lastBuild?.buildTime == 30.5)
        #expect(monitor.buildQueue.activeBuilds.map(\.target) == ["lib"])
        #expect(monitor.buildQueue.activeBuilds.first?.currentPhase == "compiling")
        monitor.scanForProjects()
        #expect(monitor.buildQueue.activeBuilds.count == 1)
    }

    @Test("Removal prefers the current filename and keeps other candidates")
    func remove() throws {
        let current = "my-project-12345678-app.state"
        let fallback = "my-project-app-12345678.state"
        try write(current, target: "app")
        try write(fallback, target: "app")
        monitor.scanForProjects()
        let project = try #require(monitor.projects.first)
        monitor.removeProject(project)
        #expect(try FileManager.default.contentsOfDirectory(atPath: directory.path) == [fallback])
        monitor.removeProject(project)
        #expect(try FileManager.default.contentsOfDirectory(atPath: directory.path).isEmpty)
    }
}

@Suite("Build activity", .tags(.services, .unit))
@MainActor
struct BuildStatisticsTests {
    let now = Date(timeIntervalSince1970: 1_750_000_000)

    @Test(
        "The five-minute heartbeat boundary",
        arguments: [
            (299.999, false), (300, false), (300.001, true), (3600, true),
        ])
    func staleness(secondsAgo: TimeInterval, stale: Bool) {
        let state = TargetState(
            target: "app", isActive: true, lastHeartbeat: now.addingTimeInterval(-secondsAgo),
            lastBuild: nil, icon: nil)
        #expect(state.isStale(at: now) == stale)
        #expect(TargetState.isStale(heartbeat: nil, at: now))
    }

    @Test("Statistics exclude the 24-hour boundary and include failed durations")
    func totals() {
        func build(_ age: TimeInterval, _ duration: TimeInterval, _ status: String)
            -> CompletedBuild
        {
            let end = now.addingTimeInterval(-age)
            return CompletedBuild(
                target: "app", project: "project", startedAt: end.addingTimeInterval(-duration),
                completedAt: end, status: status, duration: duration, errorSummary: nil,
                gitHash: nil)
        }
        let success = build(60, 30, "success")
        let stats = BuildStatistics(
            history: [success, build(7200, 15, "failed"), build(86400, 10, "success")],
            active: 2, now: now)
        #expect(stats.totalBuilds24h == 2)
        #expect(stats.successfulBuilds24h == 1)
        #expect(stats.averageBuildTime == 22.5)
        #expect(stats.currentActiveBuilds == 2)
        #expect(stats.successRate == 0.5)
        #expect(BuildStatistics(history: [success], active: 0, now: now).successRate == 1)
        let empty = BuildStatistics(history: [], active: 0, now: now)
        #expect(empty.successRate == 1)
        #expect(empty.averageBuildTime == 0)
    }
}
