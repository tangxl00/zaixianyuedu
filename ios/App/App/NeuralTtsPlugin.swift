import Foundation
import Capacitor
import SherpaOnnx
import AVFoundation
import CommonCrypto

/// 端侧神经 TTS（sherpa-onnx Kokoro multi-lang v1_1 int8）。
/// 只做本地模型推理合成：运行时下载/缓存模型到 App 沙盒，合成 PCM 后用 AVAudioEngine 播放。
/// 无系统 TTS 兜底、无音效预设、无在线音色服务。
@objc(NeuralTtsPlugin)
public class NeuralTtsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NeuralTtsPlugin"
    public let jsName = "NeuralTts"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "prepare", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "speak", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise)
    ]

    private static let defaultModelUrl = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_1.tar.bz2"
    private static let legacyDirName = "kokoro-multi-lang-v1_1"
    private static let modelUrlKey = "zyyue.tts.modelUrl.v1"

    /// 按模型 URL 派生目录名：切换 int8/float32 时自动隔离缓存，避免混用旧模型文件。
    private static func dirName(for url: String) -> String {
        let legacy = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2"
        if url == legacy { return legacyDirName }
        var digest = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
        if let data = url.data(using: .utf8) {
            data.withUnsafeBytes { buf in
                _ = CC_SHA256(buf.baseAddress, CC_LONG(data.count), &digest)
            }
        }
        let hash = digest.prefix(6).map { String(format: "%02x", $0) }.joined()
        return "kokoro-" + hash
    }

    private var tts: SherpaOnnxOfflineTtsWrapper?
    private var audioEngine: AVAudioEngine?
    private var audioPlayer: AVAudioPlayerNode?
    private var activeRequestId: Int = -1
    private var downloading = false
    private var ready = false
    private var progress: Float = 0
    private var lastError = ""
    // 诊断：最近一次合成/播放的可观测数据，供真机定位"读一段就停"。
    private var diagSeg = 0
    private var diagChars = 0
    private var diagGenMs = 0
    private var diagPlayMs = 0
    private var diagResult = ""
    private var currentModelUrl = UserDefaults.standard.string(forKey: modelUrlKey) ?? defaultModelUrl
    private let worker = DispatchQueue(label: "com.zaixianyuedu.neuraltts", qos: .userInitiated)

    private func modelRoot() -> URL {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        return docs.appendingPathComponent("neural-tts", isDirectory: true)
    }

    private func modelDir() -> URL {
        return modelRoot().appendingPathComponent(Self.dirName(for: currentModelUrl), isDirectory: true)
    }

    /// int8 模型包内文件名是 model.int8.onnx，非量化包是 model.onnx，两者都兼容。
    private func modelFileName() -> String {
        let fm = FileManager.default
        let d = modelDir()
        if fm.fileExists(atPath: d.appendingPathComponent("model.int8.onnx").path) { return "model.int8.onnx" }
        return "model.onnx"
    }

    private func modelExists() -> Bool {
        let fm = FileManager.default
        let d = modelDir()
        let us = d.appendingPathComponent("lexicon-us-en.txt").path
        let zh = d.appendingPathComponent("lexicon-zh.txt").path
        return fm.fileExists(atPath: d.appendingPathComponent(modelFileName()).path)
            && fm.fileExists(atPath: d.appendingPathComponent("voices.bin").path)
            && fm.fileExists(atPath: d.appendingPathComponent("tokens.txt").path)
            && (fm.fileExists(atPath: us) || fm.fileExists(atPath: zh))
    }

    private func statusDict() -> [String: Any] {
        return [
            "available": true,
            "modelReady": ready && modelExists(),
            "downloading": downloading,
            "progress": progress,
            "speaking": audioPlayer?.isPlaying ?? false,
            "engine": "kokoro-multi-lang-v1_1",
            "error": lastError,
            "diagSeg": diagSeg,
            "diagChars": diagChars,
            "diagGenMs": diagGenMs,
            "diagPlayMs": diagPlayMs,
            "diagResult": diagResult
        ]
    }

    private func emitStatus() {
        DispatchQueue.main.async {
            self.notifyListeners("onProgress", data: self.statusDict())
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        call.resolve(statusDict())
    }

    @objc func prepare(_ call: CAPPluginCall) {
        let url = call.getString("modelUrl") ?? Self.defaultModelUrl
        let force = call.getBool("force") ?? false
        worker.async {
            do {
                // 模型 URL 变化（int8 ↔ float32）时切换到隔离目录并丢弃旧引擎实例。
                if url != self.currentModelUrl {
                    self.currentModelUrl = url
                    UserDefaults.standard.set(url, forKey: Self.modelUrlKey)
                    self.tts = nil
                    self.ready = false
                    self.stopPlayback()
                }
                if !force && self.modelExists() {
                    try self.initTts()
                    DispatchQueue.main.async { call.resolve(["ok": true]) }
                    return
                }
                if self.downloading {
                    DispatchQueue.main.async { call.resolve(["ok": true]) }
                    return
                }
                self.downloading = true
                self.progress = 0
                self.lastError = ""
                self.emitStatus()
                try self.downloadAndExtract(url: url)
                self.downloading = false
                self.progress = 1
                try self.initTts()
                self.emitStatus()
                DispatchQueue.main.async { call.resolve(["ok": true]) }
            } catch {
                self.downloading = false
                self.lastError = "\(error)"
                self.emitStatus()
                DispatchQueue.main.async { call.reject(self.lastError) }
            }
        }
    }

    /// 下载 tar.bz2，libbz2 流式解压后由 Swift 解析 tar 头落盘（iOS 沙盒无 tar 命令）。
    private func downloadAndExtract(url urlString: String) throws {
        let fm = FileManager.default
        let root = modelRoot()
        if !fm.fileExists(atPath: root.path) {
            try fm.createDirectory(at: root, withIntermediateDirectories: true)
        }
        let archive = root.appendingPathComponent("model.tar.bz2")
        let partial = root.appendingPathComponent("model.tar.bz2.part")

        guard let url = URL(string: urlString) else { throw NSError(domain: "bad url", code: 1) }
        // 下载阶段映射 0 -> 0.8；进度由 URLSessionDownloadDelegate 逐包上报。
        let delegate = NeuralTtsDownloadDelegate { [weak self] frac in
            guard let self = self else { return }
            self.progress = Float(min(0.8, max(0, frac * 0.8)))
            self.emitStatus()
        }
        // 移动网络短暂失联时等待恢复而非立刻判失败；单请求超时放宽到 120s 避免慢网误杀。
        let config = URLSessionConfiguration.default
        config.waitsForConnectivity = true
        config.timeoutIntervalForRequest = 120
        config.timeoutIntervalForResource = 900
        let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let tmp = try delegate.downloadSync(session, from: url)
        try? fm.removeItem(at: partial)
        try fm.moveItem(at: tmp, to: partial)
        try? fm.removeItem(at: archive)
        try fm.moveItem(at: partial, to: archive)

        // iOS 沙盒无 /usr/bin/tar：libbz2 流式解压成 tar，再用 Swift 解析 tar 头写文件。
        let target = modelDir()
        if !fm.fileExists(atPath: target.path) {
            try fm.createDirectory(at: target, withIntermediateDirectories: true)
        }
        let tarFile = root.appendingPathComponent("model.tar")
        // 解压阶段映射 0.8 -> 0.95（p 为解压内部进度 0~1）。
        let ok = BZ2Helper.decompress(atPath: archive.path, toTarPath: tarFile.path) { p in
            self.progress = 0.8 + Float(p) * 0.15
            self.emitStatus()
        }
        if !ok { throw NSError(domain: "bz decompress failed", code: 4) }
        try extractTar(tarFile, to: target)
        progress = 0.95
        emitStatus()
        if !modelExists() { throw NSError(domain: "model files incomplete", code: 2) }
        try? fm.removeItem(at: archive)
        try? fm.removeItem(at: tarFile)
    }

    /// 解析标准 ustar tar：512B 头块 + size 字节内容（不足 512 补齐），跳过首层目录。
    private func extractTar(_ tarURL: URL, to target: URL) throws {
        let fm = FileManager.default
        guard let handle = FileHandle(forReadingAtPath: tarURL.path) else {
            throw NSError(domain: "cannot read tar", code: 8)
        }
        defer { try? handle.close() }

        let headerSize = 512
        while true {
            let header = handle.readData(ofLength: headerSize)
            if header.count < headerSize { break }
            // 全 0 块 = tar 结束。
            if header.allSatisfy({ $0 == 0 }) { break }
            let nameField = header.prefix(100)
            var name = String(decoding: nameField, as: UTF8.self).split(separator: "\0").first.map(String.init) ?? ""
            if name.isEmpty { continue }
            // 去首层目录（archive 顶层为 kokoro-multi-lang-v1_1/）。
            if let slash = name.firstIndex(of: "/") { name = String(name[name.index(after: slash)...]) }
            if name.isEmpty || name.contains("..") { continue }

            // size 字段：八进制 ASCII，12 字节。
            let sizeField = header[124..<136]
            let sizeStr = String(decoding: sizeField, as: UTF8.self).trimmingCharacters(in: CharacterSet(charactersIn: " \0"))
            let fileSize = UInt64(sizeStr, radix: 8) ?? 0

            let isDir = header[156] == UInt8(ascii: "5")
            let outURL = target.appendingPathComponent(name)
            if isDir {
                try? fm.createDirectory(at: outURL, withIntermediateDirectories: true)
            } else {
                let data = handle.readData(ofLength: Int(fileSize))
                if data.count < Int(fileSize) { throw NSError(domain: "tar truncated", code: 9) }
                try fm.createDirectory(at: outURL.deletingLastPathComponent(), withIntermediateDirectories: true)
                try data.write(to: outURL)
            }
            // 内容按 512 字节对齐，跳过 padding。
            let pad = (512 - (fileSize % 512)) % 512
            if pad > 0 { _ = handle.readData(ofLength: Int(pad)) }
        }
    }

    private func initTts() throws {
        if tts != nil || !modelExists() { return }
        let d = modelDir()
        let espeak = d.appendingPathComponent("espeak-ng-data").path
        let dataDir = FileManager.default.fileExists(atPath: espeak) ? espeak : ""
        var kokoro = sherpaOnnxOfflineTtsKokoroModelConfig(
            model: d.appendingPathComponent(modelFileName()).path,
            voices: d.appendingPathComponent("voices.bin").path,
            tokens: d.appendingPathComponent("tokens.txt").path,
            dataDir: dataDir,
            lexicon: lexiconString(d)
        )
        var modelConfig = sherpaOnnxOfflineTtsModelConfig(kokoro: kokoro)
        // maxNumSentences=2：让 Kokoro 在相邻句之间建模韵律，避免逐句机械感。
        var config = sherpaOnnxOfflineTtsConfig(model: modelConfig, maxNumSentences: 2)
        let wrapper = SherpaOnnxOfflineTtsWrapper(config: &config)
        // C 层创建失败时 Swift wrapper 对象仍非 nil，但内部指针为空；
        // 此时必须显式报错，否则合成只会得到 0 samples（表面看是 synthesis failed Code=4）。
        guard wrapper.tts != nil else {
            throw NSError(domain: "model init failed", code: 10,
                          userInfo: [NSLocalizedDescriptionKey: "语音模型加载失败，请重新下载模型"])
        }
        tts = wrapper
        ready = true
    }

    private func lexiconString(_ d: URL) -> String {
        let us = d.appendingPathComponent("lexicon-us-en.txt").path
        let zh = d.appendingPathComponent("lexicon-zh.txt").path
        let fm = FileManager.default
        if fm.fileExists(atPath: us) && fm.fileExists(atPath: zh) { return "\(us),\(zh)" }
        if fm.fileExists(atPath: zh) { return zh }
        if fm.fileExists(atPath: us) { return us }
        return ""
    }

    @objc func speak(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        let sid = call.getInt("sid") ?? 47
        let speed = Float(call.getDouble("speed") ?? 1.0)
        let requestId = call.getInt("requestId") ?? -1
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            call.reject("empty text")
            return
        }
        worker.async {
            let start = Date()
            do {
                self.stopPlayback()
                self.activeRequestId = requestId
                self.diagSeg += 1
                self.diagChars = text.count
                self.diagGenMs = 0
                self.diagPlayMs = 0
                self.diagResult = "合成中"
                self.emitStatus()
                if self.tts == nil { try self.initTts() }
                guard let tts = self.tts, tts.tts != nil else {
                    throw NSError(domain: "model not ready", code: 3,
                                  userInfo: [NSLocalizedDescriptionKey: "语音模型未加载，请重新下载模型"])
                }
                var gen = SherpaOnnxGenerationConfigSwift()
                gen.sid = sid
                gen.speed = speed
                gen.silenceScale = 0.2
                let genStart = Date()
                let audio = tts.generateWithConfig(text: text, config: gen, callback: nil, arg: nil)
                self.diagGenMs = Int(Date().timeIntervalSince(genStart) * 1000)
                // 纯标点段落 tokenize 后无 token，引擎返回空音频；此处给出可诊断提示，
                // Web 层识别后跳过该段继续朗读，不再整体中断。
                guard audio.n > 0 else {
                    self.diagResult = "空音频"
                    throw NSError(domain: "empty audio", code: 4,
                                  userInfo: [NSLocalizedDescriptionKey: "该段没有可朗读的文字，已跳过"])
                }
                if self.activeRequestId != requestId {
                    self.diagResult = "已取消"
                    DispatchQueue.main.async { call.resolve(["ok": false]) }
                    return
                }
                self.diagResult = "播放中"
                self.emitStatus()
                try self.playSamples(audio.samples, sampleRate: audio.sampleRate, requestId: requestId)
                self.diagResult = "完成"
                let ms = Int(Date().timeIntervalSince(start) * 1000)
                self.emitStatus()
                DispatchQueue.main.async { call.resolve(["ok": true, "durationMs": ms]) }
            } catch {
                self.lastError = "\(error)"
                self.diagResult = "错误"
                self.emitStatus()
                DispatchQueue.main.async { call.resolve(["ok": false, "error": self.lastError]) }
            }
        }
    }

    /// iOS 必须显式配置并激活播放会话，否则 AVAudioEngine.start() 会失败或随静音键静音，
    /// 表现为"点朗读没声音"。playback 类别不受静音键与铃声音量影响。
    private func ensureAudioSession() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
        try session.setActive(true, options: [])
    }

    private func playSamples(_ samples: [Float], sampleRate: Int32, requestId: Int) throws {
        guard !samples.isEmpty else { throw NSError(domain: "empty audio", code: 5) }
        try ensureAudioSession()
        let engine = AVAudioEngine()
        let player = AVAudioPlayerNode()
        engine.attach(player)
        let format = AVAudioFormat(standardFormatWithSampleRate: Double(sampleRate), channels: 1)!
        engine.connect(player, to: engine.mainMixerNode, format: format)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)) else {
            throw NSError(domain: "buffer failed", code: 6)
        }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        if let ch = buffer.floatChannelData {
            for i in 0..<samples.count { ch[0][i] = samples[i] }
        }
        try engine.start()
        // 竞态修复：改用 scheduleBuffer 的 completionHandler + semaphore 等待播放真正结束。
        // 旧实现轮询 player.isPlaying，play() 刚调用、引擎尚未开始渲染时 isPlaying 可能短暂
        // 为 false，导致循环立即退出、stopPlayback 提前把 activeRequestId 置 -1，
        // 下一段 speak 被误判失效而中断整章——这正是"读一段就停"的根因。
        let done = DispatchSemaphore(value: 0)
        let expectedSec = Double(samples.count) / Double(sampleRate)
        player.scheduleBuffer(buffer, at: nil, options: [], completionHandler: {
            done.signal()
        })
        player.play()
        audioEngine = engine
        audioPlayer = player
        emitStatus()
        let playStart = Date()
        let deadline = Date().addingTimeInterval(expectedSec + 30)
        // 每 0.2s 检查一次完成信号；请求被 stop 或超时则提前退出，避免永久阻塞 worker。
        while activeRequestId == requestId && Date() < deadline {
            if done.wait(timeout: .now() + 0.2) == .success { break }
        }
        diagPlayMs = Int(Date().timeIntervalSince(playStart) * 1000)
        stopPlayback()
    }

    private func stopPlayback() {
        activeRequestId = -1
        if let p = audioPlayer { if p.isPlaying { p.stop() } }
        if let e = audioEngine { if e.isRunning { e.stop() } }
        audioPlayer = nil
        audioEngine = nil
    }

    @objc func stop(_ call: CAPPluginCall) {
        stopPlayback()
        emitStatus()
        call.resolve()
    }
}

/// 带进度上报的同步下载 delegate：在 worker 队列用 semaphore 等待完成，
/// didWriteData 逐包回调进度（0~1），避免大文件下载期间进度条一直停在 0%。
private final class NeuralTtsDownloadDelegate: NSObject, URLSessionDownloadDelegate {
    private let onProgress: (Double) -> Void
    private let semaphore = DispatchSemaphore(value: 0)
    private var result: Result<URL, Error>?
    private var lastProgress: Double = -1

    init(onProgress: @escaping (Double) -> Void) {
        self.onProgress = onProgress
    }

    /// 断点续传下载：iOS 移动网络切换/WiFi 休眠会触发 NSURLErrorNetworkConnectionLost (-1005)，
    /// 系统会在 error.userInfo 里给出 resumeData，用它从断点继续，避免 348MB 每次从头重来。
    func downloadSync(_ session: URLSession, from url: URL) throws -> URL {
        let maxAttempts = 5
        var resumeData: Data?
        var lastError: Error = NSError(domain: "download failed", code: 7)
        for attempt in 1...maxAttempts {
            result = nil
            let task: URLSessionDownloadTask
            if let rd = resumeData {
                task = session.downloadTask(withResumeData: rd)
            } else {
                task = session.downloadTask(with: url)
            }
            task.resume()
            semaphore.wait()
            switch result {
            case .success(let file): return file
            case .failure(let error):
                lastError = error
                let nsErr = error as NSError
                resumeData = nsErr.userInfo["NSURLSessionDownloadTaskResumeData"] as? Data
                if attempt < maxAttempts { Thread.sleep(forTimeInterval: Double(attempt) * 0.8) }
            case .none:
                lastError = NSError(domain: "download failed", code: 7)
            }
        }
        throw lastError
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                    didWriteData bytesWritten: Int64, totalBytesWritten: Int64,
                    totalBytesExpectedToWrite: Int64) {
        guard totalBytesExpectedToWrite > 0 else { return }
        let frac = Double(totalBytesWritten) / Double(totalBytesExpectedToWrite)
        // 节流：每 0.5% 上报一次，避免频繁跨线程刷新 UI。
        if frac - lastProgress >= 0.005 || frac >= 1 {
            lastProgress = frac
            onProgress(frac)
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                    didFinishDownloadingTo location: URL) {
        let tmp = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString + ".bz2")
        do {
            try FileManager.default.copyItem(at: location, to: tmp)
            result = .success(tmp)
        } catch {
            result = .failure(error)
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    didCompleteWithError error: Error?) {
        if let error = error, result == nil { result = .failure(error) }
        semaphore.signal()
    }
}
