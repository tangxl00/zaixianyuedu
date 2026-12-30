package com.zaixianyuedu.reader;

import android.content.ComponentName;
import android.content.pm.PackageManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(name = "ReaderIcon")
public class ReaderIconPlugin extends Plugin {
    private static final int LAST = 12;
    private static final int ON = PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
    private static final int OFF = PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
    private static final int KEEP = PackageManager.DONT_KILL_APP;

    private ComponentName alias(int id) {
        String pkg = getContext().getPackageName();
        return new ComponentName(pkg, pkg + ".ReaderIcon" + id);
    }

    private boolean enabled(PackageManager pm, int id) {
        int state = pm.getComponentEnabledSetting(alias(id));
        return state == ON || (id == 0 && state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT);
    }

    @PluginMethod
    public synchronized void current(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        for (int i = 0; i <= LAST; i++) {
            if (enabled(pm, i)) {
                JSObject result = new JSObject();
                result.put("id", i);
                result.put("supported", true);
                call.resolve(result);
                return;
            }
        }
        call.reject("未找到可用的桌面图标");
    }

    @PluginMethod
    public synchronized void change(PluginCall call) {
        Integer target = call.getInt("id");
        if (target == null || target < 0 || target > LAST) {
            call.reject("图标不存在");
            return;
        }
        PackageManager pm = getContext().getPackageManager();
        try {
            // On older versions enable the new launcher first so the app stays reachable.
            List<Integer> changes = new ArrayList<>();
            if (!enabled(pm, target)) changes.add(target);
            for (int i = 0; i <= LAST; i++) {
                if (i != target && enabled(pm, i)) changes.add(i);
            }
            if (Build.VERSION.SDK_INT >= 33 && !changes.isEmpty()) {
                List<PackageManager.ComponentEnabledSetting> batch = new ArrayList<>();
                for (int id : changes) {
                    batch.add(new PackageManager.ComponentEnabledSetting(alias(id), id == target ? ON : OFF, KEEP));
                }
                pm.setComponentEnabledSettings(batch);
            } else {
                for (int id : changes) {
                    pm.setComponentEnabledSetting(alias(id), id == target ? ON : OFF, KEEP);
                }
            }
            current(call);
        } catch (RuntimeException error) {
            call.reject("无法更换桌面图标", error);
        }
    }
}
