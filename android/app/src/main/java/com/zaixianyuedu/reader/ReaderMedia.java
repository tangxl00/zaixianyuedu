package com.zaixianyuedu.reader;

import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name="ReaderMedia")
public class ReaderMedia extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean destroyed;
    static boolean volume;
    static WeakReference<ReaderMedia> instance=new WeakReference<>(null);
    static void control(String action) {
        ReaderMedia p=instance.get();
        if(p!=null) p.getBridge().triggerWindowJSEvent("reader-control","{\"action\":\""+action+"\"}");
    }
    @PluginMethod public void configure(PluginCall call) {
        // 服务生命周期和媒体会话都在主线程上，按提交顺序处理起播、进度和停止。
        main.post(() -> apply(call));
    }
    private void apply(PluginCall call) {
        if (destroyed) { call.resolve(); return; }
        instance=new WeakReference<>(this);
        volume=call.getBoolean("volume",false);
        try {
            if(call.getBoolean("active",false)) {
                Intent intent=new Intent(getContext(),ListeningService.class);
                intent.putExtra("title",call.getString("title","读书"));
                intent.putExtra("chapter",call.getString("chapter","听书"));
                intent.putExtra("playing",call.getBoolean("playing",false));
                intent.putExtra("durationMs",call.getData().optLong("durationMs",0L));
                intent.putExtra("positionMs",call.getData().optLong("positionMs",0L));
                intent.putExtra("advancing",call.getBoolean("advancing",false));
                intent.putExtra("updatedAt",android.os.SystemClock.elapsedRealtime());
                ListeningService.configure(getContext(),intent);
            } else ListeningService.configure(getContext(),null);
            call.resolve();
        } catch(RuntimeException e){call.reject("系统限制了后台播放",e);}
    }
    @Override protected void handleOnDestroy(){
        destroyed=true;
        if (instance.get()==this) {
            instance.clear();
            volume=false;
            ListeningService.configure(getContext(),null);
        }
        super.handleOnDestroy();
    }
}
