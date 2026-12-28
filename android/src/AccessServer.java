package tools.sgsol.channel4399;

import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.regex.*;
import javax.net.ssl.HttpsURLConnection;

/** The same nonce-bound HTTPS exchange supplies time to both the injector and the phone. */
public final class AccessServer {
    private static final String URL_STRING = "https://redeem.3gs.xyz/toolbox/access";
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Pattern REPLY = Pattern.compile(
        "\\s*\\{\\s*\"nonce\"\\s*:\\s*\"([a-f0-9]{32})\"\\s*,\\s*\"allowed\"\\s*:\\s*(true|false)\\s*\\}\\s*");
    public final boolean allowed;
    public final long time;
    private AccessServer(boolean allowed, long time) { this.allowed=allowed; this.time=time; }

    static String randomHex(int count) {
        byte[] bytes=new byte[count];
        RANDOM.nextBytes(bytes);
        StringBuilder hex=new StringBuilder(count*2);
        for (byte b:bytes) hex.append(Character.forDigit((b&255)>>>4,16)).append(Character.forDigit(b&15,16));
        return hex.toString();
    }

    public static long buildTime() throws IOException {
        AccessServer result=check(randomHex(32),"");
        if (!result.allowed) throw new IOException("工具箱服务拒绝制作核验");
        return result.time;
    }

    static AccessServer parse(String nonce,String body,String date) throws IOException {
        Matcher reply=REPLY.matcher(body);
        if (!reply.matches() || !nonce.equals(reply.group(1))) throw new IOException("工具箱核验回执无效");
        SimpleDateFormat format=new SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss 'GMT'",Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("GMT"));
        format.setLenient(false);
        Date instant=date==null ? null : format.parse(date,new java.text.ParsePosition(0));
        if (instant==null || instant.getTime()<=0 || !date.equals(format.format(instant)))
            throw new IOException("核验服务未返回有效时间");
        return new AccessServer("true".equals(reply.group(2)),instant.getTime());
    }

    static AccessServer check(String device,String code) throws IOException {
        if (!device.matches("[0-9a-f]{64}") || !(code.isEmpty() || validCode(code)))
            throw new IOException("工具箱核验标识无效");
        IOException last=null;
        for (int attempt=0; attempt<2; attempt++) {
            try { return exchange(device,code); }
            catch (IOException unavailable) {
                last=unavailable;
                if (attempt==0) try { Thread.sleep(400); } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw unavailable;
                }
            }
        }
        throw last;
    }

    private static AccessServer exchange(String device,String code) throws IOException {
        String nonce=randomHex(16);
        byte[] body=("{\"device\":\""+device+"\",\"code\":\""+code+"\",\"nonce\":\""+nonce+"\"}")
            .getBytes(StandardCharsets.US_ASCII);
        HttpsURLConnection connection=(HttpsURLConnection)URI.create(URL_STRING).toURL().openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(6000);
            connection.setReadTimeout(8000);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type","application/json");
            connection.setRequestProperty("Cache-Control","no-store");
            connection.setRequestProperty("Origin","https://web.sanguosha.com");
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(body.length);
            try (OutputStream out=connection.getOutputStream()) { out.write(body); }
            int status=connection.getResponseCode();
            if (status!=200) throw new IOException("工具箱核验服务不可用（"+status+"）");
            try (InputStream in=connection.getInputStream()) {
                return parse(nonce,new String(ReleaseFeed.read(in,512),StandardCharsets.US_ASCII),
                    connection.getHeaderField("Date"));
            }
        } finally { connection.disconnect(); }
    }

    static boolean validCode(String code) {
        return code!=null && code.matches("[0-9]{10}") && !"0000000000".equals(code) && Long.parseLong(code)<=0xffffffffL;
    }
}
