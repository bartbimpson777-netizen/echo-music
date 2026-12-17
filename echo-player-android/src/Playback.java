package local.echoplayer.android;

import android.app.*;
import android.content.*;
import android.content.res.AssetFileDescriptor;
import android.media.*;
import android.media.session.*;
import android.net.Uri;
import android.os.*;
import org.json.*;
import java.util.concurrent.*;
import java.io.*;

public final class Playback extends Service {
    static final String SITE="https://echo-music-bart.roamingchime16.chatgpt.site";
    static final String CHANNEL="echo_music";
    final Handler handler=new Handler(Looper.getMainLooper());
    final ExecutorService resolver=Executors.newSingleThreadExecutor();
    final class Link extends Binder { Playback service(){return Playback.this;} }
    final Link binder=new Link();
    final AudioAttributes attributes=new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();
    AudioManager audio;
    AudioFocusRequest focus;
    MediaSession session;
    MediaPlayer player;
    JSONArray queue=new JSONArray();
    int index;
    boolean ready, pendingPlay, resumeFocus, repeating, foreground;
    Runnable notifyUI;
    String error="";
    final BroadcastReceiver unplug=new BroadcastReceiver(){
        public void onReceive(Context c,Intent intent){pause();}
    };
    public IBinder onBind(Intent intent){return binder;}
    public void onCreate(){
        super.onCreate();
        audio=getSystemService(AudioManager.class);
        focus=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(attributes)
            .setOnAudioFocusChangeListener(change->{
                if(change==AudioManager.AUDIOFOCUS_GAIN && resumeFocus){resumeFocus=false;play();}
                else if(change<0){
                    boolean canResume=change!=AudioManager.AUDIOFOCUS_LOSS && (playing()||pendingPlay);
                    pause();resumeFocus=canResume;
                }
            }).build();
        IntentFilter unplugFilter=new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if(Build.VERSION.SDK_INT>=33)registerReceiver(unplug,unplugFilter,RECEIVER_NOT_EXPORTED);
        else registerReceiver(unplug,unplugFilter);
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL,"Музыка",NotificationManager.IMPORTANCE_LOW));
        session=new MediaSession(this,"Echo");
        session.setCallback(new MediaSession.Callback(){
            public void onPlay(){play();}
            public void onPause(){pause();}
            public void onSkipToPrevious(){move(-1);}
            public void onSkipToNext(){move(1);}
            public void onSeekTo(long ms){seek((int)ms);}
            public void onStop(){stopMusic();}
        });
    }
    public int onStartCommand(Intent intent,int flags,int startId){
        String cmd=intent==null?null:intent.getAction();
        if("prev".equals(cmd))move(-1);
        if("next".equals(cmd))move(1);
        if("toggle".equals(cmd))toggle();
        if("stop".equals(cmd))stopMusic();
        return START_NOT_STICKY;
    }
    JSONObject current(){return queue.optJSONObject(index);}
    boolean playing(){return ready&&player!=null&&player.isPlaying();}
    void change(JSONArray list,int start){
        if(list==null || list.optJSONObject(start)==null)return;
        queue=list;index=start;load();
    }
    void move(int delta){
        if(queue.length()==0)return;
        index=(index+delta+queue.length())%queue.length();load();
    }
    void seek(int ms){
        if(ready){player.seekTo(Math.max(0,Math.min(ms,player.getDuration())));publish();}
    }
    void toggle(){if(playing()||pendingPlay)pause();else play();}
    void pause(){
        resumeFocus=false;pendingPlay=false;
        if(playing())player.pause();
        publish();
    }
    void play(){
        if(current()==null)return;
        if(player==null){load();return;}
        pendingPlay=true;
        if(!ready){publish();return;}
        if(!foreground)promote();
        if(audio.requestAudioFocus(focus)!=AudioManager.AUDIOFOCUS_REQUEST_GRANTED){fail("Не удалось получить аудиофокус");return;}
        pendingPlay=false;player.start();publish();
    }
    void release(){
        ready=false;pendingPlay=false;resumeFocus=false;
        if(player!=null){player.release();player=null;}
    }
    void promote(){
        startForegroundService(new Intent(this,Playback.class));
        startForeground(17,notification());foreground=true;session.setActive(true);
    }
    void load(){
        release();error="";
        JSONObject track=current();
        if(track==null)return;
        final String id=track.optString("id");
        final MediaPlayer next=new MediaPlayer();
        player=next;
        pendingPlay=true;
        try{
            if(!foreground)promote();
            next.setAudioAttributes(attributes);
            next.setWakeMode(this,PowerManager.PARTIAL_WAKE_LOCK);
            next.setOnPreparedListener(mp->{
                if(mp!=player)return;
                ready=true;
                if(pendingPlay)play();else publish();
            });
            next.setOnCompletionListener(mp->{if(mp==player)move(repeating?0:1);});
            next.setOnErrorListener((mp,what,extra)->{if(mp==player)fail("Трек недоступен. Проверьте сеть или выберите другой файл.");return true;});
            publish();
            if(id.matches("demo:[0-2]")){
                try(AssetFileDescriptor file=getAssets().openFd("demo"+id.substring(5)+".mp3")){ next.setDataSource(file); }
            }else if(id.matches("local:[a-f0-9-]+")){
                String source=getSharedPreferences("uris",0).getString(id,null);
                if(source==null)throw new IOException();
                next.setDataSource(this,Uri.parse(source));
            }else if(id.matches("echo:[a-f0-9]{64}")){
                File file=new File(getFilesDir(),id.substring(5));
                next.setDataSource(file.exists()?file.getAbsolutePath():SITE+"/media/"+id.substring(5));
            }else if(id.matches("[0-9]{1,20}")){
                resolver.execute(()->{
                    try{
                        String url=MusicApi.stream(this,id);
                        handler.post(()->{
                            if(next!=player)return;
                            try{next.setDataSource(url);next.prepareAsync();}
                            catch(Exception e){fail("Не удалось открыть поток");}
                        });
                    }catch(Exception e){handler.post(()->{if(next==player)fail("Нет доступного потока Яндекс Музыки");});}
                });
                return;
            }else throw new IOException();
            next.prepareAsync();
        }catch(Exception e){fail("Не удалось открыть аудиофайл");}
    }
    void fail(String message){
        release();error=message;publish();finishPlayback();
    }
    void finishPlayback(){
        audio.abandonAudioFocusRequest(focus);
        session.setActive(false);
        stopForeground(STOP_FOREGROUND_REMOVE);foreground=false;stopSelf();
    }
    void stopMusic(){
        release();queue=new JSONArray();index=0;error="";publish();finishPlayback();
    }
    PendingIntent command(String action,int id){
        return PendingIntent.getService(this,id,new Intent(this,Playback.class).setAction(action),PendingIntent.FLAG_IMMUTABLE);
    }
    Notification notification(){
        JSONObject t=current();
        boolean active=playing()||pendingPlay;
        return new Notification.Builder(this,CHANNEL).setSmallIcon(R.drawable.music)
            .setContentTitle(t==null?"Echo":t.optString("title")).setContentText(t==null?"":t.optString("artist"))
            .setOnlyAlertOnce(true).setOngoing(active)
            .setContentIntent(PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE))
            .setDeleteIntent(command("stop",4))
            .addAction(android.R.drawable.ic_media_previous,"Назад",command("prev",1))
            .addAction(active?android.R.drawable.ic_media_pause:android.R.drawable.ic_media_play,active?"Пауза":"Играть",command("toggle",2))
            .addAction(android.R.drawable.ic_media_next,"Далее",command("next",3))
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0,1,2))
            .build();
    }
    JSONObject snapshot(){
        JSONObject state=new JSONObject();
        try{
            state.put("track",current()).put("active",playing()||pendingPlay).put("repeat",repeating)
                .put("position",ready?player.getCurrentPosition():0).put("duration",ready?Math.max(0,player.getDuration()):0)
                .put("error",error);
        }catch(Exception ignored){}
        return state;
    }
    void publish(){
        JSONObject t=current();
        if(t!=null){
            session.setMetadata(new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE,t.optString("title"))
                .putString(MediaMetadata.METADATA_KEY_ARTIST,t.optString("artist"))
                .putLong(MediaMetadata.METADATA_KEY_DURATION,ready?player.getDuration():-1).build());
            int status=playing()?PlaybackState.STATE_PLAYING:pendingPlay?PlaybackState.STATE_BUFFERING:PlaybackState.STATE_PAUSED;
            session.setPlaybackState(new PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY|PlaybackState.ACTION_PAUSE|PlaybackState.ACTION_PLAY_PAUSE|
                    PlaybackState.ACTION_SKIP_TO_PREVIOUS|PlaybackState.ACTION_SKIP_TO_NEXT|PlaybackState.ACTION_SEEK_TO|PlaybackState.ACTION_STOP)
                .setState(status,ready?player.getCurrentPosition():0,playing()?1:0).build());
            if(foreground)getSystemService(NotificationManager.class).notify(17,notification());
        }
        if(notifyUI!=null)notifyUI.run();
    }
    public void onTaskRemoved(Intent root){if(!playing()&&!pendingPlay)stopMusic();}
    public void onDestroy(){
        release();resolver.shutdownNow();audio.abandonAudioFocusRequest(focus);
        session.release();unregisterReceiver(unplug);super.onDestroy();
    }
}
