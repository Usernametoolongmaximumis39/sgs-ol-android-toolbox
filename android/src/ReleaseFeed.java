package tools.sgsol.channel4399;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.util.*;
import java.util.concurrent.*;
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
    private static final String CDN_PATH = "/gh/"+REPO+"@main/release/";
    private static final String[] BASE = { RAW, API, "https://fastly.jsdelivr.net"+CDN_PATH,
        "https://cdn.jsdelivr.net"+CDN_PATH, "https://ghfast.top/"+RAW, "https://gh-proxy.com/"+RAW };
    private static final String[] ROUTES = {"GitHub Raw","GitHub API","Fastly jsDelivr","jsDelivr","ghfast.top","gh-proxy.com"};
    private static final int[] MANIFESTS = {1,0,2,3,4,5}, DIRECT = {1,2,3,4,5,0}, MANAGED = {0,1};
    private static final int RANGE_THRESHOLD = 512 * 1024, PARTS = 4;
    private static final String PREFIX = "SGS4399-TOOLBOX-1:";
    static final String UPDATE_SPKI = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqAGO0x6fMdtt0UOf1DhmlnvhMqsZHpnLqjY3qcDlogzY/9J+Pi6xdvatCZZPlD7y4q0FGAmDB2iQazrNwrtC1tAzwMXvGzoyEQGPP/Wzs1wwhJAUHU2O+WFYQK6yxqz5uCh6nWz6uOfL+NB4ypCIcXVGzAEm4CSisuKTbHWrVJAnwXywFDftCUuS5Fv9eLXcjVlOrGxpAxTh0aQ5E0tJMon5Jk+G7fLN3cCpAxiQ8iqcxgr6Ib/xuRENgCY9/qhu+ZOXgRTG+JvuOjq3S88Lo2vfDwf6ngA3XGIa3cEtcfGTYEtE3SvmiU2QrwNBPw68ApxI22eRhSRgpNf7hKHFAwIDAQAB";
    private static final String VER = "(?:0|[1-9][0-9]{0,7})(?:\\.(?:0|[1-9][0-9]{0,7})){2}";
    // The project owns this four-field manifest, generated atomically with its two userscript files and signature.
    private static final Pattern MANIFEST = Pattern.compile("\\s*\\{\\s*\"format\"\\s*:\\s*\"sgsol-remake-userscript-v1\"\\s*,\\s*\"version\"\\s*:\\s*\"("+VER+")\"\\s*,\\s*\"bytes\"\\s*:\\s*([1-9][0-9]{0,6})\\s*,\\s*\"sha256\"\\s*:\\s*\"([a-f0-9]{64})\"\\s*\\}\\s*");
    private static void check(boolean ok, String why) throws IOException { if (!ok) throw new IOException(why); }
    public static byte[] read(InputStream in,int limit) throws IOException {
        return read(in,limit,0);
    }
    private static byte[] read(InputStream in,int limit,long deadline) throws IOException {
        ByteArrayOutputStream out=new ByteArrayOutputStream(); byte[] b=new byte[16384];
        for(int n;(n=in.read(b))!=-1;) {
            if(deadline!=0){
                if(Thread.currentThread().isInterrupted())throw new InterruptedIOException("下载已取消");
                Network.remaining(deadline);
            }
            check(out.size()+n<=limit,"文件超出大小限制");
            out.write(b,0,n);
        }
        return out.toByteArray();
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
    interface Source {
        byte[] get(int route,String file,int limit) throws Exception;
        default byte[] script(int route,int length,String sha) throws Exception { return get(route,FILE,length); }
    }

    // Only translate the three anonymous, fixed release paths. In particular, no query,
    // signed redirect, account identifier or arbitrary input can reach a public node.
    static String address(int route,String file) throws IOException {
        check(route>=0 && route<BASE.length && (FILE.equals(file) || (FILE+".sig").equals(file) ||
            "update.json".equals(file)), "无效的更新地址");
        return BASE[route]+file+(route==1?"?ref=main":"");
    }

    private static final Pattern TUNNEL=Pattern.compile(
        "vpn|wireguard|wintun|\\b(?:tun|tap|ppp)\\d*\\b|utun\\d|tailscale|zerotier|clash|mihomo|sing-box|netch|加速器|雷神|迅游|奇游|网易uu",
        Pattern.CASE_INSENSITIVE);

    private static boolean systemProxy(URI uri) {
        ProxySelector selector=ProxySelector.getDefault();
        if(selector!=null) for(Proxy p:selector.select(uri)) if(p.type()!=Proxy.Type.DIRECT)return true;
        return false;
    }
    private static String setting(Map<String,String> env,String key) {
        String value=env.get(key);
        return value==null?env.get(key.toLowerCase(Locale.ROOT)):value;
    }
    static Proxy environmentProxy(URI uri,Map<String,String> env) throws IOException {
        String excluded=setting(env,"NO_PROXY");
        if(excluded!=null) for(String entry:excluded.split(",")){
            String host=entry.trim().toLowerCase(Locale.ROOT).replaceFirst("^\\.","");
            if(host.equals("*") || uri.getHost().equals(host) || (!host.isEmpty() && uri.getHost().endsWith("."+host)))return null;
        }
        for(String key:new String[]{"HTTPS_PROXY","ALL_PROXY","HTTP_PROXY"}){
            String value=setting(env,key);
            if(value==null || value.trim().isEmpty())continue;
            value=value.trim();
            URI proxy;
            try { proxy=URI.create(value.contains("://")?value:"http://"+value); }
            catch(IllegalArgumentException e){throw new IOException("GitHub 代理地址无效");}
            boolean socks=proxy.getScheme().toLowerCase(Locale.ROOT).matches("socks(?:4|5h?)?");
            check((socks || "http".equalsIgnoreCase(proxy.getScheme())) && proxy.getHost()!=null &&
                proxy.getPort()!=0 && proxy.getPort()<=65535,"不支持的 GitHub 代理配置");
            int port=proxy.getPort()<0?(socks?1080:80):proxy.getPort();
            return new Proxy(socks?Proxy.Type.SOCKS:Proxy.Type.HTTP,InetSocketAddress.createUnresolved(proxy.getHost(),port));
        }
        return null;
    }
    private static boolean managed() {
        try {
            if(Boolean.getBoolean("sgsol.github.managed"))return true;
            for(Enumeration<NetworkInterface> e=NetworkInterface.getNetworkInterfaces();e!=null && e.hasMoreElements();){
                NetworkInterface n=e.nextElement();
                if(n.isUp() && TUNNEL.matcher(n.getName()+" "+n.getDisplayName()).find())return true;
            }
            for(int route:DIRECT) for(String file:new String[]{"update.json",FILE+".sig",FILE}){
                URI uri=URI.create(address(route,file));
                if(systemProxy(uri) || environmentProxy(uri,System.getenv())!=null)return true;
            }
            return false;
        } catch(Exception unknown){return true;}
    }
    private static HttpsURLConnection open(URI uri) throws IOException {
        Proxy proxy=systemProxy(uri)?null:environmentProxy(uri,System.getenv());
        URL url=uri.toURL();
        return (HttpsURLConnection)(proxy==null?url.openConnection():url.openConnection(proxy));
    }

    interface Open { HttpsURLConnection connect(URI uri) throws IOException; }
    static final class Network implements Source {
        private final boolean managed;
        private final Open opener;
        private long nodeDeadline;
        Network(boolean managed,Open opener){this.managed=managed;this.opener=opener;}

        // Keep the final unmodified Raw request on a separate budget.
        private long deadline(int route,String file){
            long now=System.nanoTime();
            if(route<2 && "update.json".equals(file)){
                nodeDeadline=0;
                return now+TimeUnit.MILLISECONDS.toNanos(managed?8500:route==1?2500:4500);
            }
            if(route==0 || managed)return now+TimeUnit.MILLISECONDS.toNanos(file.equals(FILE)?25000:8500);
            if(nodeDeadline==0)nodeDeadline=now+TimeUnit.SECONDS.toNanos(12);
            return nodeDeadline;
        }
        private static int remaining(long deadline) throws IOException {
            long ms=TimeUnit.NANOSECONDS.toMillis(deadline-System.nanoTime());
            if(ms<=0)throw new SocketTimeoutException("下载超时");
            return (int)ms;
        }
        private HttpsURLConnection request(int route,String file,long deadline) throws IOException {
            if(Thread.currentThread().isInterrupted())throw new InterruptedIOException("下载已取消");
            int timeout=remaining(deadline);
            HttpsURLConnection c=opener.connect(URI.create(address(route,file)));
            c.setUseCaches(false); c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(Math.min(timeout,managed || route==0?5000:2500));
            c.setReadTimeout(managed || route==0?timeout:Math.min(timeout,2500));
            c.setRequestProperty("User-Agent","SgsOlToolbox-Update/3");
            c.setRequestProperty("Cache-Control","no-cache");
            c.setRequestProperty("Accept-Encoding","identity");
            c.setRequestProperty("Accept",route==1?"application/vnd.github.raw+json":"*/*");
            return c;
        }
        private static byte[] body(HttpsURLConnection c,int limit,long deadline) throws IOException {
            int size=c.getContentLength();
            check(size<=limit,"文件超出大小限制");
            check(c.getContentEncoding()==null || "identity".equalsIgnoreCase(c.getContentEncoding()),"文件编码异常");
            try(InputStream in=c.getInputStream()){
                byte[] bytes=read(in,limit,deadline);
                check(size<0 || bytes.length==size,"文件长度不符");
                return bytes;
            }
        }
        @Override public byte[] get(int route,String file,int limit) throws Exception {
            return fetch(route,file,limit,null);
        }
        @Override public byte[] script(int route,int length,String sha) throws Exception {
            return fetch(route,FILE,length,sha);
        }
        private byte[] fetch(int route,String file,int limit,String sha) throws Exception {
            long deadline=deadline(route,file);
            HttpsURLConnection c=request(route,file,deadline);
            try {
                int status=c.getResponseCode(); check(status==200,"GitHub HTTP "+status);
                if(!managed && sha!=null && limit>=RANGE_THRESHOLD && c.getContentLength()==limit &&
                        "bytes".equalsIgnoreCase(c.getHeaderField("Accept-Ranges")) &&
                        (c.getContentEncoding()==null || "identity".equalsIgnoreCase(c.getContentEncoding()))){
                    String validator=c.getHeaderField("ETag");
                    if(validator==null || !validator.startsWith("\""))validator=c.getHeaderField("Last-Modified");
                    try {
                        byte[] joined=parts(route,limit,validator,deadline);
                        if(digest(joined).equals(sha))return joined;
                    } catch(IOException | ExecutionException | TimeoutException ignored){
                        // Keep the original GET alive when ranges are ignored, inconsistent, or slow.
                    }
                }
                return body(c,limit,deadline);
            } finally { c.disconnect(); }
        }
        private byte[] parts(int route,int size,String validator,long deadline) throws Exception {
            long end=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(remaining(deadline)/2);
            ExecutorService workers=Executors.newFixedThreadPool(PARTS,task->{
                Thread t=new Thread(task,"Toolbox-GitHub-range");
                t.setDaemon(true);
                return t;
            });
            CompletionService<Void> done=new ExecutorCompletionService<>(workers);
            byte[] joined=new byte[size];
            try {
                for(int i=0;i<PARTS;i++){
                    final int from=i*size/PARTS,to=(i+1)*size/PARTS-1;
                    done.submit(()->{
                        HttpsURLConnection part=request(route,FILE,end);
                        try {
                            String range=from+"-"+to;
                            part.setRequestProperty("Range","bytes="+range);
                            if(validator!=null)part.setRequestProperty("If-Range",validator);
                            check(part.getResponseCode()==206 && ("bytes "+range+"/"+size).equals(part.getHeaderField("Content-Range")),
                                "下载分段范围不符");
                            byte[] bytes=body(part,to-from+1,end);
                            check(bytes.length==to-from+1,"分段长度不符");
                            System.arraycopy(bytes,0,joined,from,bytes.length);
                            return null;
                        } finally { part.disconnect(); }
                    });
                }
                for(int i=0;i<PARTS;i++){
                    Future<Void> f=done.poll(remaining(end),TimeUnit.MILLISECONDS);
                    if(f==null)throw new TimeoutException();
                    f.get();
                }
                return joined;
            } finally { workers.shutdownNow(); }
        }
    }

    public static Release latest(Payload builtIn,Release saved) throws Exception {
        return latest(builtIn,saved,false);
    }
    static Release latest(Payload builtIn,Release saved,boolean systemManaged) throws Exception {
        boolean managed=systemManaged || managed();
        return latest(builtIn,saved,new Network(managed,ReleaseFeed::open),managed);
    }
    static Release latest(Payload builtIn,Release saved,Source source) throws Exception {
        return latest(builtIn,saved,source,false);
    }
    static Release latest(Payload builtIn,Release saved,Source source,boolean managed) throws Exception {
        StringBuilder errors=new StringBuilder();
        // Ask GitHub for the tiny manifest first. A public node is never allowed to
        // confirm a cached release. If GitHub is unreachable, its mirror is only a
        // hint and must supply a complete, independently signed release.
        boolean official=false;
        String attempted=null;
        for(int route:managed?MANAGED:MANIFESTS) {
            if(route>=2 && official)break;
            if(Thread.currentThread().isInterrupted())throw new InterruptedException();
            try {
                byte[] bytes=source.get(route,"update.json",8192);
                if(route<2)official=true;
                Matcher m=MANIFEST.matcher(new String(bytes,StandardCharsets.UTF_8));
                check(m.matches(),"GitHub 更新清单格式有误");
                String version=m.group(1),sha=m.group(3); int length=Integer.parseInt(m.group(2));
                check(length<MAX-1024,"清单脚本太大");
                floor(version,sha,builtIn);if(saved!=null)floor(version,sha,saved.payload);
                if(official && saved!=null && sha.equals(saved.payload.sha)){
                    check(saved.payload.js.length==length && saved.payload.version.equals(version),"清单与已有脚本身份不同");
                    saved.via=ROUTES[route];return saved;
                }
                // Main may change between reading a manifest and obtaining the signed bytes.
                // Recheck the other GitHub manifest once, without re-fetching an identical release.
                if(official){
                    String identity=version+"/"+sha+"/"+length;
                    if(identity.equals(attempted))break;
                    attempted=identity;
                }
                // Keep using the system connection. If Raw is unavailable, retry on the
                // official API without sending traffic to public nodes or splitting the file.
                int[] candidates=managed?(route==0?MANAGED:new int[]{1}):official?DIRECT:new int[]{route};
                for(int via:candidates) try {
                    if(Thread.currentThread().isInterrupted())throw new InterruptedException();
                    byte[] head=source.get(via,FILE+".sig",1024);
                    check(head.length>1 && head.length<1024 && head[head.length-1]==10,"签名文件不匹配");
                    byte[] js=source.script(via,length,sha);
                    check(js.length==length && digest(js).equals(sha),"脚本大小或摘要不匹配");
                    byte[] joined=Arrays.copyOf(head,head.length+js.length);
                    System.arraycopy(js,0,joined,head.length,js.length);
                    Release r=verify(joined);
                    check(r.payload.version.equals(version) && r.payload.sha.equals(sha),"脚本版本与清单不符");
                    r.via=ROUTES[via];return r;
                } catch(InterruptedException e){throw e;}
                  catch(Exception e){failure(errors,via,e);}
            } catch(InterruptedException e){throw e;}
              catch(Exception e){failure(errors,route,e);}
        }
        throw new IOException("GitHub 脚本更新失败（"+errors+"）");
    }
    private static void failure(StringBuilder errors,int route,Exception e) {
        if(errors.length()>0)errors.append(" / ");
        errors.append(ROUTES[route]).append(" ").append(e.getMessage()==null?e.getClass().getSimpleName():e.getMessage());
    }
}
