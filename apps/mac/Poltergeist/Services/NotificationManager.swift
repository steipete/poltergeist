import Foundation
import UserNotifications
import os.log

@MainActor
final class NotificationManager {
    static let shared = NotificationManager()

    private let logger = Logger(subsystem: "com.poltergeist.monitor", category: "Notifications")
    private var lastNotifiedStates: [String: String] = [:]
    private init() {
        Task {
            await requestAuthorization()
        }
    }

    private func requestAuthorization() async {
        do {
            let granted = try await UNUserNotificationCenter.current().requestAuthorization(
                options: [.alert, .sound, .badge])
            if !granted { logger.warning("Notification authorization denied") }
        } catch {
            logger.error(
                "Failed to request notification authorization: \(error.localizedDescription)")
        }
    }

    func notifyBuildStatusChange(
        project: Project, target: String, newStatus: String, errorSummary: String? = nil
    ) {
        let preferences = Preferences.shared
        guard preferences.showNotifications else { return }

        if preferences.notifyOnlyOnFailure && newStatus != "failed" { return }

        let key = "\(project.path)-\(target)"
        guard lastNotifiedStates[key] != newStatus else { return }
        lastNotifiedStates[key] = newStatus

        Task {
            guard
                let content = Self.createNotificationContent(
                    project: project,
                    target: target,
                    status: newStatus,
                    errorSummary: errorSummary,
                    soundEnabled: preferences.soundEnabled
                )
            else { return }

            let request = UNNotificationRequest(identifier: key, content: content, trigger: nil)
            do {
                try await UNUserNotificationCenter.current().add(request)
            } catch {
                logger.error("Failed to deliver notification: \(error.localizedDescription)")
            }
        }
    }

    static func createNotificationContent(
        project: Project, target: String, status: String, errorSummary: String?, soundEnabled: Bool
    ) -> UNMutableNotificationContent? {
        let content = UNMutableNotificationContent()
        content.title = "Poltergeist: \(project.name)"
        content.userInfo = ["projectPath": project.path, "target": target]

        switch status {
        case "success":
            content.subtitle = "\(target) build succeeded"
            content.body = "Build completed successfully"
            if soundEnabled {
                content.sound = .default
            }

        case "failed":
            content.subtitle = "\(target) build failed"
            content.body = errorSummary ?? "Build failed with errors"
            if soundEnabled {
                content.sound = UNNotificationSound(named: UNNotificationSoundName("Basso"))
            }

        default:
            return nil
        }

        return content
    }
}
