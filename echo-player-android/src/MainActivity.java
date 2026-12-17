package local.echoplayer.android;

import android.app.*;
import android.content.*;
import android.graphics.Color;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.util.*;
import java.util.concurrent.*;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.*;

public final class MainActivity extends Activity {
    static final String APP="https://appassets.androidplatform.net/";
    WebView web,login;
    FrameLayout root;
    ValueCallback<Uri[]> chooser;
    Playback service;
    boolean bound,resumed,loaded;
    final ExecutorService jobs=Executors.newFixedThreadPool(3);
    final Handler handler=new Handler(Looper.getMainLooper());
    final Runnable tick=new Runnable(){
        public void run(){if(resumed){publish();handler.postDelayed(this,550);}}
    };
    void emit(String event,Object value){
        runOnUiThread(()->{
            if(web!=null&&loaded)web.evaluateJavascript("window.receive("+JSONObject.quote(event)+","+JSONObject.quote(String.valueOf(value))+")",null);
        });
    }
    void publish(){if(service!=null&&loaded&&resumed)emit("state",service.snapshot());}
    final ServiceConnection connection=new ServiceConnection(){
        public void onServiceConnected(ComponentName name,IBinder b){
            service=((Playback.Link)b).service();service.notifyUI=MainActivity.this::publish;publish();
        }
        public void onServiceDisconnected(ComponentName name){service=null;}
    };
    void notice(String text){runOnUiThread(()->Toast.makeText(this,text,Toast.LENGTH_SHORT).show());}
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        root=new FrameLayout(this);root.setBackgroundColor(Color.rgb(9,9,11));
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v,insets)->{
                android.graphics.Insets i=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(i.left,i.top,i.right,i.bottom);return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        web=new WebView(this);web.setBackgroundColor(Color.rgb(9,9,11));
        root.addView(web);
        WebSettings settings=web.getSettings();
        settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient(){
            public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){return true;}
            public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest r){
                String u=r.getUrl().toString();
                if(!u.startsWith(APP))return null;
                String file=u.substring(APP.length());
                if(file.matches("(hub/)?[a-zA-Z0-9_-]+[.](html|js|css|jpg|png)")){
                    String mime=file.endsWith(".js")?"application/javascript":file.endsWith(".css")?"text/css":
                        file.endsWith(".html")?"text/html":file.endsWith(".png")?"image/png":"image/jpeg";
                    try{return new WebResourceResponse(mime,"UTF-8",getAssets().open(file));}
                    catch(IOException ignored){}
                }
                return new WebResourceResponse("text/plain","UTF-8",404,"Not found",Collections.emptyMap(),null);
            }
            public void onPageFinished(WebView w,String url){
                if(!url.equals(APP+"index.html"))return;
                loaded=true;sync();publish();
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            public boolean onShowFileChooser(WebView w,ValueCallback<Uri[]> reply,FileChooserParams params){
                if(chooser!=null)chooser.onReceiveValue(null);
                chooser=reply;
                String mime=params.getAcceptTypes().length>0?params.getAcceptTypes()[0]:"image/*";
                mime=mime.startsWith("audio")?"audio/*":mime.startsWith("video")?"video/*":"image/*";
                Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType(mime).addCategory(Intent.CATEGORY_OPENABLE);
                if(Build.VERSION.SDK_INT>=33&&!mime.startsWith("audio"))intent=new Intent("android.provider.action.PICK_IMAGES").setType(mime);
                try{startActivityForResult(intent,2);}
                catch(Exception e){chooser=null;reply.onReceiveValue(null);notice("Нет приложения для выбора файла");}
                return true;
            }
        });
        web.addJavascriptInterface(new Controls(),"EchoAndroid");
        bound=bindService(new Intent(this,Playback.class),connection,BIND_AUTO_CREATE);
        web.loadUrl(APP+"index.html");
    }
    public void onResume(){super.onResume();resumed=true;handler.post(tick);}
    public void onPause(){resumed=false;handler.removeCallbacks(tick);super.onPause();}
    public void onDestroy(){
        if(service!=null)service.notifyUI=null;
        if(bound)unbindService(connection);
        if(chooser!=null)chooser.onReceiveValue(null);
        jobs.shutdownNow();closeLogin();web.removeJavascriptInterface("EchoAndroid");
        root.removeView(web);web.destroy();web=null;super.onDestroy();
    }
    public void onBackPressed(){
        if(login!=null){closeLogin();return;}
        web.evaluateJavascript("window.backEcho && window.backEcho()",result->{if(!"true".equals(result))moveTaskToBack(true);});
    }
    void sync(){
        jobs.execute(()->{
            try{
                JSONObject info=new JSONObject().put("session",MusicApi.token(this,"echo"))
                    .put("ym",!MusicApi.token(this,"ym").isEmpty())
                    .put("local",new JSONArray(getSharedPreferences("library",0).getAll().values()))
                    .put("saved",new JSONArray(getSharedPreferences("saved",0).getAll().values()));
                emit("sync",info);
            }catch(Exception e){notice("Не удалось открыть библиотеку");}
        });
    }
    final class Controls {
        @JavascriptInterface public void send(String action,String json){
            if(json==null||json.length()>2000000)return;
            runOnUiThread(()->{
                if(web==null||!loaded)return;
                try{
                    JSONObject v=new JSONObject(json);
                    String value=v.optString("value","");
                    switch(action){
                        case "exit":moveTaskToBack(true);break;
                        case "session":
                            if(!value.isEmpty()&&!value.matches("[0-9a-f]{64}"))return;
                            if(!value.equals(MusicApi.token(MainActivity.this,"echo"))){
                                clearProvider();
                                MusicApi.store(MainActivity.this,"echo",value);
                            }
                            sync();break;
                        case "url":
                            Uri uri=Uri.parse(value);
                            if("https".equals(uri.getScheme())&&Arrays.asList("accounts.spotify.com","accounts.google.com","secure.soundcloud.com","connect.deezer.com").contains(uri.getHost()))
                                startActivity(new Intent(Intent.ACTION_VIEW,uri));
                            break;
                        case "login":login();break;
                        case "logout":clearProvider();sync();break;
                        case "search":
                            jobs.execute(()->{
                                try{emit("results",new JSONObject().put("query",value).put("tracks",MusicApi.tracks(MainActivity.this,value)));}
                                catch(Exception e){emit("unavailable",value);}
                            });break;
                        case "files":
                            startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("audio/*")
                                .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true),1);break;
                        case "save":save(v.getJSONObject("track"));break;
                        case "remove":remove(value);break;
                        default:
                            if(service==null){notice("Плеер ещё запускается");return;}
                            switch(action){
                                case "queue":service.change(v.getJSONArray("tracks"),v.getInt("index"));break;
                                case "toggle":service.toggle();break;
                                case "pause":service.pause();break;
                                case "next":service.move(1);break;
                                case "prev":service.move(-1);break;
                                case "seek":service.seek(v.getInt("value"));break;
                                case "repeat":service.repeating=!service.repeating;service.publish();break;
                            }
                    }
                }catch(Exception e){notice("Не удалось выполнить действие");}
            });
        }
    }
    void clearProvider()throws Exception{
        if(service!=null&&service.current()!=null){
            for(int i=0;i<service.queue.length();i++){
                if(service.queue.getJSONObject(i).optString("id").matches("[0-9]+")){service.stopMusic();break;}
            }
        }
        MusicApi.store(this,"ym","");
        CookieManager.getInstance().removeAllCookies(null);
    }
    void login(){
        if(login!=null)return;
        final String state=UUID.randomUUID().toString();
        login=new WebView(this);
        login.getSettings().setJavaScriptEnabled(true);login.getSettings().setDomStorageEnabled(true);
        login.getSettings().setAllowFileAccess(false);login.getSettings().setAllowContentAccess(false);
        login.setWebViewClient(new WebViewClient(){
            boolean accept(WebView view,Uri url){
                if(view!=login)return true;
                String host=url.getHost();
                if(!"https".equals(url.getScheme())||!MusicApi.provider(host))return true;
                if(url.getFragment()==null||!Arrays.asList("oauth.yandex.ru","oauth.yandex.com","music.yandex.ru","music.yandex.com").contains(host))return false;
                Uri fragment=Uri.parse("https://localhost/?"+url.getEncodedFragment());
                String token=fragment.getQueryParameter("access_token");
                if(token==null||!state.equals(fragment.getQueryParameter("state")))return false;
                closeLogin();
                try{MusicApi.store(MainActivity.this,"ym",token);sync();}
                catch(Exception e){notice("Не удалось сохранить вход");}
                return true;
            }
            public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){return r.isForMainFrame()&&accept(w,r.getUrl());}
            public void onPageFinished(WebView w,String url){accept(w,Uri.parse(url));}
        });
        root.addView(login);
        login.loadUrl("https://oauth.yandex.ru/authorize?response_type=token&client_id="+MusicApi.CLIENT+"&force_confirm=yes&state="+state);
    }
    void closeLogin(){if(login!=null){WebView old=login;login=null;root.removeView(old);old.destroy();}}
    void remove(String id){
        if(id.matches("echo:[0-9a-f]{64}")){
            new File(getFilesDir(),id.substring(5)).delete();
            getSharedPreferences("saved",0).edit().remove(id).apply();
        }else if(id.matches("local:[0-9a-f-]+")){
            String uri=getSharedPreferences("uris",0).getString(id,null);
            if(uri!=null)try{getContentResolver().releasePersistableUriPermission(Uri.parse(uri),Intent.FLAG_GRANT_READ_URI_PERMISSION);}catch(Exception ignored){}
            getSharedPreferences("uris",0).edit().remove(id).apply();
            getSharedPreferences("library",0).edit().remove(id).apply();
        }
        sync();
    }
    void save(JSONObject track){
        String id=track.optString("id");
        if(!id.matches("echo:[0-9a-f]{64}"))return;
        jobs.execute(()->{
            File tmp=null;
            try{
                tmp=File.createTempFile("part",null,getFilesDir());
                HttpURLConnection conn=(HttpURLConnection)new URL(Playback.SITE+"/media/"+id.substring(5)).openConnection();
                conn.setConnectTimeout(15000);conn.setReadTimeout(30000);conn.setInstanceFollowRedirects(false);
                try(InputStream in=conn.getInputStream();FileOutputStream stream=new FileOutputStream(tmp)){
                    if(conn.getResponseCode()!=200||!conn.getContentType().startsWith("audio/"))throw new IOException();
                    int total=0,n;byte[] bytes=new byte[32768];
                    while((n=in.read(bytes))!=-1){total+=n;if(total>33554432)throw new IOException();stream.write(bytes,0,n);}
                    if(total==0||(conn.getContentLength()>0&&total!=conn.getContentLength()))throw new IOException();
                }finally{conn.disconnect();}
                if(!tmp.renameTo(new File(getFilesDir(),id.substring(5))))throw new IOException();
                getSharedPreferences("saved",0).edit().putString(id,track.toString()).apply();
                sync();notice("Сохранено в загрузках");
            }catch(Exception e){notice("Не удалось скачать трек");}
            finally{if(tmp!=null)tmp.delete();emit("saved",id);}
        });
    }
    public void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==2&&chooser!=null){
            Uri uri=result==RESULT_OK&&data!=null?data.getData():null;
            chooser.onReceiveValue(uri!=null&&"content".equals(uri.getScheme())?new Uri[]{uri}:null);chooser=null;return;
        }
        if(request!=1||result!=RESULT_OK||data==null)return;
        ClipData many=data.getClipData();
        jobs.execute(()->{
            int count=many==null?1:many.getItemCount();
            for(int i=0;i<count;i++){
                Uri uri=many==null?data.getData():many.getItemAt(i).getUri();
                if(uri==null||!"content".equals(uri.getScheme()))continue;
                MediaMetadataRetriever metadata=new MediaMetadataRetriever();
                try{
                    metadata.setDataSource(this,uri);
                    String title=metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE);
                    String artist=metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST);
                    if(title==null||title.trim().isEmpty()){
                        try(android.database.Cursor cursor=getContentResolver().query(uri,new String[]{"_display_name"},null,null,null)){
                            if(cursor!=null&&cursor.moveToFirst())title=cursor.getString(0);
                        }
                    }
                    String id="local:"+UUID.nameUUIDFromBytes(uri.toString().getBytes("UTF-8"));
                    getContentResolver().takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    JSONObject row=new JSONObject().put("id",id).put("title",title==null?"Аудиозапись":title).put("artist",artist==null?"На устройстве":artist);
                    getSharedPreferences("uris",0).edit().putString(id,uri.toString()).apply();
                    getSharedPreferences("library",0).edit().putString(id,row.toString()).apply();
                }catch(Exception e){notice("Не удалось добавить файл");}
                finally{try{metadata.release();}catch(Exception ignored){}}
            }
            sync();
        });
    }
}
