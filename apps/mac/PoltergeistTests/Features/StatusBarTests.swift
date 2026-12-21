import AppKit
import Foundation
import Testing

@testable import Poltergeist

// MARK: - Test Tags
extension Tag {
    @Tag static var features: Self
    @Tag static var ui: Self
}

// MARK: - Status Bar Tests
@Suite("Status Bar Tests", .tags(.features, .ui))
@MainActor
struct StatusBarTests {
    // MARK: - Status Bar Icon Tests

    @Test(
        "Status bar icon state mapping",
        arguments: [
            (Project.BuildStatus.idle, "circle.dotted", NSColor.systemGray),
            (Project.BuildStatus.building, "arrow.triangle.2.circlepath", NSColor.systemBlue),
            (Project.BuildStatus.success, "checkmark.circle.fill", NSColor.systemGreen),
            (Project.BuildStatus.failed, "xmark.circle.fill", NSColor.systemRed),
        ])
    func testStatusBarIconMapping(
        status: Project.BuildStatus,
        expectedIcon: String,
        expectedColor: NSColor
    ) {
        #expect(status.icon == expectedIcon)
        #expect(status.color == expectedColor)
    }

    @Test("Status bar icon creation")
    func testStatusBarIconCreation() throws {
        let statuses: [Project.BuildStatus] = [.idle, .building, .success, .failed]

        for status in statuses {
            let iconName = status.icon
            let color = status.color

            let image = NSImage(systemSymbolName: iconName, accessibilityDescription: nil)
            #expect(image != nil)

            // Dynamic system colors must be resolved before inspecting their color space.
            let resolvedColor = try #require(color.usingColorSpace(.deviceRGB))
            #expect(resolvedColor.colorSpace == .deviceRGB)
        }
    }

    @Test(
        "Relative age respects the row and detail boundaries",
        arguments: [
            (-1, "now", "just now"),
            (0, "0s ago", "just now"),
            (59, "59s ago", "just now"),
            (60, "1m ago", "1m ago"),
            (3599, "59m ago", "59m ago"),
            (3600, "1h ago", "1h ago"),
            (86400, "1d ago", "1d ago"),
        ])
    func buildAge(seconds: Int, detail: String, row: String) {
        let now = Date(timeIntervalSince1970: 100000)
        let date = now.addingTimeInterval(-Double(seconds))
        #expect(BuildTime.age(of: date, at: now) == detail)
        #expect(BuildTime.age(of: date, at: now, showSeconds: false) == row)
    }

    @Test("Mixed targets sort by name and failures take precedence")
    func mixedTargets() {
        var project = Project(path: "/project", name: "Example", hash: "12345678")
        let now = Date()
        for (name, status) in [("app", "success"), ("tests", "failed"), ("lib", "building")] {
            let build = BuildInfo(
                status: status, timestamp: now, errorSummary: nil, buildTime: 1,
                gitHash: nil, startTime: nil)
            project.targets[name] = TargetState(
                target: name, isActive: true, lastHeartbeat: now,
                lastBuild: build, icon: nil)
        }
        #expect(project.sortedTargets.map(\.key) == ["app", "lib", "tests"])
        #expect(project.overallStatus == .failed)
    }
}
