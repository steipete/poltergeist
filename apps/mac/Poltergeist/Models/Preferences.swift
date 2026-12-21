import Foundation
import Observation

@MainActor
@Observable
final class Preferences {
    static let shared = Preferences(defaults: .standard)

    private let defaults: UserDefaults

    init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    var showNotifications: Bool {
        get { defaults.object(forKey: "showNotifications") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "showNotifications") }
    }

    var notifyOnlyOnFailure: Bool {
        get { defaults.object(forKey: "notifyOnlyOnFailure") as? Bool ?? false }
        set { defaults.set(newValue, forKey: "notifyOnlyOnFailure") }
    }

    var launchAtLogin: Bool {
        get { defaults.object(forKey: "launchAtLogin") as? Bool ?? false }
        set { defaults.set(newValue, forKey: "launchAtLogin") }
    }

    var statusCheckInterval: TimeInterval {
        get {
            let value = defaults.object(forKey: "statusCheckInterval") as? Double
            return value ?? 5.0
        }
        set { defaults.set(newValue, forKey: "statusCheckInterval") }
    }

    var soundEnabled: Bool {
        get { defaults.object(forKey: "soundEnabled") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "soundEnabled") }
    }

    var autoCleanupInactiveDays: Int {
        get { defaults.object(forKey: "autoCleanupInactiveDays") as? Int ?? 7 }
        set { defaults.set(newValue, forKey: "autoCleanupInactiveDays") }
    }

    var showBuildTimeInBadges: Bool {
        get { defaults.object(forKey: "showBuildTimeInBadges") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "showBuildTimeInBadges") }
    }

    func reset() {
        showNotifications = true
        notifyOnlyOnFailure = false
        launchAtLogin = false
        statusCheckInterval = 5.0
        soundEnabled = true
        autoCleanupInactiveDays = 7
        showBuildTimeInBadges = true
    }
}
