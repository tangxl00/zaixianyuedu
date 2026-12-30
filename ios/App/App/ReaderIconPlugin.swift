import UIKit
import Capacitor

@objc(ReaderIconPlugin)
public final class ReaderIconPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ReaderIconPlugin"
    public let jsName = "ReaderIcon"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "current", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "change", returnType: CAPPluginReturnPromise)
    ]

    private var changing = false
    private static let selectionKey = "reader.confirmedAppIcon"
    private var confirmedId: Int?

    private func currentId(_ app: UIApplication) -> Int {
        // UIKit can still return the previous name after a successful change.
        if let id = confirmedId { return id }
        if let name = app.alternateIconName,
           let id = (1...12).first(where: { name == "ReaderIcon\($0)" }) {
            return id
        }
        // On cold launch alternateIconName can be nil before the system is ready.
        let saved = UserDefaults.standard.integer(forKey: Self.selectionKey)
        return (0...12).contains(saved) ? saved : 0
    }

    @objc func current(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let app = UIApplication.shared
            call.resolve(["id": self.currentId(app), "supported": app.supportsAlternateIcons])
        }
    }

    @objc func change(_ call: CAPPluginCall) {
        guard let id = call.getInt("id"), (0...12).contains(id) else {
            call.reject("图标不存在")
            return
        }
        DispatchQueue.main.async {
            let app = UIApplication.shared
            guard app.supportsAlternateIcons, app.applicationState == .active, !self.changing else {
                call.reject("当前无法更换图标")
                return
            }
            let name = id == 0 ? nil : "ReaderIcon\(id)"
            self.changing = true
            app.setAlternateIconName(name) { error in
                DispatchQueue.main.async {
                    self.changing = false
                    if let error = error {
                        call.reject(error.localizedDescription)
                        return
                    }
                    // The completion confirms the requested id, including 0 (primary).
                    self.confirmedId = id
                    UserDefaults.standard.set(id, forKey: Self.selectionKey)
                    call.resolve(["id": id, "supported": true])
                }
            }
        }
    }
}
