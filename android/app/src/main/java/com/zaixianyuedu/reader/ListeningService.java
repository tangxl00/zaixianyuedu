package com.zaixianyuedu.reader;

import android.app.*;
import android.content.*;
import android.media.*;
import android.media.session.*;
import android.os.*;
import java.lang.ref.WeakReference;
import java.util.Objects;

public class ListeningService extends Service {
    private static final String CHANNEL="listening";
    // 与 ReaderMedia 同进程、同主线程。服务启动期间只保留最新的一份完整快照。
    private static WeakReference<ListeningService> running = new WeakReference<>(null);
    private static boolean starting;
    private static Intent pending;
    private MediaSession session;
    private AudioManager audio;
    private boolean playing;
    private String title,chapter;
    private long durationMs;

    static void configure(Context context, Intent state) {
        ListeningService service = running.get();
        if (state == null) {
            pending = null;
            // 已向系统申请启动时由 onStartCommand 完成前台握手后立即退出。
            if (!starting && service != null) {
                running.clear();
                context.stopService(new Intent(context,ListeningService.class));
            }
        } else if (service != null) {
            service.update(state,false);
        } else {
            if (!starting) {
                if (Build.VERSION.SDK_INT>=26) context.startForegroundService(state);
                else context.startService(state);
                starting = true;
            }
            pending = state;
        }
    }
    private final AudioManager.OnAudioFocusChangeListener focus=change->{
        if(change<0)ReaderMedia.control("pause");
    };
    private final BroadcastReceiver noisy=new BroadcastReceiver(){
        public void onReceive(Context c,Intent i){ReaderMedia.control("pause");}
    };
    public IBinder onBind(Intent i){return null;}
    public void onCreate(){
        super.onCreate();
        audio=(AudioManager)getSystemService(AUDIO_SERVICE);
        if(Build.VERSION.SDK_INT>=26)getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL,"听书",NotificationManager.IMPORTANCE_LOW));
        session=new MediaSession(this,"Reader");
        session.setCallback(new MediaSession.Callback(){
            public void onPlay(){ReaderMedia.control("play");}
            public void onPause(){ReaderMedia.control("pause");}
            public void onSkipToNext(){ReaderMedia.control("nexttrack");}
            public void onSkipToPrevious(){ReaderMedia.control("previoustrack");}
            public void onStop(){ReaderMedia.control("stop");configure(ListeningService.this,null);}
        });
        session.setActive(true);
        IntentFilter filter=new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if(Build.VERSION.SDK_INT>=33)registerReceiver(noisy,filter,RECEIVER_NOT_EXPORTED);
        else registerReceiver(noisy,filter);
    }
    private Notification.Action button(String action,int icon,String label){
        Intent intent=new Intent(this,ListeningService.class).setAction(action);
        return new Notification.Action.Builder(icon,label,PendingIntent.getService(this,0,intent,PendingIntent.FLAG_IMMUTABLE)).build();
    }
    public int onStartCommand(Intent i,int flags,int startId){
        if(i==null)return START_NOT_STICKY;
        if(i.getAction()!=null){
            if (running.get()==this) ReaderMedia.control(i.getAction());
            else if (!starting) stopSelf(startId);
            return START_NOT_STICKY;
        }
        Intent state = pending;
        pending = null;
        starting = false;
        if (state == null) {
            if (Build.VERSION.SDK_INT>=26) startForeground(307,new Notification.Builder(this,CHANNEL)
                .setSmallIcon(android.R.drawable.ic_media_play).setOnlyAlertOnce(true).build());
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        running = new WeakReference<>(this);
        update(state,true);
        return START_NOT_STICKY;
    }

    private void update(Intent i, boolean initial) {
        String nextTitle=i.getStringExtra("title"),nextChapter=i.getStringExtra("chapter");
        boolean changed=initial||!Objects.equals(title,nextTitle)||!Objects.equals(chapter,nextChapter);
        title=nextTitle;
        chapter=nextChapter;
        boolean wasPlaying=playing;
        playing=i.getBooleanExtra("playing",false);
        long duration=Math.max(0L,i.getLongExtra("durationMs",0L));
        if (changed || durationMs!=duration) {
            durationMs=duration;
            MediaMetadata.Builder metadata=new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE,title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST,chapter);
            if (duration>0) metadata.putLong(MediaMetadata.METADATA_KEY_DURATION,duration);
            session.setMetadata(metadata.build());
        }
        long position=duration>0 ? Math.min(duration,Math.max(0L,i.getLongExtra("positionMs",0L)))
            : PlaybackState.PLAYBACK_POSITION_UNKNOWN;
        // 语速已经由云端合成应用；整章时钟只在实际发声时按正常速率前进。
        float speed=playing && i.getBooleanExtra("advancing",false) ? 1f : 0f;
        session.setPlaybackState(new PlaybackState.Builder().setActions(PlaybackState.ACTION_SKIP_TO_PREVIOUS |
                PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE |
                PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_STOP)
                .setState(playing?PlaybackState.STATE_PLAYING:PlaybackState.STATE_PAUSED,position,speed,
                    i.getLongExtra("updatedAt",SystemClock.elapsedRealtime())).build());
        if (!changed && playing==wasPlaying) return;
        Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(this,CHANNEL):new Notification.Builder(this);
        Intent launch=new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        b.setContentTitle(title).setContentText(chapter).setContentIntent(PendingIntent.getActivity(this,0,launch,PendingIntent.FLAG_IMMUTABLE))
            .setSmallIcon(android.R.drawable.ic_media_play).setOngoing(playing).setOnlyAlertOnce(true)
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0,1,2))
            .addAction(button("previoustrack",android.R.drawable.ic_media_previous,"上一章"))
            .addAction(playing?button("pause",android.R.drawable.ic_media_pause,"暂停"):button("play",android.R.drawable.ic_media_play,"继续"))
            .addAction(button("nexttrack",android.R.drawable.ic_media_next,"下一章"))
            .addAction(button("stop",android.R.drawable.ic_menu_close_clear_cancel,"结束"));
        startForeground(307,b.build());
        if(playing&&!wasPlaying)audio.requestAudioFocus(focus,AudioManager.STREAM_MUSIC,AudioManager.AUDIOFOCUS_GAIN);
        if (!playing) {
            if (wasPlaying) audio.abandonAudioFocus(focus);
            stopForeground(false);
        }
    }
    public void onDestroy(){
        if (running.get()==this) running.clear();
        unregisterReceiver(noisy);
        audio.abandonAudioFocus(focus);
        session.release();
        stopForeground(true);
        ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).cancel(307);
        super.onDestroy();
    }
}
