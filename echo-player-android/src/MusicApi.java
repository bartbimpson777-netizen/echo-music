package local.echoplayer.android;

import android.content.Context;
import android.net.Uri;
import android.util.Base64;
import android.security.keystore.*;
import javax.crypto.*;
import javax.crypto.spec.*;
import java.security.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import org.json.*;

final class MusicApi {
    static final String BASE="https://api.music.yandex.net";
    static final String CLIENT="23cabbbdc6cd418abb4b39c32c41195d";
    private static SecretKey key() throws Exception {
        KeyStore keys=KeyStore.getInstance("AndroidKeyStore");keys.load(null);
        if(keys.containsAlias("Echo"))return (SecretKey)keys.getKey("Echo",null);
        KeyGenerator g=KeyGenerator.getInstance("AES","AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder("Echo",KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }
    static synchronized void store(Context c,String name,String value)throws Exception{
        String result=null;
        if(!value.isEmpty()){
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE,key());
            cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
            result=Base64.encodeToString(cipher.getIV(),2)+"."+Base64.encodeToString(cipher.doFinal(value.getBytes(StandardCharsets.UTF_8)),2);
        }
        c.getSharedPreferences("sessions",0).edit().putString(name,result).apply();
    }
    static synchronized String token(Context c,String name){
        String data=c.getSharedPreferences("sessions",0).getString(name,null);
        if(data==null)return "";
        try{
            int i=data.indexOf('.');
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(data.substring(0,i),2)));
            cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
            return new String(cipher.doFinal(Base64.decode(data.substring(i+1),2)),StandardCharsets.UTF_8);
        }catch(Exception e){return "";}
    }
    static boolean provider(String host){
        if(host==null)return false;
        for(String suffix:new String[]{"yandex.net","yandex.ru","yandex.com","yandexcloud.net","yandex-team.ru","yastatic.net"})
            if(host.equals(suffix)||host.endsWith("."+suffix))return true;
        return false;
    }
    static Object get(String url,String token)throws Exception{
        URL target=new URL(url);
        if(!"https".equals(target.getProtocol())||!provider(target.getHost()))throw new IOException();
        HttpURLConnection conn=(HttpURLConnection)target.openConnection();
        conn.setInstanceFollowRedirects(false);conn.setConnectTimeout(10000);conn.setReadTimeout(14000);
        if(url.startsWith(BASE+"/")){
            conn.setRequestProperty("Authorization","OAuth "+token);
            conn.setRequestProperty("X-Yandex-Music-Client","YandexMusicAndroid/24022571");
            conn.setRequestProperty("Accept-Language","ru");
        }
        try(InputStream in=conn.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] buf=new byte[16384];int n;
            while((n=in.read(buf))!=-1){if(out.size()+n>10000000)throw new IOException();out.write(buf,0,n);}
            Object obj=new JSONTokener(out.toString("UTF-8")).nextValue();
            if(obj instanceof JSONObject&&((JSONObject)obj).has("result"))return ((JSONObject)obj).get("result");
            return obj;
        }finally{conn.disconnect();}
    }
    static JSONArray tracks(Context c,String query)throws Exception{
        String token=token(c,"ym");
        if(token.isEmpty())throw new IOException();
        boolean wave=query.isEmpty();
        JSONObject body=(JSONObject)get(BASE+(wave?"/rotor/station/user:onyourwave/tracks?settings2=true":
            "/search?type=track&page=0&text="+Uri.encode(query)),token);
        JSONArray items=wave?body.getJSONArray("sequence"):body.getJSONObject("tracks").getJSONArray("results");
        JSONArray result=new JSONArray();
        for(int i=0;i<items.length();i++){
            JSONObject t=items.optJSONObject(i);
            if(t!=null&&wave)t=t.optJSONObject("track");
            if(t==null||!t.optBoolean("available",true)||!t.optString("id").matches("[0-9]{1,20}"))continue;
            String name="";
            JSONArray artists=t.optJSONArray("artists");
            if(artists!=null)for(int j=0;j<artists.length();j++)name+=(j==0?"":", ")+artists.getJSONObject(j).optString("name");
            String cover=t.optString("coverUri","").replace("%%","400x400");
            result.put(new JSONObject().put("id",t.optString("id")).put("title",t.optString("title")).put("artist",name)
                .put("cover",cover.startsWith("avatars.")?"https://"+cover:""));
        }
        if(!token.equals(token(c,"ym")))throw new IOException();
        return result;
    }
    static String stream(Context c,String id)throws Exception{
        String token=token(c,"ym");
        if(token.isEmpty())throw new IOException();
        String path=BASE+"/tracks/"+id+"/download-info";
        String ts=Long.toString(System.currentTimeMillis()/1000);
        Mac mac=Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec("p93jhgh689SBReK6ghtw62".getBytes("UTF-8"),"HmacSHA256"));
        String sign=Base64.encodeToString(mac.doFinal((id+ts).getBytes("UTF-8")),2);
        JSONArray choices;
        try{choices=(JSONArray)get(path+"?can_use_streaming=true&ts="+ts+"&sign="+Uri.encode(sign),token);}
        catch(Exception unavailable){choices=(JSONArray)get(path,token);}
        String file="",hls="";int best=0;
        for(int i=0;i<choices.length();i++){
            JSONObject x=choices.getJSONObject(i);
            if(x.optBoolean("preview")||x.optBoolean("drm"))continue;
            String link=x.optString("downloadInfoUrl");
            if(!link.startsWith("https://")||!provider(Uri.parse(link).getHost()))continue;
            if("hls".equals(x.optString("container")))hls=link;
            else if("mp3".equals(x.optString("codec"))&&x.optInt("bitrateInKbps")>=best){
                best=x.optInt("bitrateInKbps");file=link;
            }
        }
        if(!token.equals(token(c,"ym")))throw new IOException();
        if(file.isEmpty()&&!hls.isEmpty())return hls;
        if(file.isEmpty())throw new IOException();
        JSONObject d=(JSONObject)get(file+(file.contains("?")?"&":"?")+"format=json","");
        String host=d.getString("host"),p=d.getString("path");
        if(!host.matches("[A-Za-z0-9.-]+")||!provider(host)||!p.startsWith("/")||!token.equals(token(c,"ym")))throw new IOException();
        byte[] hash=MessageDigest.getInstance("MD5").digest(("XGRlBW9FXlekgbPrRHuSiA"+p.substring(1)+d.getString("s")).getBytes("UTF-8"));
        StringBuilder hex=new StringBuilder();for(byte b:hash)hex.append(String.format("%02x",b&255));
        return "https://"+host+"/get-mp3/"+hex+"/"+d.getString("ts")+p;
    }
}
