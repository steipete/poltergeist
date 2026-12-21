import Foundation
import Testing

@testable import Poltergeist

@Suite("Monitor preferences", .tags(.models, .unit))
@MainActor
struct PreferencesTests {
    @Test("A new instance reads persisted values and reset restores every default")
    func persistence() throws {
        let suite = "PoltergeistTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }

        let first = Preferences(defaults: defaults)
        checkDefaults(first)
        first.showNotifications = false
        first.notifyOnlyOnFailure = true
        first.launchAtLogin = true
        first.soundEnabled = false
        first.showBuildTimeInBadges = false
        first.statusCheckInterval = 15
        first.autoCleanupInactiveDays = 30

        let second = Preferences(defaults: defaults)
        #expect(!second.showNotifications)
        #expect(second.notifyOnlyOnFailure)
        #expect(second.launchAtLogin)
        #expect(!second.soundEnabled)
        #expect(!second.showBuildTimeInBadges)
        #expect(second.statusCheckInterval == 15)
        #expect(second.autoCleanupInactiveDays == 30)
        second.reset()
        checkDefaults(first)
    }

    @Test("Interval and retention values round trip without clamping")
    func numericValues() throws {
        let suite = "PoltergeistTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let preferences = Preferences(defaults: defaults)
        for interval in [-1.0, 0.1, 0.5, 1, 5, 10, 30, 60, 120, 300] {
            preferences.statusCheckInterval = interval
            #expect(defaults.double(forKey: "statusCheckInterval") == interval)
            #expect(preferences.statusCheckInterval == interval)
        }
        for days in [-5, 1, 3, 7, 14, 30, 90, 365, 1000] {
            preferences.autoCleanupInactiveDays = days
            #expect(defaults.integer(forKey: "autoCleanupInactiveDays") == days)
            #expect(preferences.autoCleanupInactiveDays == days)
        }
    }

    private func checkDefaults(_ preferences: Preferences) {
        #expect(preferences.showNotifications)
        #expect(!preferences.notifyOnlyOnFailure)
        #expect(!preferences.launchAtLogin)
        #expect(preferences.soundEnabled)
        #expect(preferences.showBuildTimeInBadges)
        #expect(preferences.statusCheckInterval == 5)
        #expect(preferences.autoCleanupInactiveDays == 7)
    }
}
