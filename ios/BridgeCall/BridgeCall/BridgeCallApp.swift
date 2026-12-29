import SwiftUI

@main
struct BridgeCallApp: App {
    @StateObject private var viewModel = BridgeViewModel()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(viewModel)
                .environment(\.layoutDirection, viewModel.sourceLanguage.isRTL ? .rightToLeft : .leftToRight)
                .tint(BridgeTheme.bridgeTeal)
        }
    }
}
