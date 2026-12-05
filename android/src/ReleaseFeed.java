package tools.sgsol.channel4399;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.util.Arrays;
import java.util.regex.*;
import javax.net.ssl.HttpsURLConnection;

/** Shared by the Windows build engine and Android. The signing key authenticates the exact user.js bytes. */
public final class ReleaseFeed {
    private ReleaseFeed() {}
    public static final int MAX = 2 * 1024 * 1024;
    public static final String FILE = "sgsol-toolbox.user.js";
    private static final String REPO = "Usernametoolongmaximumis39/sgs-ol-android-toolbox";
    private static final String RAW = "https://raw.githubusercontent.com/"+REPO+"/main/release/";
    private static final String API = "https://api.github.com/repos/"+REPO+"/contents/release/";
    private static final String CDN = "https://cdn.jsdelivr.net/gh/"+REPO+"@main/release/";
    private static final String[] ROUTES={"GitHub Raw","GitHub API","GitHub 仓库 CDN"};
    private static final String PREFIX = "SGS4399-TOOLBOX-1:";
    static final String UPDATE_SPKI = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqAGO0x6fMdtt0UOf1DhmlnvhMqsZHpnLqjY3qcDlogzY/9J+Pi6xdvatCZZPlD7y4q0FGAmDB2iQazrNwrtC1tAzwMXvGzoyEQGPP/Wzs1wwhJAUHU2O+WFYQK6yxqz5uCh6nWz6uOfL+NB4ypCIcXVGzAEm4CSisuKTbHWrVJAnwXywFDftCUuS5Fv9eLXcjVlOrGxpAxTh0aQ5E0tJMon5Jk+G7fLN3cCpAxiQ8iqcxgr6Ib/xuRENgCY9/qhu+ZOXgRTG+JvuOjq3S88Lo2vfDwf6ngA3XGIa3cEtcfGTYEtE3SvmiU2QrwNBPw68ApxI22eRhSRgpNf7hKHFAwIDAQAB";
    private static final String VER = "(?:0|[1-9][0-9]{0,7})(?:\\.(?:0|[1-9][0-9]{0,7})){2}";
    // The project owns this four-field manifest, generated atomically with its two userscript files and signature.
    private static final Pattern MANIFEST = Pattern.compile("\\s*\\{\\s*\"format\"\\s*:\\s*\"sgsol-remake-userscript-v1\"\\s*,\\s*\"version\"\\s*:\\s*\"("+VER+")\"\\s*,\\s*\"bytes\"\\s*:\\s*([1-9][0-9]{0,6})\\s*,\\s*\"sha256\"\\s*:\\s*\"([a-f0-9]{64})\"\\s*\\}\\s*");
    private static void check(boolean ok, String why) throws IOException { if (!ok) throw new IOException(why); }
    public static byte[] read(InputStream in,int limit) throws IOException {
        ByteArrayOutputStream out=new ByteArrayOutputStream(); byte[] b=new byte[16384];
        for(int n;(n=in.read(b))!=-1;) {check(out.size()+n<=limit,"文件超出大小限制");out.write(b,0,n);} return out.toByteArray();
    }
    public static String digest(byte[] data) throws Exception {
        char[] alphabet="0123456789abcdef".toCharArray(); StringBuilder s=new StringBuilder();
        for(byte b:MessageDigest.getInstance("SHA-256").digest(data)) s.append(alphabet[(b&255)>>4]).append(alphabet[b&15]);
        return s.toString();
    }
    static byte[] b64(String s) throws IOException {
        check(s.length()%4==0 && s.matches("[A-Za-z0-9+/]+={0,2}"),"签名格式有误");
        String chars="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        ByteArrayOutputStream out=new ByteArrayOutputStream(); int bits=0,acc=0;
        for(int i=0;i<s.length() && s.charAt(i)!='=';i++){acc=(acc<<6)|chars.indexOf(s.charAt(i)); bits+=6;
            if(bits>=8){bits-=8;out.write(acc>>bits);}}
        return out.toByteArray();
    }
    public static final class Payload {
        public final byte[] js; public final String version,sha;
        Payload(byte[] bytes) throws Exception {
            check(bytes.length>0 && bytes.length<MAX-1024,"脚本长度有误");
            String header=new String(bytes,0,Math.min(8192,bytes.length),StandardCharsets.UTF_8);
            int end=header.indexOf("// ==/UserScript=="); check(header.startsWith("// ==UserScript==") && end>0,"脚本元数据不完整");
            header=header.substring(0,end);
            version=field(header,"version"); check(version.matches(VER),"无效的脚本版本号");
            check(field(header,"namespace").equals("sgsol-toolbox/android") && field(header,"name").equals("三国杀OL工具箱 · 安卓版")
                && field(header,"downloadURL").equals(RAW+FILE),"脚本身份不符");
            String tail=new String(bytes,Math.max(0,bytes.length-320),Math.min(320,bytes.length),StandardCharsets.UTF_8).trim();
            check(tail.endsWith("/* SGS4399_TOOLBOX_END */") && tail.contains("/* SGS4399_TOOLBOX_CLOUD */") && tail.contains("/* SGS4399_TOOLBOX_WEB_UI */"),"此发布缺少安卓工具箱入口");
            js=bytes; sha=digest(bytes);
        }
        private static String field(String head,String key) throws IOException {
            Matcher m=Pattern.compile("(?m)^// @"+key+"[ \\t]+([^\\r\\n]+)\\r?$").matcher(head);
            check(m.find(),"脚本缺少 "+key); String v=m.group(1); check(!m.find(),"脚本元数据重复"); return v;
        }
    }
    public static Payload identify(byte[] js) throws Exception {return new Payload(js);}
    public static final class Release {
        public final Payload payload; public final byte[] envelope;
        public String via="";
        private Release(byte[] bytes,Payload p){envelope=bytes;payload=p;}
    }
    public static Release verify(byte[] bytes) throws Exception {
        int n=0;while(n<bytes.length && n<1024 && bytes[n]!=10)n++;
        check(n>0 && n<1024 && n<bytes.length && bytes.length<=MAX,"更新包头无效");
        String head=new String(bytes,0,n,StandardCharsets.US_ASCII); check(head.startsWith(PREFIX),"更新签名格式不符");
        Signature sig=Signature.getInstance("SHA256withRSA");
        sig.initVerify(KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(b64(UPDATE_SPKI))));
        sig.update(bytes,n+1,bytes.length-n-1); check(sig.verify(b64(head.substring(PREFIX.length()))),"脚本未通过发布者签名校验");
        return new Release(bytes,identify(Arrays.copyOfRange(bytes,n+1,bytes.length)));
    }
    static int cmp(String a,String b){String[] x=a.split("\\."),y=b.split("\\."); for(int i=0;i<3;i++){
        int n=Integer.compare(Integer.parseInt(x[i]),Integer.parseInt(y[i]));if(n!=0)return n;}return 0;}
    static void floor(String version,String sha,Payload baseline) throws IOException {
        if(baseline==null)return; int n=cmp(version,baseline.version);
        check(n>0 || (n==0 && sha.equals(baseline.sha)),"版本倒退或同版本内容不同，请稍后重试");
    }
    interface Source { byte[] get(int route,String file,int limit) throws Exception; }
    static byte[] get(int route,String file,int limit) throws IOException {
        String url=(route==0?RAW:route==1?API:CDN)+file+(route==1?"?ref=main":"");
        HttpsURLConnection c=(HttpsURLConnection)new URL(url).openConnection();
        c.setUseCaches(false);c.setInstanceFollowRedirects(false);c.setConnectTimeout(5000);c.setReadTimeout(limit>8192?25000:8500);
        c.setRequestProperty("User-Agent","SgsOlToolbox-Update/2");c.setRequestProperty("Cache-Control","no-cache");
        c.setRequestProperty("Accept",route==1?"application/vnd.github.raw+json":"*/*");
        try {int status=c.getResponseCode();check(status==200,"GitHub HTTP "+status);
            try(InputStream in=c.getInputStream()){return read(in,limit);}
        } finally {c.disconnect();}
    }
    public static Release latest(Payload builtIn,Release saved) throws Exception {return latest(builtIn,saved,ReleaseFeed::get);}
    static Release latest(Payload builtIn,Release saved,Source source) throws Exception {
        StringBuilder errors=new StringBuilder();
        for(int route=0;route<ROUTES.length;route++) try {
            Matcher m=MANIFEST.matcher(new String(source.get(route,"update.json",8192),StandardCharsets.UTF_8));
            check(m.matches(),"GitHub 更新清单格式有误"); String version=m.group(1),sha=m.group(3); int length=Integer.parseInt(m.group(2));
            check(length<MAX-1024,"清单脚本太大");floor(version,sha,builtIn);if(saved!=null)floor(version,sha,saved.payload);
            if(saved!=null && sha.equals(saved.payload.sha)){
                check(saved.payload.js.length==length && saved.payload.version.equals(version),"清单与已有脚本身份不同");saved.via=ROUTES[route];return saved;
            }
            byte[] head=source.get(route,FILE+".sig",1024),js=source.get(route,FILE,length);
            check(head.length>1 && head[head.length-1]==10 && js.length==length && digest(js).equals(sha),"脚本大小、摘要或签名文件不匹配");
            byte[] joined=Arrays.copyOf(head,head.length+js.length); System.arraycopy(js,0,joined,head.length,js.length);
            Release r=verify(joined);check(r.payload.version.equals(version) && r.payload.sha.equals(sha),"脚本版本与清单不符");r.via=ROUTES[route];return r;
        } catch(Exception e) { if(errors.length()>0)errors.append(" / ");errors.append(ROUTES[route]).append(" ").append(e.getMessage()==null?e.getClass().getSimpleName():e.getMessage()); }
        throw new IOException("GitHub 脚本更新失败（"+errors+"）");
    }
}
