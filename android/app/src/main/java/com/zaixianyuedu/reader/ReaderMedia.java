package com.zaixianyuedu.reader;

import android.content.Intent;
import android.os.Build;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name="ReaderMedia")
public class ReaderMedia extends Plugin {
    static boolean volume;
    static WeakReference<ReaderMedia> instance=new WeakReference<>(null);
    static void control(String action) {
        ReaderMedia p=instance.get();
        if(p!=null) p.getBridge().triggerWindowJSEvent("reader-control","{\"action\":\""+action+"\"}");
    }
    @PluginMethod public void configure(PluginCall call) {
        instance=new WeakReference<>(this);
        volume=call.getBoolean("volume",false);
        Intent intent=new Intent(getContext(),ListeningService.class);
        try {
            if(call.getBoolean("active",false)) {
                intent.putExtra("title",call.getString("title","读书"));
                intent.putExtra("chapter",call.getString("chapter","听书"));
                intent.putExtra("playing",call.getBoolean("playing",false));
                if(Build.VERSION.SDK_INT>=26)getContext().startForegroundService(intent);
                else getContext().startService(intent);
            } else getContext().stopService(intent);
            call.resolve();
        } catch(RuntimeException e){call.reject("系统限制了后台播放",e);}
    }
    @Override protected void handleOnDestroy(){
        volume=false;
        getContext().stopService(new Intent(getContext(),ListeningService.class));
        super.handleOnDestroy();
    }
}
