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
 * 端侧神经 TTS：sherpa-onnx 多引擎（Kokoro multi-lang / VITS 中文）。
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

    /** 引擎类型：Kokoro（多语，英文主导）与 VITS（中文专训）。 */
    private enum Engine { KOKORO, VITS }

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    /** 预合成线程池：与播放线程并行，让第 N+1 段合成与第 N 段播放重叠。 */
    private final ExecutorService synthPool = Executors.newSingleThreadExecutor();
    /** 预合成 PCM 缓存（key -> 音频），play 时取走即删。 */
    private final java.util.concurrent.ConcurrentHashMap<String, float[]> pcmCache =
            new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.concurrent.ConcurrentHashMap<String, Integer> pcmRateCache =
            new java.util.concurrent.ConcurrentHashMap<>();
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

    /** 按 URL 文件名判定引擎：kokoro-* 走 Kokoro，其余（zh-ll / melo）走 VITS。 */
    private Engine engineFor(String url) {
        return url != null && url.toLowerCase().contains("kokoro") ? Engine.KOKORO : Engine.VITS;
    }

    /** 按模型 URL 派生目录名：不同模型隔离缓存，避免混用旧模型文件。 */
    private String dirNameFor(String url) {
        if (LEGACY_MODEL_URL.equals(url)) return MODEL_DIR;
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            byte[] d = md.digest(url.getBytes("UTF-8"));
            String prefix = engineFor(url) == Engine.KOKORO ? "kokoro-" : "vits-";
            StringBuilder sb = new StringBuilder(prefix);
            for (int i = 0; i < 6; i++) sb.append(String.format("%02x", d[i] & 0xff));
            return sb.toString();
        } catch (Exception e) {
            return "tts-hash";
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

    /** 按引擎校验必需文件：Kokoro 需 voices.bin + 双语 lexicon；VITS 只需 model/lexicon/tokens。 */
    private boolean modelExists() {
        File d = modelDir();
        if (!new File(d, modelFileName()).exists() || !new File(d, "tokens.txt").exists()) return false;
        if (engineFor(currentModelUrl()) == Engine.KOKORO) {
            File us = new File(d, "lexicon-us-en.txt");
            File zh = new File(d, "lexicon-zh.txt");
            return new File(d, "voices.bin").exists() && (us.exists() || zh.exists());
        }
        return new File(d, "lexicon.txt").exists();
    }

    /** VITS 文本规则 FST：数字/日期/电话规范化，缺失时忽略。 */
    private String ruleFsts() {
        File d = modelDir();
        String[] names = {"date.fst", "number.fst", "phone.fst", "new_heteronym.fst"};
        StringBuilder sb = new StringBuilder();
        for (String n : names) {
            File f = new File(d, n);
            if (f.exists()) {
                if (sb.length() > 0) sb.append(",");
                sb.append(f.getAbsolutePath());
            }
        }
        return sb.toString();
    }

    private JSObject statusDict() {
        JSObject s = new JSObject();
        s.put("available", true);
        s.put("modelReady", ready && modelExists());
        s.put("downloading", downloading);
        s.put("progress", progress);
        s.put("speaking", audioTrack != null);
        s.put("engine", engineFor(currentModelUrl()) == Engine.KOKORO ? "kokoro" : "vits");
        s.put("modelUrl", currentModelUrl());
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
        String modelPath = new File(d, modelFileName()).getAbsolutePath();
        String tokensPath = new File(d, "tokens.txt").getAbsolutePath();
        OfflineTtsVitsModelConfig vits = new OfflineTtsVitsModelConfig();
        OfflineTtsKokoroModelConfig kokoro = new OfflineTtsKokoroModelConfig();
        String fsts = "";
        Engine engine = engineFor(currentModelUrl());

        if (engine == Engine.KOKORO) {
            // OfflineTtsKokoroModelConfig(model, voices, tokens, dataDir, lexicon, lang, dictDir, lengthScale)
            File espeakDir = new File(d, "espeak-ng-data");
            String dataDir = espeakDir.isDirectory() ? espeakDir.getAbsolutePath() : "";
            kokoro = new OfflineTtsKokoroModelConfig(
                    modelPath,                                  // model
                    new File(d, "voices.bin").getAbsolutePath(), // voices
                    tokensPath,                                  // tokens
                    dataDir,                                     // dataDir (espeak-ng-data)
                    joinLexicons(d),                             // lexicon
                    "",                                          // lang
                    "",                                          // dictDir
                    1.0f                                         // lengthScale
            );
        } else {
            // OfflineTtsVitsModelConfig(model, lexicon, tokens, dataDir, dictDir, noiseScale, noiseScaleW, lengthScale)
            File dictDir = new File(d, "dict");
            vits = new OfflineTtsVitsModelConfig(
                    modelPath,                                             // model
                    new File(d, "lexicon.txt").getAbsolutePath(),          // lexicon
                    tokensPath,                                             // tokens
                    "",                                                     // dataDir（VITS 不需要 espeak）
                    dictDir.isDirectory() ? dictDir.getAbsolutePath() : "", // dictDir（jieba 分词）
                    0.667f,                                                 // noiseScale
                    0.8f,                                                   // noiseScaleW
                    1.0f                                                    // lengthScale
            );
            fsts = ruleFsts();
        }

        // OfflineTtsModelConfig(vits, matcha, kokoro, zipvoice, kitten, pocket, supertonic, numThreads, debug, provider)
        OfflineTtsModelConfig modelConfig = new OfflineTtsModelConfig(
                vits,
                new OfflineTtsMatchaModelConfig(),
                kokoro,
                new OfflineTtsZipVoiceModelConfig(),
                new OfflineTtsKittenModelConfig(),
                new OfflineTtsPocketModelConfig(),
                new OfflineTtsSupertonicModelConfig(),
                1, false, "cpu");
        // OfflineTtsConfig(model, ruleFsts, ruleFars, maxNumSentences, silenceScale)
        // maxNumSentences=2：相邻句一起建模韵律，避免逐句合成的机械感。
        OfflineTtsConfig config = new OfflineTtsConfig(modelConfig, fsts, "", 2, 0.2f);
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

    /** 合成结果：PCM + 采样率。 */
    private static final class Audio {
        final float[] samples;
        final int sampleRate;
        Audio(float[] s, int r) { samples = s; sampleRate = r; }
    }

    /** 合成一段文本为 PCM（不播放）。预合成流水线与 speak 共用。 */
    private Audio synthesize(String text, int sid, float speed) throws Exception {
        if (tts == null) initTts();
        if (tts == null) throw new Exception("model not ready");
        GeneratedAudio audio = tts.generate(text, sid, speed);
        float[] samples = audio == null ? null : audio.getSamples();
        // 纯标点段落 tokenize 后无 token，引擎返回空音频；Web 层识别后跳过该段继续。
        if (samples == null || samples.length == 0) {
            throw new Exception("该段没有可朗读的文字，已跳过");
        }
        int rate = audio.getSampleRate();
        if (rate <= 0) rate = 24000;
        return new Audio(trimSilence(samples, rate), rate);
    }

    /** 裁剪首尾静音：模型在每段首尾都会生成静音帧，逐段播放时累加成明显停顿。
     *  保留约 40ms 余量避免切掉字头辅音。 */
    private float[] trimSilence(float[] samples, int sampleRate) {
        if (samples == null || samples.length == 0) return samples;
        float threshold = 0.012f;
        int start = 0;
        int end = samples.length - 1;
        while (start < samples.length && Math.abs(samples[start]) < threshold) start++;
        while (end > start && Math.abs(samples[end]) < threshold) end--;
        if (start >= end) return samples;
        int pad = Math.max(1, (int) (sampleRate * 0.04));
        start = Math.max(0, start - pad);
        end = Math.min(samples.length - 1, end + pad);
        float[] out = new float[end - start + 1];
        System.arraycopy(samples, start, out, 0, out.length);
        return out;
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

                long genStart = System.currentTimeMillis();
                Audio a = synthesize(text, sid, speed);
                diagGenMs = (int) (System.currentTimeMillis() - genStart);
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
                playPcm(a.samples, a.sampleRate, requestId);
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

    /** 预合成：只合成不播放，结果按 key 缓存供 play 立即取用。
     *  播放第 N 段时后台合成第 N+1 段，段间停顿从"整段合成耗时"降到毫秒级切换。 */
    @PluginMethod
    public void synth(PluginCall call) {
        String text = call.getString("text", "");
        int sid = call.getInt("sid", 47);
        float speed = (float) (double) call.getDouble("speed", 1.0d);
        String key = call.getString("key", "");
        if (text.trim().isEmpty() || key.isEmpty()) {
            JSObject r = new JSObject();
            r.put("ok", false);
            r.put("error", "empty text or key");
            call.resolve(r);
            return;
        }
        synthPool.execute(() -> {
            try {
                Audio a = synthesize(text, sid, speed);
                pcmCache.put(key, a.samples);
                pcmRateCache.put(key, a.sampleRate);
                JSObject r = new JSObject();
                r.put("ok", true);
                getActivity().runOnUiThread(() -> call.resolve(r));
            } catch (Exception e) {
                JSObject r = new JSObject();
                r.put("ok", false);
                r.put("error", e.getMessage() == null ? e.toString() : e.getMessage());
                getActivity().runOnUiThread(() -> call.resolve(r));
            }
        });
    }

    /** 播放预合成结果：命中缓存直接播，未命中时现场合成（等价于 speak）。 */
    @PluginMethod
    /** 段间软停：只让上一段请求失效并释放 AudioTrack，保留预合成缓存。
     *  不能用 stopPlayback()——它会 pcmCache.clear()，刚预合成的下一句会被清掉，
     *  导致逐句预合成完全失效，是"段与段之间有明显停顿"的直接根因。 */
    private void softStopForNextSegment() {
        activeRequestId = -1;
        releaseTrack();
    }

    public void play(PluginCall call) {
        String key = call.getString("key", "");
        String text = call.getString("text", "");
        int sid = call.getInt("sid", 47);
        float speed = (float) (double) call.getDouble("speed", 1.0d);
        int requestId = call.getInt("requestId", -1);
        worker.execute(() -> {
            long start = System.currentTimeMillis();
            try {
                softStopForNextSegment();
                activeRequestId = requestId;
                diagSeg++;
                diagChars = text.length();
                diagPlayMs = 0;
                float[] cached = key.isEmpty() ? null : pcmCache.remove(key);
                Integer cachedRate = key.isEmpty() ? null : pcmRateCache.remove(key);
                float[] samples;
                int sampleRate;
                boolean prefetched = cached != null && cached.length > 0;
                if (prefetched) {
                    // 命中预合成：合成耗时已被上一段播放期吸收。
                    diagGenMs = 0;
                    diagResult = "预合成命中";
                    samples = cached;
                    sampleRate = cachedRate != null && cachedRate > 0 ? cachedRate : 24000;
                } else {
                    diagResult = "合成中";
                    emitStatus();
                    long genStart = System.currentTimeMillis();
                    Audio a = synthesize(text, sid, speed);
                    samples = a.samples;
                    sampleRate = a.sampleRate;
                    diagGenMs = (int) (System.currentTimeMillis() - genStart);
                }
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
                r.put("prefetched", prefetched);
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
        // 段间衔接只释放 track，不清预合成缓存（下一段 play 还要取用）。
        releaseTrack();
    }

    private void releaseTrack() {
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

    private void stopPlayback() {
        activeRequestId = -1;
        releaseTrack();
        // 真正停止时丢弃预合成结果，避免切换音色/倍速后播到旧音频。
        pcmCache.clear();
        pcmRateCache.clear();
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
