import AVFoundation
import WebKit

/// 仅播放 App 已经从云端取得的短句 MP3。原生端不接收正文或下载地址。
final class ReaderSpeech: NSObject, WKScriptMessageHandler, AVAudioPlayerDelegate {
    private weak var web: WKWebView?
    private var player: AVAudioPlayer?
    private var requestID: Int?
    private let session = AVAudioSession.sharedInstance()

    func attach(_ web: WKWebView) {
        self.web = web
        web.configuration.userContentController.add(self, name: "readerSpeech")
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.webView === web,
              let url = message.frameInfo.request.url,
              url.scheme == "capacitor", url.host == "localhost",
              let payload = message.body as? [String: Any],
              let id = payload["id"] as? Int, id > 0,
              let action = payload["action"] as? String else { return }

        if action == "stop" {
            if requestID == id { stop() }
            return
        }
        guard action == "play" else { return }
        stop()
        requestID = id
        guard let encoded = payload["audio"] as? String,
              encoded.utf8.count <= 2_796_204,
              let data = Data(base64Encoded: encoded), data.count >= 100, data.count <= 2_097_152 else {
            finish("error")
            return
        }

        do {
            if session.category != .playback || session.mode != .spokenAudio {
                try session.setCategory(.playback, mode: .spokenAudio)
            }
            try session.setActive(true)
            let clip = try AVAudioPlayer(data: data, fileTypeHint: AVFileType.mp3.rawValue)
            player = clip
            clip.delegate = self
            guard clip.prepareToPlay(), clip.play() else {
                finish("error")
                return
            }
            send(id, "started")
        } catch {
            finish("error")
        }
    }

    func interrupt() {
        finish("interrupted")
    }

    private func stop() {
        requestID = nil
        player?.delegate = nil
        player?.stop()
        player = nil
    }

    private func finish(_ state: String) {
        guard let id = requestID else { return }
        stop()
        send(id, state)
    }

    private func send(_ id: Int, _ state: String) {
        web?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('reader-speech',{detail:{id:\(id),state:'\(state)'}}))")
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        guard player === self.player else { return }
        finish(flag ? "ended" : "error")
    }

    func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        guard player === self.player else { return }
        finish("error")
    }
}
