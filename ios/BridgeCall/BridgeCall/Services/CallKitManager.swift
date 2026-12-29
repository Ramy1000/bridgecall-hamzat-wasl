import Foundation
import CallKit

/// CallKit integration scaffold for native iOS VoIP call UI (Twilio Voice / WebRTC).
final class CallKitManager: NSObject, CXProviderDelegate {
    private let provider: CXProvider
    private let callController = CXCallController()
    private var currentCallUUID: UUID?

    override init() {
        let config = CXProviderConfiguration(localizedName: "همزة وصل · BridgeCall")
        config.supportsVideo = false
        config.maximumCallsPerCallGroup = 1
        config.supportedHandleTypes = [.phoneNumber]
        self.provider = CXProvider(configuration: config)
        super.init()
        self.provider.setDelegate(self, queue: nil)
    }

    func startOutgoingCall(handle: String, displayName: String) {
        let uuid = UUID()
        currentCallUUID = uuid
        let cxHandle = CXHandle(type: .phoneNumber, value: handle)
        let action = CXStartCallAction(call: uuid, handle: cxHandle)
        action.contactIdentifier = displayName
        callController.request(CXTransaction(action: action)) { _ in }
    }

    func endCurrentCall() {
        guard let uuid = currentCallUUID else { return }
        let action = CXEndCallAction(call: uuid)
        callController.request(CXTransaction(action: action)) { _ in }
        currentCallUUID = nil
    }

    func providerDidReset(_ provider: CXProvider) {
        currentCallUUID = nil
    }

    func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        currentCallUUID = nil
        action.fulfill()
    }
}
