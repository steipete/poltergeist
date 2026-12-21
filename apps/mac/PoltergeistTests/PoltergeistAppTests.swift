import Foundation
import Testing

@testable import Poltergeist

@Suite("Monitor app", .tags(.integration))
@MainActor
struct PoltergeistAppTests {
    @Test("The app hosts the tests with a versioned bundle")
    func bundleConfiguration() throws {
        let bundle = Bundle.main
        let identifier = try #require(bundle.bundleIdentifier)
        #expect(
            ["me.steipete.poltergeist.monitor", "me.steipete.poltergeist.monitor.debug"].contains(
                identifier))
        for key in ["CFBundleShortVersionString", "CFBundleVersion"] {
            let value = try #require(bundle.object(forInfoDictionaryKey: key) as? String)
            #expect(!value.isEmpty)
        }
    }

    @Test("Invalid state documents cannot create a target")
    func invalidState() {
        let invalidPID = """
            {
                "version": "1.0", "projectName": "Test", "projectPath": "/test",
                "target": "main", "configPath": "/test/config.json", "appInfo": {},
                "process": {
                    "pid": "invalid", "isActive": true,
                    "startTime": "2025-01-01T10:00:00Z", "lastHeartbeat": "2025-01-01T10:05:00Z"
                }
            }
            """
        for text in ["not JSON", "{}", invalidPID] {
            #expect(throws: DecodingError.self) {
                try JSONDecoder().decode(PoltergeistState.self, from: Data(text.utf8))
            }
        }
    }
}
