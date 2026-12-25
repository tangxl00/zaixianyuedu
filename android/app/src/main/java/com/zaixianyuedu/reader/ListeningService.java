package com.zaixianyuedu.reader;

import android.app.*;
import android.content.*;
import android.media.*;
import android.media.session.*;
import android.os.*;

public class ListeningService extends Service {
    private static final String CHANNEL="listening";
    private MediaSession session;
    private AudioManager audio;
    private boolean playing;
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
            public void onStop(){ReaderMedia.control("stop");stopSelf();}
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
        if(i.getAction()!=null){ReaderMedia.control(i.getAction());return START_NOT_STICKY;}
        String title=i.getStringExtra("title"),chapter=i.getStringExtra("chapter");
        boolean wasPlaying=playing;
        playing=i.getBooleanExtra("playing",false);
        session.setMetadata(new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE,title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST,chapter).build());
        session.setPlaybackState(new PlaybackState.Builder().setActions(PlaybackState.ACTION_SKIP_TO_PREVIOUS |
                PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE |
                PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_STOP)
                .setState(playing?PlaybackState.STATE_PLAYING:PlaybackState.STATE_PAUSED,PlaybackState.PLAYBACK_POSITION_UNKNOWN,playing?1:0).build());
        Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(this,CHANNEL):new Notification.Builder(this);
        Intent launch=new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        b.setContentTitle(title).setContentText(chapter).setContentIntent(PendingIntent.getActivity(this,0,launch,PendingIntent.FLAG_IMMUTABLE))
            .setSmallIcon(android.R.drawable.ic_media_play).setOngoing(playing)
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0,1,2))
            .addAction(button("previoustrack",android.R.drawable.ic_media_previous,"上一章"))
            .addAction(playing?button("pause",android.R.drawable.ic_media_pause,"暂停"):button("play",android.R.drawable.ic_media_play,"继续"))
            .addAction(button("nexttrack",android.R.drawable.ic_media_next,"下一章"))
            .addAction(button("stop",android.R.drawable.ic_menu_close_clear_cancel,"结束"));
        startForeground(307,b.build());
        if(playing&&!wasPlaying)audio.requestAudioFocus(focus,AudioManager.STREAM_MUSIC,AudioManager.AUDIOFOCUS_GAIN);
        if(!playing){audio.abandonAudioFocus(focus);stopForeground(false);}
        return START_NOT_STICKY;
    }
    public void onDestroy(){
        unregisterReceiver(noisy);
        audio.abandonAudioFocus(focus);
        session.release();
        stopForeground(true);
        ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).cancel(307);
        super.onDestroy();
    }
}
