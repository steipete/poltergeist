import Foundation
import Testing
import UserNotifications

@testable import Poltergeist

@Suite("Build notifications", .tags(.services, .unit))
@MainActor
struct NotificationManagerTests {
    let project = Project(path: "/test/app", name: "Example", hash: "12345678")

    @Test("Successful build includes the target and project without sound when muted")
    func success() throws {
        let content = try #require(
            NotificationManager.createNotificationContent(
                project: project, target: "cli", status: "success", errorSummary: nil,
                soundEnabled: false
            ))
        #expect(content.title == "Poltergeist: Example")
        #expect(content.subtitle == "cli build succeeded")
        #expect(content.body == "Build completed successfully")
        #expect(content.userInfo["projectPath"] as? String == project.path)
        #expect(content.userInfo["target"] as? String == "cli")
        #expect(content.sound == nil)
    }

    @Test(
        "Failed builds include diagnostics or the default message",
        arguments: [nil, "Missing dependency"] as [String?])
    func failure(summary: String?) throws {
        let content = try #require(
            NotificationManager.createNotificationContent(
                project: project, target: "tests", status: "failed", errorSummary: summary,
                soundEnabled: true
            ))
        #expect(content.subtitle == "tests build failed")
        #expect(content.body == (summary ?? "Build failed with errors"))
        #expect(content.sound != nil)
    }

    @Test(
        "Other build events have no notification",
        arguments: ["building", "idle", "cancelled", "timeout"])
    func silent(status: String) {
        let content = NotificationManager.createNotificationContent(
            project: project, target: "app", status: status, errorSummary: nil, soundEnabled: true
        )
        #expect(content == nil)
    }
}
