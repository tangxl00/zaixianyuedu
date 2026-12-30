package com.zaixianyuedu.reader;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public boolean dispatchKeyEvent(android.view.KeyEvent e) {
        int key=e.getKeyCode();
        if (ReaderMedia.volume && (key==24 || key==25)) {
            if(e.getAction()==0 && e.getRepeatCount()==0) ReaderMedia.control(key==24?"volumeup":"volumedown");
            return true;
        }
        return super.dispatchKeyEvent(e);
    }
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ReaderIconPlugin.class);
        registerPlugin(ReaderMedia.class);
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(NeuralTtsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
