import UIKit
import MediaPlayer
import AVFoundation
import WebKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?
    let media = ReaderControls()


    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        // 显式引用，确保手写 Swift 插件类进入链接产物，使 Capacitor 6 通过
        // NSClassFromString("NeuralTtsPlugin") 能找到它（否则端侧朗读会被误判为不支持）。
        _ = NeuralTtsPlugin.self
        _ = ReaderIconPlugin.self
        DispatchQueue.main.async {
            guard let vc = self.window?.rootViewController as? CAPBridgeViewController else { return }
            vc.loadViewIfNeeded()
            if let web = vc.webView { self.media.attach(web) }
        }
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}

final class ReaderControls: NSObject, WKScriptMessageHandler {
    private weak var web: WKWebView?
    private var volume: NSKeyValueObservation?
    private var commands: [(MPRemoteCommand,Any)] = []
    private var active = false
    private let audio = AVAudioSession.sharedInstance()
    private let speech = ReaderSpeech()

    func send(_ action:String) {
        DispatchQueue.main.async { [weak self] in
            self?.web?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('reader-control',{detail:'\(action)'}))")
        }
    }
    func attach(_ web:WKWebView) {
        self.web = web
        speech.attach(web)
        web.configuration.userContentController.add(self,name:"readerMedia")
        let nc = NotificationCenter.default
        nc.addObserver(forName:AVAudioSession.routeChangeNotification, object:audio,queue:.main) { [weak self] event in
            if event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
                self?.speech.interrupt()
                self?.send("pause")
            }
        }
        nc.addObserver(forName:AVAudioSession.interruptionNotification, object:audio,queue:.main){ [weak self] event in
            if event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue {
                self?.speech.interrupt()
                self?.send("pause")
            }
        }
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,let data = message.body as? [String:Any] else {return}
        let enable = data["active"] as? Bool == true
        let flip = data["volume"] as? Bool == true
        if flip && volume == nil {
            if !enable {
                try? audio.setCategory(.ambient)
                try? audio.setActive(true)
            }
            volume = audio.observe(\.outputVolume,options:[.old,.new]) { [weak self] _, change in
                if let a = change.oldValue,let b = change.newValue,a != b {
                    self?.send(b > a ? "volumeup":"volumedown")
                }
            }
        } else if !flip {volume = nil}
        if !enable {
            speech.interrupt()
            if active {
                commands.forEach { $0.0.removeTarget($0.1) }
                commands.removeAll()
                MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
                UIApplication.shared.endReceivingRemoteControlEvents()
                active = false
            }
            if !flip {try? audio.setActive(false,options:.notifyOthersOnDeactivation)}
            return
        }
        if !active {
            active = true
            try? speech.activatePlayback()
            UIApplication.shared.beginReceivingRemoteControlEvents()
            let center = MPRemoteCommandCenter.shared()
            for (command,action) in [(center.playCommand,"play"),(center.pauseCommand,"pause"),(center.nextTrackCommand,"nexttrack"),(center.previousTrackCommand,"previoustrack"),(center.stopCommand,"stop")] {
                let token = command.addTarget { [weak self] _ in self?.send(action);return .success }
                commands.append((command,token))
            }
        }
        // 章节交接或等待合成时保留控制项，但不让系统继续推算已播时间。
        // 云端合成已应用倍速，这里的时长是按实际播放速度计算的秒数。
        let advancing = data["playing"] as? Bool == true && data["advancing"] as? Bool == true
        var info: [String: Any] = [
            MPMediaItemPropertyTitle:data["title"] as? String ?? "读书",
            MPMediaItemPropertyArtist:data["chapter"] as? String ?? "",
            MPNowPlayingInfoPropertyPlaybackRate: advancing ? 1.0 : 0.0
        ]
        if let duration = data["durationMs"] as? Int, duration > 0 {
            let position = data["positionMs"] as? Int ?? 0
            info[MPMediaItemPropertyPlaybackDuration] = Double(duration) / 1000
            info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = Double(min(duration, max(0, position))) / 1000
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }
}
