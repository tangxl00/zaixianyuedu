package com.zaixianyuedu.reader;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import org.apache.commons.compress.archivers.ArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream;

import com.k2fsa.sherpa.onnx.GeneratedAudio;
import com.k2fsa.sherpa.onnx.OfflineTts;
import com.k2fsa.sherpa.onnx.OfflineTtsConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsKittenModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsKokoroModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsMatchaModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsPocketModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsSupertonicModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsZipVoiceModelConfig;

/**
 * 端侧神经 TTS（sherpa-onnx Kokoro multi-lang v1_1 int8）。
 * 只做本地模型推理合成：运行时下载/缓存模型到 App 私有目录，合成 PCM 后用 AudioTrack 播放。
 * 无系统 TTS 兜底、无音效预设、无在线音色服务。
 */
@CapacitorPlugin(name = "NeuralTts")
public class NeuralTtsPlugin extends Plugin {

    private static final String DEFAULT_MODEL_URL =
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_1.tar.bz2";
    private static final String LEGACY_MODEL_URL =
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2";
    private static final String MODEL_DIR = "kokoro-multi-lang-v1_1";
    private static final String MODEL_URL_KEY = "zyyue.tts.modelUrl.v1";

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile OfflineTts tts = null;
    private volatile AudioTrack audioTrack = null;
    private volatile int activeRequestId = -1;
    private volatile boolean downloading = false;
    private volatile boolean ready = false;
    private volatile float progress = 0f;
    private volatile String lastError = "";
    // 诊断字段：真机定位"读一段就停"。
    private volatile int diagSeg = 0;
    private volatile int diagChars = 0;
    private volatile int diagGenMs = 0;
    private volatile int diagPlayMs = 0;
    private volatile String diagResult = "";
    private volatile String currentModelUrl = null;

    private String currentModelUrl() {
        if (currentModelUrl == null) {
            currentModelUrl = getContext().getSharedPreferences("zyyue", 0)
                    .getString(MODEL_URL_KEY, DEFAULT_MODEL_URL);
        }
        return currentModelUrl;
    }

    /** 按模型 URL 派生目录名：int8 ↔ float32 切换时隔离缓存，避免混用旧模型文件。 */
    private String dirNameFor(String url) {
        if (LEGACY_MODEL_URL.equals(url)) return MODEL_DIR;
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            byte[] d = md.digest(url.getBytes("UTF-8"));
            StringBuilder sb = new StringBuilder("kokoro-");
            for (int i = 0; i < 6; i++) sb.append(String.format("%02x", d[i] & 0xff));
            return sb.toString();
        } catch (Exception e) {
            return "kokoro-hash";
        }
    }

    private File modelRoot() {
        return new File(getContext().getFilesDir(), "neural-tts");
    }

    private File modelDir() {
        return new File(modelRoot(), dirNameFor(currentModelUrl()));
    }

    /** int8 包内文件名是 model.int8.onnx，非量化包是 model.onnx，两者都兼容。 */
    private String modelFileName() {
        File d = modelDir();
        if (new File(d, "model.int8.onnx").exists()) return "model.int8.onnx";
        return "model.onnx";
    }

    private boolean modelExists() {
        File d = modelDir();
        File us = new File(d, "lexicon-us-en.txt");
        File zh = new File(d, "lexicon-zh.txt");
        return new File(d, modelFileName()).exists()
                && new File(d, "voices.bin").exists()
                && new File(d, "tokens.txt").exists()
                && (us.exists() || zh.exists());
    }

    private JSObject statusDict() {
        JSObject s = new JSObject();
        s.put("available", true);
        s.put("modelReady", ready && modelExists());
        s.put("downloading", downloading);
        s.put("progress", progress);
        s.put("speaking", audioTrack != null);
        s.put("engine", "kokoro-multi-lang-v1_1");
        s.put("error", lastError);
        s.put("diagSeg", diagSeg);
        s.put("diagChars", diagChars);
        s.put("diagGenMs", diagGenMs);
        s.put("diagPlayMs", diagPlayMs);
        s.put("diagResult", diagResult);
        return s;
    }

    private void emitStatus() {
        notifyListeners("onProgress", statusDict());
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(statusDict());
    }

    @PluginMethod
    public void prepare(PluginCall call) {
        String url = call.getString("modelUrl", DEFAULT_MODEL_URL);
        boolean force = call.getBoolean("force", false);
        worker.execute(() -> {
            try {
                // 模型 URL 变化（int8 ↔ float32）时切换隔离目录并丢弃旧引擎。
                if (!url.equals(currentModelUrl())) {
                    currentModelUrl = url;
                    getContext().getSharedPreferences("zyyue", 0).edit()
                            .putString(MODEL_URL_KEY, url).apply();
                    tts = null;
                    ready = false;
                    stopPlayback();
                }
                if (!force && modelExists()) {
                    initTts();
                    getActivity().runOnUiThread(() -> call.resolve(ok()));
                    return;
                }
                if (downloading) {
                    getActivity().runOnUiThread(() -> call.resolve(ok()));
                    return;
                }
                downloading = true;
                progress = 0f;
                lastError = "";
                emitStatus();
                downloadAndExtract(url);
                downloading = false;
                progress = 1f;
                initTts();
                emitStatus();
                getActivity().runOnUiThread(() -> call.resolve(ok()));
            } catch (Exception e) {
                downloading = false;
                lastError = e.getMessage() == null ? e.toString() : e.getMessage();
                emitStatus();
                JSObject r = new JSObject();
                r.put("ok", false);
                r.put("error", lastError);
                getActivity().runOnUiThread(() -> call.reject(lastError));
            }
        });
    }

    private JSObject ok() {
        JSObject r = new JSObject();
        r.put("ok", true);
        return r;
    }

    /** 重试前退避，让网络恢复；在 worker 线程调用，不阻塞 UI。 */
    private void sleepBeforeRetry(int attempt) {
        try { Thread.sleep(800L * attempt); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
    }

    /** 下载 tar.bz2 模型包并解压到私有目录。使用 org.apache.commons.compress 不可用时退回手工 tar+bz2。 */
    private void downloadAndExtract(String url) throws Exception {
        File root = modelRoot();
        if (!root.exists() && !root.mkdirs()) throw new Exception("cannot create model dir");
        File archive = new File(root, "model.tar.bz2");
        File partial = new File(root, "model.tar.bz2.part");

        // 断点续传：.part 保留已下载字节，重试用 Range 从断点继续，避免弱网每次从头下载 348MB。
        // 中转 /api/model 支持 Range(206)；若服务端忽略 Range 返回 200，则从头覆盖写入。
        final int MAX_ATTEMPTS = 5;
        long total = 0;
        Exception lastError = new Exception("download failed");
        for (int attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            long offset = partial.exists() ? partial.length() : 0L;
            HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(30000);
            conn.setReadTimeout(120000);
            conn.setInstanceFollowRedirects(true);
            if (offset > 0) conn.setRequestProperty("Range", "bytes=" + offset + "-");
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                lastError = new Exception("HTTP " + code);
                conn.disconnect();
                if (attempt < MAX_ATTEMPTS) sleepBeforeRetry(attempt);
                continue;
            }
            boolean appending = code == 206 && offset > 0;
            long contentLen = conn.getContentLengthLong();
            total = appending ? offset + contentLen : contentLen;

            try (InputStream raw = new BufferedInputStream(conn.getInputStream());
                 FileOutputStream fos = new FileOutputStream(partial, appending)) {
                byte[] buf = new byte[32768];
                long readTotal = offset;
                int n;
                while ((n = raw.read(buf)) > 0) {
                    fos.write(buf, 0, n);
                    readTotal += n;
                    if (total > 0) {
                        progress = (float) readTotal / (float) total * 0.8f;
                        emitStatus();
                    }
                }
            } catch (Exception e) {
                lastError = e;
                conn.disconnect();
                if (attempt < MAX_ATTEMPTS) sleepBeforeRetry(attempt);
                continue;
            }
            conn.disconnect();
            // 下载完整才 finalize；长度校验避免服务端返回 200 但内容不完整时被误判完成。
            if (total > 0 && partial.length() < total) {
                lastError = new Exception("download incomplete: " + partial.length() + "/" + total);
                if (attempt < MAX_ATTEMPTS) sleepBeforeRetry(attempt);
                continue;
            }
            break;
        }
        if (total > 0 && partial.length() < total) throw lastError;
        if (!partial.renameTo(archive)) throw new Exception("cannot finalize archive");

        // bz2 -> tar -> files（流式解压，不落中间 tar 文件）
        File target = modelDir();
        if (!target.exists() && !target.mkdirs()) throw new Exception("cannot create target dir");
        try (TarArchiveInputStream tis = new TarArchiveInputStream(new BZip2CompressorInputStream(
                new FileInputStream(archive)))) {
            ArchiveEntry rawEntry;
            byte[] buf = new byte[32768];
            while ((rawEntry = tis.getNextEntry()) != null) {
                TarArchiveEntry entry = (TarArchiveEntry) rawEntry;
                if (entry.isDirectory()) continue;
                String name = entry.getName();
                int slash = name.indexOf('/');
                if (slash >= 0) name = name.substring(slash + 1);
                if (name.isEmpty() || name.contains("..")) continue;
                File outFile = new File(target, name);
                File parent = outFile.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    int n;
                    while ((n = tis.read(buf)) > 0) fos.write(buf, 0, n);
                }
            }
        }
        progress = 0.95f;
        emitStatus();
        if (!modelExists()) throw new Exception("model files incomplete after extraction");
        if (!archive.delete()) archive.deleteOnExit();
    }

    private void initTts() throws Exception {
        if (tts != null || !modelExists()) return;
        File d = modelDir();
        // Kotlin data class 默认参数不生成无参构造，必须按 v2.0.3 全参顺序传入。
        // OfflineTtsKokoroModelConfig(model, voices, tokens, dataDir, lexicon, lang, dictDir, lengthScale)
        File espeakDir = new File(d, "espeak-ng-data");
        String dataDir = espeakDir.isDirectory() ? espeakDir.getAbsolutePath() : "";
        OfflineTtsKokoroModelConfig kokoro = new OfflineTtsKokoroModelConfig(
                new File(d, modelFileName()).getAbsolutePath(), // model
                new File(d, "voices.bin").getAbsolutePath(),   // voices
                new File(d, "tokens.txt").getAbsolutePath(),   // tokens
                dataDir,                                       // dataDir (espeak-ng-data)
                joinLexicons(d),                               // lexicon
                "",                                            // lang
                "",                                            // dictDir
                1.0f                                           // lengthScale
        );
        // OfflineTtsModelConfig(vits, matcha, kokoro, zipvoice, kitten, pocket, supertonic, numThreads, debug, provider)
        OfflineTtsModelConfig modelConfig = new OfflineTtsModelConfig(
                new OfflineTtsVitsModelConfig(),
                new OfflineTtsMatchaModelConfig(),
                kokoro,
                new OfflineTtsZipVoiceModelConfig(),
                new OfflineTtsKittenModelConfig(),
                new OfflineTtsPocketModelConfig(),
                new OfflineTtsSupertonicModelConfig(),
                1, false, "cpu");
        // OfflineTtsConfig(model, ruleFsts, ruleFars, maxNumSentences, silenceScale)
        // maxNumSentences=2：相邻句一起建模韵律，避免逐句合成的机械感。
        OfflineTtsConfig config = new OfflineTtsConfig(modelConfig, "", "", 2, 0.2f);
        tts = new OfflineTts(null, config);
        if (tts == null) throw new Exception("语音模型加载失败，请重新下载模型");
        ready = true;
    }

    private String joinLexicons(File d) {
        File us = new File(d, "lexicon-us-en.txt");
        File zh = new File(d, "lexicon-zh.txt");
        if (us.exists() && zh.exists()) return us.getAbsolutePath() + "," + zh.getAbsolutePath();
        if (zh.exists()) return zh.getAbsolutePath();
        if (us.exists()) return us.getAbsolutePath();
        return "";
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        int sid = call.getInt("sid", 47);
        float speed = (float) (double) call.getDouble("speed", 1.0d);
        int requestId = call.getInt("requestId", -1);
        if (text.trim().isEmpty()) {
            call.reject("empty text");
            return;
        }
        worker.execute(() -> {
            long start = System.currentTimeMillis();
            try {
                stopPlayback();
                activeRequestId = requestId;
                diagSeg++;
                diagChars = text.length();
                diagGenMs = 0;
                diagPlayMs = 0;
                diagResult = "合成中";
                emitStatus();
                if (tts == null) initTts();
                if (tts == null) throw new Exception("model not ready");

                long genStart = System.currentTimeMillis();
                GeneratedAudio audio = tts.generate(text, sid, speed);
                diagGenMs = (int) (System.currentTimeMillis() - genStart);
                float[] samples = audio == null ? null : audio.getSamples();
                // 纯标点段落 tokenize 后无 token，引擎返回空音频；Web 层识别后跳过该段。
                if (samples == null || samples.length == 0) {
                    diagResult = "空音频";
                    throw new Exception("该段没有可朗读的文字，已跳过");
                }
                int sampleRate = audio.getSampleRate();
                if (activeRequestId != requestId) {
                    diagResult = "已取消";
                    JSObject r = new JSObject();
                    r.put("ok", false);
                    getActivity().runOnUiThread(() -> call.resolve(r));
                    return;
                }
                diagResult = "播放中";
                emitStatus();
                long playStart = System.currentTimeMillis();
                playPcm(samples, sampleRate, requestId);
                diagPlayMs = (int) (System.currentTimeMillis() - playStart);
                diagResult = "完成";
                long ms = System.currentTimeMillis() - start;
                JSObject r = new JSObject();
                r.put("ok", true);
                r.put("durationMs", ms);
                emitStatus();
                getActivity().runOnUiThread(() -> call.resolve(r));
            } catch (Exception e) {
                lastError = e.getMessage() == null ? e.toString() : e.getMessage();
                diagResult = "错误";
                emitStatus();
                JSObject r = new JSObject();
                r.put("ok", false);
                r.put("error", lastError);
                getActivity().runOnUiThread(() -> call.resolve(r));
            }
        });
    }

    private void playPcm(float[] samples, int sampleRate, int requestId) throws Exception {
        if (samples == null || samples.length == 0) throw new Exception("empty audio");
        if (sampleRate <= 0) sampleRate = 24000;
        int minBuf = AudioTrack.getMinBufferSize(sampleRate,
                AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        short[] pcm = new short[samples.length];
        for (int i = 0; i < samples.length; i++) {
            float v = Math.max(-1f, Math.min(1f, samples[i]));
            pcm[i] = (short) Math.round(v * 32767f);
        }
        AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
        AudioFormat fmt = new AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(sampleRate)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .build();
        AudioTrack track = new AudioTrack(attrs, fmt,
                Math.max(minBuf, pcm.length * 2), AudioTrack.MODE_STATIC,
                AudioManager.AUDIO_SESSION_ID_GENERATE);
        audioTrack = track;
        emitStatus();
        track.write(pcm, 0, pcm.length);
        track.play();
        while (track.getPlayState() == AudioTrack.PLAYSTATE_PLAYING
                && activeRequestId == requestId) {
            try {
                Thread.sleep(100);
            } catch (InterruptedException ie) {
                break;
            }
        }
        stopPlayback();
    }

    private void stopPlayback() {
        activeRequestId = -1;
        AudioTrack t = audioTrack;
        audioTrack = null;
        if (t != null) {
            try {
                if (t.getPlayState() == AudioTrack.PLAYSTATE_PLAYING) t.stop();
                t.release();
            } catch (Exception ignored) {
            }
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopPlayback();
        emitStatus();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        stopPlayback();
        if (tts != null) {
            tts.release();
            tts = null;
        }
        ready = false;
        worker.shutdownNow();
        super.handleOnDestroy();
    }
}
