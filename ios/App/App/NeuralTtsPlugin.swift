import Foundation
import Capacitor
import sherpa_onnx
import AVFoundation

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

    private static let defaultModelUrl = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2"
    private static let modelDirName = "kokoro-multi-lang-v1_1"

    private var tts: SherpaOnnxOfflineTtsWrapper?
    private var audioEngine: AVAudioEngine?
    private var audioPlayer: AVAudioPlayerNode?
    private var activeRequestId: Int = -1
    private var downloading = false
    private var ready = false
    private var progress: Float = 0
    private var lastError = ""
    private let worker = DispatchQueue(label: "com.zaixianyuedu.neuraltts", qos: .userInitiated)

    private func modelRoot() -> URL {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        return docs.appendingPathComponent("neural-tts", isDirectory: true)
    }

    private func modelDir() -> URL {
        return modelRoot().appendingPathComponent(Self.modelDirName, isDirectory: true)
    }

    private func modelExists() -> Bool {
        let fm = FileManager.default
        let d = modelDir()
        return fm.fileExists(atPath: d.appendingPathComponent("model.onnx").path)
            && fm.fileExists(atPath: d.appendingPathComponent("voices.bin").path)
            && fm.fileExists(atPath: d.appendingPathComponent("tokens.txt").path)
            && fm.fileExists(atPath: d.appendingPathComponent("espeak-ng-data").path)
    }

    private func statusDict() -> [String: Any] {
        return [
            "available": true,
            "modelReady": ready && modelExists(),
            "downloading": downloading,
            "progress": progress,
            "speaking": audioPlayer?.isPlaying ?? false,
            "engine": "kokoro-multi-lang-v1_1-int8",
            "error": lastError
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
        let (tmp, response) = try URLSession.shared.synchronousDownload(from: url)
        _ = response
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
        var bzError: NSError?
        BZ2Helper.decompressFile(atPath: archive.path, toTarPath: tarFile.path, progress: { p in
            self.progress = p
            self.emitStatus()
        }, error: &bzError)
        if let e = bzError { throw e }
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
        var kokoro = sherpaOnnxOfflineTtsKokoroModelConfig(
            model: d.appendingPathComponent("model.onnx").path,
            voices: d.appendingPathComponent("voices.bin").path,
            tokens: d.appendingPathComponent("tokens.txt").path,
            lexicon: lexiconString(d),
            dataDir: d.appendingPathComponent("espeak-ng-data").path
        )
        var modelConfig = sherpaOnnxOfflineTtsModelConfig(kokoro: kokoro)
        var config = sherpaOnnxOfflineTtsConfig(model: modelConfig)
        tts = SherpaOnnxOfflineTtsWrapper(config: &config)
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
                if self.tts == nil { try self.initTts() }
                guard let tts = self.tts else { throw NSError(domain: "model not ready", code: 3) }
                var gen = SherpaOnnxGenerationConfigSwift()
                gen.sid = sid
                gen.speed = speed
                gen.silenceScale = 0.2
                let audio = tts.generateWithConfig(text: text, config: gen, callback: nil, arg: nil)
                guard audio.n > 0 else { throw NSError(domain: "synthesis failed", code: 4) }
                if self.activeRequestId != requestId {
                    DispatchQueue.main.async { call.resolve(["ok": false]) }
                    return
                }
                try self.playSamples(audio.samples, sampleRate: audio.sampleRate, requestId: requestId)
                let ms = Int(Date().timeIntervalSince(start) * 1000)
                self.emitStatus()
                DispatchQueue.main.async { call.resolve(["ok": true, "durationMs": ms]) }
            } catch {
                self.lastError = "\(error)"
                self.emitStatus()
                DispatchQueue.main.async { call.resolve(["ok": false, "error": self.lastError]) }
            }
        }
    }

    private func playSamples(_ samples: [Float], sampleRate: Int32, requestId: Int) throws {
        guard !samples.isEmpty else { throw NSError(domain: "empty audio", code: 5) }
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
        player.scheduleBuffer(buffer, at: nil, options: [], completionHandler: nil)
        player.play()
        audioEngine = engine
        audioPlayer = player
        emitStatus()
        while player.isPlaying && activeRequestId == requestId {
            Thread.sleep(forTimeInterval: 0.1)
        }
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

extension URLSession {
    /// 同步下载到临时文件（仅用于后台队列调用）。
    func synchronousDownload(from url: URL) throws -> (URL, URLResponse) {
        let semaphore = DispatchSemaphore(value: 0)
        var result: (URL?, URLResponse?, Error?) = (nil, nil, nil)
        let task = self.downloadTask(with: url) { location, response, error in
            result = (location, response, error)
            semaphore.signal()
        }
        task.resume()
        semaphore.wait()
        if let error = result.2 { throw error }
        guard let location = result.0 else { throw NSError(domain: "download failed", code: 7) }
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".bz2")
        try? FileManager.default.copyItem(at: location, to: tmp)
        return (tmp, result.1!)
    }
}
