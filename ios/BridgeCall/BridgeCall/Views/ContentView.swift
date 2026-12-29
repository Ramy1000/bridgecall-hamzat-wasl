import SwiftUI

struct ContentView: View {
    @EnvironmentObject private var vm: BridgeViewModel

    var body: some View {
        TabView {
            FaceToFaceView()
                .tabItem {
                    Label("اللقاء المباشر", systemImage: "person.2.wave.2.fill")
                }

            LiveCallView()
                .tabItem {
                    Label("المكالمة", systemImage: "phone.badge.waveform.fill")
                }

            LibraryView()
                .tabItem {
                    Label("التسجيلات", systemImage: "waveform.circle.fill")
                }

            SettingsView()
                .tabItem {
                    Label("الإعدادات", systemImage: "gearshape.fill")
                }
        }
        .task {
            await vm.bootstrap()
        }
        .alert("تنبيه", isPresented: Binding(
            get: { vm.alertMessage != nil },
            set: { if !$0 { vm.alertMessage = nil } }
        )) {
            Button("حسناً", role: .cancel) { vm.alertMessage = nil }
        } message: {
            Text(vm.alertMessage ?? "")
        }
    }
}
