package com.zaixianyuedu.reader;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;

@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {
    private static final String UPDATE_DIR = "reader-updates";

    @PluginMethod
    public void install(PluginCall call) {
        String name = call.getString("fileName", "");
        String expected = call.getString("sha256", "");
        if (!name.matches("zaixianyuedu-v\\d+\\.\\d+\\.\\d+\\.apk") || !expected.matches("[0-9a-f]{64}")) {
            call.reject("安装包信息有误，请重新检查更新");
            return;
        }

        // Capacitor 在插件线程调用此方法，在这里校验落盘文件，避免阻塞界面。
        try {
            File cache = getContext().getCacheDir().getCanonicalFile();
            File apk = new File(new File(cache, UPDATE_DIR), name);
            if (!apk.equals(apk.getCanonicalFile()) || !apk.isFile() || apk.length() == 0) {
                call.reject("未找到下载的安装包，请重试");
                return;
            }
            if (!expected.equals(sha256(apk))) {
                call.reject("安装包校验失败，请重新下载");
                return;
            }
            if (!isOwnUpdate(apk)) {
                call.reject("安装包的应用、版本或签名与当前应用不匹配");
                return;
            }
            getBridge().executeOnMainThread(() -> openInstaller(call, apk));
        } catch (Exception e) {
            call.reject("无法验证安装包，请重试");
        }
    }

    private static String sha256(File file) throws IOException, NoSuchAlgorithmException {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (FileInputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[65536];
            int count;
            while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
        }
        StringBuilder result = new StringBuilder(64);
        for (byte b : digest.digest()) {
            result.append(Character.forDigit((b & 0xff) >>> 4, 16));
            result.append(Character.forDigit(b & 15, 16));
        }
        return result.toString();
    }

    @SuppressWarnings("deprecation")
    private boolean isOwnUpdate(File apk) throws PackageManager.NameNotFoundException {
        Context context = getContext();
        PackageManager pm = context.getPackageManager();
        boolean modern = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P;
        int flags = modern ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo current = pm.getPackageInfo(context.getPackageName(), flags);
        PackageInfo next = pm.getPackageArchiveInfo(apk.getPath(), flags);
        if (next == null || !current.packageName.equals(next.packageName) ||
            !apk.getName().equals("zaixianyuedu-v" + next.versionName + ".apk")) return false;
        Signature[] trusted;
        Signature[] actual;
        if (modern) {
            if (next.getLongVersionCode() <= current.getLongVersionCode() ||
                current.signingInfo == null || next.signingInfo == null) return false;
            trusted = current.signingInfo.getApkContentsSigners();
            actual = next.signingInfo.getApkContentsSigners();
        } else {
            if (next.versionCode <= current.versionCode) return false;
            trusted = current.signatures;
            actual = next.signatures;
        }
        return trusted != null && trusted.length > 0 && Arrays.equals(trusted, actual);
    }

    private void openInstaller(PluginCall call, File apk) {
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + context.getPackageName()));
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(settings);
            } catch (RuntimeException ignored) {
                // 部分厂商未提供独立的授权界面，仍提示用户手动前往设置。
            }
            call.reject("请在系统设置允许「读书」安装未知应用，返回后再次点安装");
            return;
        }
        try {
            Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apk);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("无法打开系统安装器，请检查安装权限或从 GitHub 手动下载");
        }
    }
}
