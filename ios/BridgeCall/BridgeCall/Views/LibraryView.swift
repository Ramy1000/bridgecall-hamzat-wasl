import SwiftUI

struct LibraryView: View {
    @EnvironmentObject private var vm: BridgeViewModel

    var body: some View {
        NavigationStack {
            List {
                if vm.calls.isEmpty {
                    Text("لا توجد تسجيلات محفوظة بعد.")
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(vm.calls) { call in
                        NavigationLink(value: call) {
                            HStack(spacing: 12) {
                                Image(systemName: call.mode.systemImage)
                                    .font(.title3)
                                    .foregroundStyle(BridgeTheme.bridgeTeal)
                                    .frame(width: 36, height: 36)
                                    .background(BridgeTheme.bridgeTeal.opacity(0.12), in: Circle())

                                VStack(alignment: .leading, spacing: 4) {
                                    Text(call.title)
                                        .font(.headline)
                                        .lineLimit(1)
                                    HStack(spacing: 6) {
                                        Text("\(BridgeLanguage.byCode(call.sourceLang).flag) ⇄ \(BridgeLanguage.byCode(call.targetLang).flag)")
                                        Text("·")
                                        Text(call.formattedDuration)
                                        if call.consentAnnounced {
                                            Image(systemName: "checkmark.shield.fill")
                                                .foregroundStyle(BridgeTheme.consentGreen)
                                        }
                                    }
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                    }
                    .onDelete { offsets in
                        for index in offsets {
                            let target = vm.calls[index]
                            Task { await vm.deleteCall(target) }
                        }
                    }
                }
            }
            .searchable(text: $vm.searchQuery, prompt: "ابحث في النصوص أو العناوين...")
            .onChange(of: vm.searchQuery) { _ in
                Task { await vm.refreshCalls() }
            }
            .refreshable {
                await vm.refreshCalls()
            }
            .navigationTitle("التسجيلات والنصوص")
            .navigationDestination(for: CallSession.self) { call in
                CallDetailView(initialCall: call)
            }
        }
    }
}
