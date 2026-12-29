import SwiftUI

struct ContactsView: View {
    @EnvironmentObject private var vm: BridgeViewModel
    @Environment(\.dismiss) private var dismiss

    let onSelectContact: (ContactRecord) -> Void

    @State private var searchText = ""
    @State private var showAddSheet = false
    @State private var newName = ""
    @State private var newPhone = ""
    @State private var newLang = BridgeLanguage.byCode("en")
    @State private var newNotes = ""

    private var filteredContacts: [ContactRecord] {
        let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return vm.contacts }
        return vm.contacts.filter {
            $0.name.lowercased().contains(q) ||
            $0.phone.lowercased().contains(q) ||
            ($0.notes?.lowercased().contains(q) ?? false)
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if filteredContacts.isEmpty {
                    Text("لا توجد جهات اتصال مطابقة.")
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(filteredContacts) { contact in
                        Button {
                            onSelectContact(contact)
                            dismiss()
                        } label: {
                            HStack(spacing: 12) {
                                Text(BridgeLanguage.byCode(contact.preferredLang).flag)
                                    .font(.title2)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(contact.name)
                                        .font(.headline)
                                        .foregroundStyle(.primary)
                                    Text(contact.phone)
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                    if let notes = contact.notes, !notes.isEmpty {
                                        Text(notes)
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                    }
                                }
                                Spacer()
                                Image(systemName: "phone.badge.waveform.fill")
                                    .foregroundStyle(BridgeTheme.bridgeTeal)
                            }
                        }
                    }
                    .onDelete { offsets in
                        Task {
                            for idx in offsets {
                                let target = filteredContacts[idx]
                                try? await vm.api.deleteContact(id: target.id)
                            }
                            await vm.refreshContacts()
                        }
                    }
                }
            }
            .searchable(text: $searchText, prompt: "ابحث بالاسم أو الرقم...")
            .navigationTitle("جهات الاتصال الدولية")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("إغلاق") { dismiss() }
                }
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        showAddSheet = true
                    } label: {
                        Image(systemName: "person.badge.plus")
                    }
                }
            }
            .sheet(isPresented: $showAddSheet) {
                NavigationStack {
                    Form {
                        TextField("الاسم", text: $newName)
                        TextField("رقم الهاتف الدولي (+81...)", text: $newPhone)
                            .keyboardType(.phonePad)
                            .onChange(of: newPhone) { val in
                                if let detected = BridgeLanguage.detect(fromPhone: val) {
                                    newLang = detected
                                }
                            }
                        Picker("اللغة المفضلة", selection: $newLang) {
                            ForEach(BridgeLanguage.all) { Text($0.displayLabel).tag($0) }
                        }
                        TextField("ملاحظات (اختياري)", text: $newNotes)
                    }
                    .navigationTitle("إضافة جهة اتصال")
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("إلغاء") { showAddSheet = false }
                        }
                        ToolbarItem(placement: .confirmationAction) {
                            Button("حفظ") {
                                let name = newName.trimmingCharacters(in: .whitespaces)
                                let phone = newPhone.trimmingCharacters(in: .whitespaces)
                                guard !name.isEmpty, !phone.isEmpty else { return }
                                Task {
                                    _ = try? await vm.api.createContact(
                                        name: name,
                                        phone: phone,
                                        preferredLang: newLang.code,
                                        notes: newNotes
                                    )
                                    await vm.refreshContacts()
                                    newName = ""
                                    newPhone = ""
                                    newNotes = ""
                                    showAddSheet = false
                                }
                            }
                            .disabled(newName.trimmingCharacters(in: .whitespaces).isEmpty || newPhone.trimmingCharacters(in: .whitespaces).isEmpty)
                        }
                    }
                }
            }
        }
    }
}
