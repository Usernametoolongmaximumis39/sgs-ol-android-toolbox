package tools.sgsol.channel4399;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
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
        "https://cdn.jsdelivr.net"+CDN_PATH, "https://ghfast.top/"+RAW, "https://gh-proxy.com/"+RAW,
        "https://gcore.jsdelivr.net"+CDN_PATH, "https://testingcf.jsdelivr.net"+CDN_PATH, "https://ghproxy.net/"+RAW, "https://gh.monlor.com/"+RAW,
        "https://cdn.jsdmirror.com"+CDN_PATH, "https://jsd.onmicrosoft.cn"+CDN_PATH };
    private static final String[] ROUTES = {"GitHub Raw","GitHub API","Fastly jsDelivr","jsDelivr","ghfast.top","gh-proxy.com",
        "Gcore jsDelivr","Cloudflare jsDelivr","ghproxy.net","gh.monlor.com","jsDelivr 镜像","Cloudflare 国内镜像"};
    // A fresh GitHub response can confirm a cached signature. CDN manifests
    // are only hints. Keep the original Raw address as the last retry.
    // Include a mirror in the first four attempts even with both system and
    // direct transports. A blocked GitHub host must not fill every slot.
    private static final int[] MANIFESTS = {1,5,0,2,10,11,9,8,6,4,3,7,0}, FILES = {2,10,5,11,1,9,8,6,4,3,7,0};
    private static volatile int preferred = -1;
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
    static int preferredRoute() { return preferred; }
    static void preferRoute(int route) { if (route>=0 && route<routeCount()) preferred=route; }
    static void resetPreferredRoute() { preferred=-1; }
    static int routeCount() { return BASE.length+(customBase()!=null?1:0); }
    static String routeName(int route) {
        if (route>=0 && route<ROUTES.length) return ROUTES[route];
        return route==BASE.length && customBase()!=null ? "自定义加速" : "线路"+route;
    }
    // Optional HTTPS prefix. Users paste the directory that already contains the
    // three public release files, for example a personal ghproxy or jsDelivr path.
    static String customBase() {
        String raw=System.getProperty("sgsol.github.mirror");
        if (raw==null || raw.trim().isEmpty()) raw=System.getenv("SGSOL_GITHUB_MIRROR");
        if (raw==null) return null;
        raw=raw.trim();
        try {
            URI uri=URI.create(raw);
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost()==null || uri.getUserInfo()!=null
                    || uri.getQuery()!=null || uri.getFragment()!=null || (uri.getPort()!=-1 && uri.getPort()!=443))
                return null;
            String path=uri.getPath()==null || uri.getPath().isEmpty() ? "/" : uri.getPath();
            if (path.contains("..") || path.contains("\\")) return null;
            if (!path.endsWith("/")) path+="/";
            return "https://"+uri.getHost().toLowerCase(Locale.ROOT)+path;
        } catch (IllegalArgumentException invalid) { return null; }
    }

    static String address(int route,String file) throws IOException {
        check(FILE.equals(file) || (FILE+".sig").equals(file) || "update.json".equals(file), "无效的更新地址");
        if (route>=0 && route<BASE.length) return BASE[route]+file+(route==1?"?ref=main":"");
        String custom=customBase();
        check(route==BASE.length && custom!=null, "无效的更新地址");
        return custom+file;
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
            if(setting(System.getenv(),"HTTPS_PROXY")!=null || setting(System.getenv(),"HTTP_PROXY")!=null ||
                setting(System.getenv(),"ALL_PROXY")!=null)return true;
            FutureTask<Boolean> scan=new FutureTask<>(()->{
                for(int route:fileRoutes())if(systemProxy(URI.create(address(route,FILE))))return true;
                return false;
            });
            Thread t=new Thread(scan,"Toolbox-GitHub-PAC");t.setDaemon(true);t.start();
            try {return scan.get(400,TimeUnit.MILLISECONDS);}
            finally {scan.cancel(true);}
        } catch(InterruptedException interrupted){
            Thread.currentThread().interrupt();return true;
        } catch(Exception unknown){return true;}
    }
    private static HttpsURLConnection open(URI uri) throws IOException {
        Proxy proxy=systemProxy(uri)?null:environmentProxy(uri,System.getenv());
        URL url=uri.toURL();
        return (HttpsURLConnection)(proxy==null?url.openConnection():url.openConnection(proxy));
    }
    private static HttpsURLConnection direct(URI uri) throws IOException {
        return (HttpsURLConnection)uri.toURL().openConnection(Proxy.NO_PROXY);
    }

    interface Open { HttpsURLConnection connect(URI uri) throws IOException; }
    static final class Network implements Source {
        private final boolean managed;
        private final Open opener;
        private final AtomicBoolean splitting=new AtomicBoolean();
        Network(boolean managed,Open opener){this.managed=managed;this.opener=opener;}

        // No earlier node (or signature request) can exhaust the next one's budget.
        private static int budget(int route,boolean script){
            boolean official=route<=1;
            return script?(official?25000:12000):official?4500:4000;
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
            boolean official=route<=1;
            c.setConnectTimeout(Math.min(timeout,official?5000:3500));
            c.setReadTimeout(Math.min(timeout,official?9000:5000));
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
            long deadline=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(budget(route,FILE.equals(file)));
            HttpsURLConnection c=request(route,file,deadline);
            try {
                int status=c.getResponseCode(); check(status==200,"GitHub HTTP "+status);
                if(!managed && sha!=null && limit>=RANGE_THRESHOLD && c.getContentLength()==limit &&
                        "bytes".equalsIgnoreCase(c.getHeaderField("Accept-Ranges")) &&
                        (c.getContentEncoding()==null || "identity".equalsIgnoreCase(c.getContentEncoding())) &&
                        splitting.compareAndSet(false,true)){
                    String validator=c.getHeaderField("ETag");
                    if(validator==null || !validator.startsWith("\""))validator=c.getHeaderField("Last-Modified");
                    try {
                        byte[] joined=parts(route,limit,validator,deadline);
                        if(digest(joined).equals(sha))return joined;
                    } catch(IOException | ExecutionException | TimeoutException ignored){
                        // Keep the original GET alive when ranges are ignored, inconsistent, or slow.
                    } finally {splitting.set(false);}
                }
                c.setReadTimeout(Math.min(c.getReadTimeout(),remaining(deadline)));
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
        return latest(builtIn,saved,systemManaged,false);
    }
    static Release latest(Payload builtIn,Release saved,boolean systemManaged,boolean requireOrigin) throws Exception {
        boolean managed=systemManaged || managed();
        Network system=new Network(managed,ReleaseFeed::open);
        return managed?fetch(builtIn,saved,requireOrigin,system,new Network(false,ReleaseFeed::direct)):fetch(builtIn,saved,requireOrigin,system);
    }

    interface Read<T> { T verified(Source source,int route) throws Exception; }
    private static final class Candidate {
        final Source source;
        final int route,path;
        Candidate(Source source,int route,int path){this.source=source;this.route=route;this.path=path;}
        String via(){return routeName(route)+(path==0?"":" · 直连");}
    }
    private static int[] fileRoutes() {
        return withMemory(FILES,true);
    }
    // Manifests stay origin-first so a cached signature can still be confirmed
    // by GitHub. The large script download prefers the last working mirror.
    private static int[] withMemory(int[] routes,boolean preferLast) {
        List<Integer> order=new ArrayList<>();
        int custom=customBase()!=null?BASE.length:-1;
        if(preferLast && preferred>=0 && preferred<routeCount() && (routes.length==0 || routes[0]!=preferred))
            order.add(preferred);
        for(int route:routes) order.add(route);
        if(custom>=0 && !order.contains(custom)) order.add(custom);
        int[] result=new int[order.size()];
        for(int i=0;i<order.size();i++) result[i]=order.get(i);
        return result;
    }
    private static List<Candidate> plan(Source[] paths,int[] routes){
        List<Candidate> result=new ArrayList<>();
        for(int route:routes)for(int i=0;i<paths.length;i++)result.add(new Candidate(paths[i],route,i));
        return result;
    }
    static final class Result<T> {
        final T value;
        final String via;
        final int route;
        Result(T value,Candidate c){this.value=value;via=c.via();route=c.route;}
    }

    // Delay the next job only while the current one is making a healthy start.
    // Keep untried candidates if a valid-looking manifest later fails signature
    // verification. A stuck proxy lookup must not hold all worker slots forever.
    private static <T> Result<T> first(List<Candidate> remaining,boolean script,Read<T> read) throws Exception {
        ExecutorService workers=Executors.newCachedThreadPool(task->{
            Thread t=new Thread(task,"Toolbox-GitHub-route"); t.setDaemon(true); return t;
        });
        CompletionService<Result<T>> completed=new ExecutorCompletionService<>(workers);
        Map<Future<Result<T>>,Candidate> pending=new LinkedHashMap<>();
        Map<Future<Result<T>>,Long> deadlines=new HashMap<>();
        Queue<Candidate> todo=new ArrayDeque<>(remaining);
        try {
            Exception last=null;
            while(!todo.isEmpty() || !pending.isEmpty()){
                if(Thread.currentThread().isInterrupted())throw new InterruptedException();
                if(!todo.isEmpty() && pending.size()<4){
                    Candidate c=todo.remove();
                    Future<Result<T>> job=completed.submit(()->new Result<>(read.verified(c.source,c.route),c));
                    pending.put(job,c);
                    long ms=Network.budget(c.route,script)+1000;
                    deadlines.put(job,System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(ms));
                }
                long wait=Collections.min(deadlines.values())-System.nanoTime();
                if(!todo.isEmpty() && pending.size()<4)wait=Math.min(wait,TimeUnit.MILLISECONDS.toNanos(220));
                Future<Result<T>> f=completed.poll(Math.max(0,wait),TimeUnit.NANOSECONDS);
                if(f==null){
                    for(Future<Result<T>> job:new ArrayList<>(pending.keySet())){
                        if(deadlines.get(job)>System.nanoTime())continue;
                        job.cancel(true);deadlines.remove(job);
                        Candidate c=pending.remove(job);remaining.remove(c);
                        last=new SocketTimeoutException(c.via()+" 超时");
                    }
                    continue;
                }
                Candidate c=pending.remove(f);
                if(c==null)continue;
                deadlines.remove(f);remaining.remove(c);
                try { return f.get(); }
                catch(ExecutionException failure){
                    Throwable cause=failure.getCause();
                    if(cause instanceof InterruptedException)throw (InterruptedException)cause;
                    if(cause instanceof Error)throw (Error)cause;
                    last=new IOException(c.via()+" "+cause.getMessage(),cause);
                }
            }
            throw last==null?new IOException("所有线路均不可用"):last;
        } finally { workers.shutdownNow(); }
    }

    private static final class Manifest {
        final String version,sha;
        final int length;
        Manifest(byte[] bytes,Payload builtIn,Release saved)throws IOException{
            Matcher m=MANIFEST.matcher(new String(bytes,StandardCharsets.UTF_8));
            check(m.matches(),"GitHub 更新清单格式有误");
            version=m.group(1);sha=m.group(3);length=Integer.parseInt(m.group(2));
            check(length<MAX-1024,"清单脚本太大");
            floor(version,sha,builtIn);
            if(saved!=null){
                floor(version,sha,saved.payload);
                if(sha.equals(saved.payload.sha))
                    check(saved.payload.js.length==length && saved.payload.version.equals(version),"清单与已有脚本身份不同");
            }
        }
    }

    static Release latest(Payload builtIn,Release saved,Source... paths) throws Exception {
        return fetch(builtIn,saved,false,paths);
    }
    static Release fetch(Payload builtIn,Release saved,boolean requireOrigin,Source... paths) throws Exception {
        try {
            return fetchOnce(builtIn,saved,requireOrigin,paths);
        } catch(InterruptedException e){throw e;}
          catch(Exception originFailed){
            if(!requireOrigin) throw originFailed;
            // Official GitHub is preferred for freshness, but a publisher-signed
            // mirror copy is enough when the origin is blocked. Version floors
            // still reject anything older than the APK or the saved cache.
            try { return fetchOnce(builtIn,saved,false,paths); }
            catch(InterruptedException e){throw e;}
            catch(Exception mirrorFailed){
                originFailed.addSuppressed(mirrorFailed);
                throw originFailed;
            }
        }
    }
    private static Release fetchOnce(Payload builtIn,Release saved,boolean requireOrigin,Source... paths) throws Exception {
        StringBuilder errors=new StringBuilder();
        Set<String> attempted=new HashSet<>();
        List<Candidate> manifests=plan(paths,requireOrigin ? new int[]{1,0,0} : withMemory(MANIFESTS,false));
        while(!manifests.isEmpty()){
            if(Thread.currentThread().isInterrupted())throw new InterruptedException();
            int route=manifests.get(0).route;
            try {
                Result<Manifest> result=first(manifests,false,(source,r)->
                    new Manifest(source.get(r,"update.json",8192),builtIn,saved));
                Manifest m=result.value;
                route=result.route;
                if(route<2 && saved!=null && m.sha.equals(saved.payload.sha)){
                    saved.via=result.via; preferRoute(result.route); return saved;
                }
                // Mirror metadata cannot confirm the cache or authorize code.
                // A changed branch gets a fresh attempt for each distinct identity.
                if(!attempted.add(m.version+"/"+m.sha+"/"+m.length))continue;
                Result<byte[]> script=first(plan(paths,withMemory(FILES,true)),true,(source,r)->{
                    byte[] js=source.script(r,m.length,m.sha);
                    check(js.length==m.length && digest(js).equals(m.sha),"脚本大小或摘要不匹配");
                    return js;
                });
                Result<Release> signed=first(plan(paths,withMemory(FILES,true)),false,(source,r)->{
                    byte[] head=source.get(r,FILE+".sig",1024);
                    check(head.length>1 && head.length<1024 && head[head.length-1]==10,"签名文件不匹配");
                    byte[] js=script.value;
                    byte[] joined=Arrays.copyOf(head,head.length+js.length);
                    System.arraycopy(js,0,joined,head.length,js.length);
                    Release release=verify(joined);
                    check(release.payload.version.equals(m.version) && release.payload.sha.equals(m.sha),"脚本版本与清单不符");
                    return release;
                });
                signed.value.via=script.via;
                preferRoute(script.route);
                return signed.value;
            } catch(InterruptedException e){throw e;}
              catch(Exception e){failure(errors,route,e);}
        }
        throw new IOException((requireOrigin?"GitHub 官方线路不可用":"GitHub 官方与加速线路均不可用")+"（"+errors+"）");
    }
    private static void failure(StringBuilder errors,int route,Exception e) {
        if(errors.length()>0)errors.append(" / ");
        errors.append(routeName(route)).append(" ").append(e.getMessage()==null?e.getClass().getSimpleName():e.getMessage());
    }
}
