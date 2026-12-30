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

    private func report(_ call: CAPPluginCall) {
        let app = UIApplication.shared
        let id = (1...12).first { app.alternateIconName == "ReaderIcon\($0)" } ?? 0
        call.resolve(["id": id, "supported": app.supportsAlternateIcons])
    }

    @objc func current(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.report(call) }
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
            if app.alternateIconName == name {
                self.report(call)
                return
            }
            self.changing = true
            app.setAlternateIconName(name) { error in
                DispatchQueue.main.async {
                    self.changing = false
                    if let error = error { call.reject(error.localizedDescription) }
                    else { self.report(call) }
                }
            }
        }
    }
}
