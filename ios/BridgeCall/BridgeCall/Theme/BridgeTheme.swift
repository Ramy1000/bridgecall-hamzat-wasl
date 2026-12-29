import SwiftUI

enum BridgeTheme {
    static let bridgeTeal = Color(red: 0.05, green: 0.51, blue: 0.53)
    static let bridgeTealDeep = Color(red: 0.03, green: 0.35, blue: 0.38)
    static let warmAmber = Color(red: 0.85, green: 0.53, blue: 0.09)
    static let recordingCoral = Color(red: 0.84, green: 0.23, blue: 0.22)
    static let consentGreen = Color(red: 0.11, green: 0.55, blue: 0.34)
    static let cardBackground = Color(UIColor.secondarySystemGroupedBackground)
    static let pageBackground = Color(UIColor.systemGroupedBackground)

    static let bridgeGradient = LinearGradient(
        colors: [bridgeTeal, Color(red: 0.08, green: 0.39, blue: 0.56)],
        startPoint: .topLeading,
        endPoint: .bottomTrailing
    )
}
