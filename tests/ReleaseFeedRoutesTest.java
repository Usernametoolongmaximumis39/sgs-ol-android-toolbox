package tools.sgsol.channel4399;

import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.security.cert.Certificate;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import javax.net.ssl.HttpsURLConnection;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Offline. Compile together with android/src/ReleaseFeed.java and pass release/ as the first argument. */
public final class ReleaseFeedRoutesTest {
    private static final String JS=ReleaseFeed.FILE, SIG=JS+".sig", META="update.json";
    private static final Map<String,byte[]> files=new HashMap<>();
    private static void check(boolean ok,String label){if(!ok)throw new AssertionError(label);}
    interface Work {void run() throws Exception;}
    private static void reject(Work work,String label) throws Exception {
        try {work.run();} catch(IOException expected){return;}
        throw new AssertionError(label);
    }
    private static void routes() throws Exception {
        String repo="Usernametoolongmaximumis39/sgs-ol-android-toolbox";
        String raw="https://raw.githubusercontent.com/"+repo+"/main/release/"+JS;
        String path="/gh/"+repo+"@main/release/"+JS;
        String[] urls={raw,"https://api.github.com/repos/"+repo+"/contents/release/"+JS+"?ref=main",
            "https://fastly.jsdelivr.net"+path,"https://cdn.jsdelivr.net"+path,
            "https://ghfast.top/"+raw,"https://gh-proxy.com/"+raw,
            "https://gcore.jsdelivr.net"+path,"https://testingcf.jsdelivr.net"+path,"https://ghproxy.net/"+raw,"https://gh.monlor.com/"+raw,
            "https://cdn.jsdmirror.com"+path,"https://jsd.onmicrosoft.cn"+path};
        for(int i=0;i<urls.length;i++)check(ReleaseFeed.address(i,JS).equals(urls[i]),"route "+i);
        for(String bad:new String[]{"../"+JS,JS+"?token=test",JS+"#x",raw,"private.json"})
            reject(()->ReleaseFeed.address(4,bad),"untrusted URL");
        reject(()->ReleaseFeed.address(12,JS),"custom route stays closed until configured");
        System.setProperty("sgsol.github.mirror","https://mirror.example/gh/"+repo+"@main/release");
        try {
            check(ReleaseFeed.customBase().equals("https://mirror.example/gh/"+repo+"@main/release/"),"custom prefix");
            check(ReleaseFeed.address(12,JS).equals("https://mirror.example/gh/"+repo+"@main/release/"+JS),"custom address");
        } finally { System.clearProperty("sgsol.github.mirror"); }
        System.setProperty("sgsol.github.mirror","http://mirror.example/release/");
        try { check(ReleaseFeed.customBase()==null,"custom mirror must be HTTPS"); }
        finally { System.clearProperty("sgsol.github.mirror"); }
        Map<String,String> env=new HashMap<>();
        env.put("HTTPS_PROXY","localhost:8080");
        env.put("ALL_PROXY","socks5h://localhost:9000");
        check(ReleaseFeed.environmentProxy(URI.create(raw),env).type()==Proxy.Type.HTTP,"proxy priority");
        env.remove("HTTPS_PROXY");
        check(ReleaseFeed.environmentProxy(URI.create(raw),env).type()==Proxy.Type.SOCKS,"SOCKS selection");
        env.put("NO_PROXY","localhost,.githubusercontent.com");
        check(ReleaseFeed.environmentProxy(URI.create(raw),env)==null,"proxy bypass");
        env.clear();env.put("https_proxy","http://localhost:8181");
        check(ReleaseFeed.environmentProxy(URI.create(raw),env).type()==Proxy.Type.HTTP,"lowercase proxy");
    }
    private static void release() throws Exception {
        ReleaseFeed.resetPreferredRoute();
        List<String> seen=Collections.synchronizedList(new ArrayList<>());
        ReleaseFeed.Source good=(r,n,max)->{
            seen.add(r+"/"+n);
            check(files.get(n).length<=max,"requested limit");
            return files.get(n);
        };
        ReleaseFeed.Release saved=ReleaseFeed.latest(null,null,good);
        check(seen.equals(Arrays.asList("1/"+META,"2/"+JS,"2/"+SIG)),"official metadata, verified accelerated files");
        seen.clear();
        check(ReleaseFeed.latest(saved.payload,saved,good)==saved &&
            seen.equals(Collections.singletonList("1/"+META)),"cached API handshake");

        for(String blocked:new String[]{META,SIG,JS}){
            ReleaseFeed.Source broken=(r,n,max)->{
                if(n.equals(blocked))throw new SocketTimeoutException();
                return files.get(n);
            };
            for(boolean bypass:new boolean[]{true,false}){
                ReleaseFeed.Source other=(r,n,max)->{
                    if(!n.equals(blocked))throw new IOException("other files inaccessible");
                    return files.get(n);
                };
                ReleaseFeed.Release online=ReleaseFeed.latest(null,null,bypass?broken:other,bypass?other:broken);
                check(online.payload.sha.equals(saved.payload.sha),"mixed system and direct "+blocked);
                check(online.via.contains("直连")==(bypass==JS.equals(blocked)),"report winning transport");
            }
        }
        AtomicInteger attempts=new AtomicInteger();
        ReleaseFeed.Source blocked=(r,n,max)->{
            attempts.incrementAndGet();Thread.sleep(30000);throw new SocketTimeoutException();
        };
        long start=System.nanoTime();
        check(ReleaseFeed.latest(null,null,blocked,good).via.endsWith("直连") &&
            (System.nanoTime()-start)<5000000000L && attempts.get()>=3,"a hanging proxy cannot stall direct requests");
        for(String broken:new String[]{JS,SIG,META}){
            ReleaseFeed.Source portal=(r,n,max)->broken.equals(n)?"<html>login</html>".getBytes(UTF_8):files.get(n);
            check(ReleaseFeed.latest(null,null,portal,good).payload.sha.equals(saved.payload.sha),"reject captive portal "+broken);
        }

        seen.clear();
        ReleaseFeed.resetPreferredRoute();
        ReleaseFeed.latest(null,null,(r,n,max)->{
            byte[] bytes=good.get(r,n,max);
            if(!META.equals(n) && r!=0)throw new IOException("offline");
            return bytes;
        });
        check(seen.equals(Arrays.asList("1/"+META,"2/"+JS,"10/"+JS,"5/"+JS,"11/"+JS,"1/"+JS,"9/"+JS,"8/"+JS,"6/"+JS,"4/"+JS,"3/"+JS,"7/"+JS,"0/"+JS,
            "2/"+SIG,"10/"+SIG,"5/"+SIG,"11/"+SIG,"1/"+SIG,"9/"+SIG,"8/"+SIG,"6/"+SIG,"4/"+SIG,"3/"+SIG,"7/"+SIG,"0/"+SIG)),"complete independent Raw fallback");
        for(int i=6;i<=11;i++){
            final int only=i;
            check(ReleaseFeed.latest(null,null,(r,n,max)->{
                if(r!=only)throw new IOException("blocked");
                return files.get(n);
            }).payload.sha.equals(saved.payload.sha),"single mirror "+i);
        }
        seen.clear();
        ReleaseFeed.resetPreferredRoute();
        ReleaseFeed.latest(null,null,(r,n,max)->{
            byte[] bytes=good.get(r,n,max);
            if((r==2 && n.equals(JS)) || (r==2 && n.equals(SIG))){
                bytes=bytes.clone();bytes[45]^=1;
            }
            return bytes;
        });
        check(seen.contains("10/"+JS) && seen.get(seen.size()-1).equals("10/"+SIG),"bad hash and bad signature must rotate");
        seen.clear();
        ReleaseFeed.latest(null,null,(r,n,max)->{
            byte[] bytes=good.get(r,n,max);
            if(r==1 && n.equals(META))
                return new String(bytes,UTF_8).replace(saved.payload.sha,ReleaseFeed.digest(new byte[0])).getBytes(UTF_8);
            return bytes;
        });
        check(seen.contains("5/"+META),"stale API digest must recheck a different endpoint");
        byte[] stale=new String(files.get(META),UTF_8).replace(saved.payload.sha,
            ReleaseFeed.digest(new byte[0])).getBytes(UTF_8);
        ReleaseFeed.Source wrongHint=(r,n,max)->{
            if(n.equals(META))return stale;
            throw new IOException("proxy unavailable");
        };
        ReleaseFeed.Source directApi=(r,n,max)->{
            if(r!=1)throw new IOException("only direct API available");
            return files.get(n);
        };
        check(ReleaseFeed.latest(null,null,wrongHint,directApi).payload.sha.equals(saved.payload.sha),
            "stale but well-formed proxy hint cannot suppress direct metadata on the same endpoint");
        check(ReleaseFeed.latest(null,null,(r,n,max)->{
            if(r<2 && n.equals(META))return stale;
            if(r!=5)throw new IOException("only one good mirror available");
            return files.get(n);
        }).payload.sha.equals(saved.payload.sha),"recover independently signed mirror after stale official hints");
        start=System.nanoTime();
        check(ReleaseFeed.latest(null,null,(r,n,max)->{
            if(META.equals(n) && r<2)return blocked.get(r,n,max);
            return files.get(n);
        }).payload.sha.equals(saved.payload.sha) && System.nanoTime()-start<3000000000L,
            "both official metadata sockets may stall without starving nodes");
        seen.clear();
        ReleaseFeed.resetPreferredRoute();
        ReleaseFeed.Release mirrored=ReleaseFeed.latest(saved.payload,saved,(r,n,max)->{
            if(r<2)throw new IOException("offline");
            return good.get(r,n,max);
        });
        check(mirrored!=saved && seen.equals(Arrays.asList("5/"+META,"2/"+JS,"2/"+SIG)),
            "a public manifest cannot confirm cached bytes");
        ReleaseFeed.Release recovered=ReleaseFeed.latest(saved.payload,saved,(r,n,max)->{
            if(r<2 && n.equals(META))return "{}".getBytes(UTF_8);
            return files.get(n);
        });
        check(recovered!=saved && Arrays.equals(saved.envelope,recovered.envelope),
            "malformed official responses require complete signed recovery");
        reject(()->ReleaseFeed.latest(null,null,(r,n,max)->{
            if(r<2 && n.equals(META))return "{}".getBytes(UTF_8);
            if(n.equals(SIG))return new byte[]{1,2,10};
            return files.get(n);
        }),"broken official metadata must not permit an unverified hint");
        seen.clear();
        ReleaseFeed.resetPreferredRoute();
        reject(()->ReleaseFeed.latest(null,null,(r,n,max)->{
            seen.add(r+"/"+n); throw new IOException("not available");
        }),"total failure");
        check(seen.equals(Arrays.asList("1/"+META,"5/"+META,"0/"+META,"2/"+META,"10/"+META,"11/"+META,"9/"+META,"8/"+META,"6/"+META,"4/"+META,"3/"+META,"7/"+META,"0/"+META)),
            "every manifest, original last");
        reject(()->ReleaseFeed.latest(null,null,(r,n,max)->{
            if(r<2)throw new IOException("offline");
            if(n.equals(SIG))return new byte[]{1,2,10};
            return files.get(n);
        }),"a public manifest and digest alone must never authenticate a script");
        for(String damaged:new String[]{SIG,JS}){
            reject(()->ReleaseFeed.latest(null,null,(r,n,max)->{
                byte[] bytes=files.get(n).clone();
                if(n.equals(damaged))bytes[45]^=1;
                return bytes;
            }),"tampered "+damaged);
        }
        String manifest=new String(files.get(META),UTF_8);
        for(String damaged:new String[]{manifest.replace(saved.payload.version,"0.0.0"),
                manifest.replace(saved.payload.sha,ReleaseFeed.digest(new byte[0])),
                manifest.replace(saved.payload.version,"99999.0.1"),
                manifest.replace(String.valueOf(saved.payload.js.length),"2097152")}){
            reject(()->ReleaseFeed.latest(saved.payload,saved,(r,n,max)->
                n.equals(META)?damaged.getBytes(UTF_8):files.get(n)),"invalid version, size or hash");
        }
        byte[] disk=saved.envelope.clone();
        disk[disk.length-1]^=1;
        reject(()->ReleaseFeed.verify(disk),"tampered local cache");

        ReleaseFeed.resetPreferredRoute();
        ReleaseFeed.preferRoute(9);
        seen.clear();
        ReleaseFeed.latest(null,null,good);
        check(seen.contains("1/"+META) && seen.contains("9/"+JS) && seen.get(seen.size()-1).equals("9/"+SIG),
            "remembered file route is tried first");
        ReleaseFeed.resetPreferredRoute();

        ReleaseFeed.Source originDown=(r,n,max)->{
            if(r<2)throw new IOException("origin blocked");
            return files.get(n);
        };
        check(ReleaseFeed.fetch(null,null,true,originDown).payload.sha.equals(saved.payload.sha),
            "signed mirrors can finish a first install when GitHub origin is blocked");
        ReleaseFeed.resetPreferredRoute();
    }

    private enum Mode {NORMAL, IGNORED, WRONG_RANGE, DAMAGED, OVERSIZE, REDIRECT, ENCODED}
    private static final class Fixture implements ReleaseFeed.Open {
        final AtomicInteger ranges=new AtomicInteger(),fullBodies=new AtomicInteger();
        final byte[] js;
        final Mode mode;
        Fixture(byte[] js,Mode mode){this.js=js;this.mode=mode;}
        @Override public HttpsURLConnection connect(URI uri) throws IOException {
            return new HttpsURLConnection(uri.toURL()){
                int first=0,last=js.length-1;
                boolean range=false;
                @Override public int getResponseCode(){
                    check(!getUseCaches() && !getInstanceFollowRedirects(),"no redirect or cache");
                    check("identity".equals(getRequestProperty("Accept-Encoding")),"identity encoding");
                    check("application/vnd.github.raw+json".equals(getRequestProperty("Accept")),"raw API Accept");
                    if(mode==Mode.REDIRECT)return 302;
                    String h=getRequestProperty("Range");
                    if(h==null)return 200;
                    check("\"revision\"".equals(getRequestProperty("If-Range")),"validator");
                    ranges.incrementAndGet();range=true;
                    String[] parts=h.substring("bytes=".length()).split("-");
                    first=Integer.parseInt(parts[0]);last=Integer.parseInt(parts[1]);
                    return mode==Mode.IGNORED?200:206;
                }
                @Override public String getHeaderField(String name){
                    if("Content-Range".equals(name))return mode==Mode.WRONG_RANGE?"bytes 0-1/2":"bytes "+first+"-"+last+"/"+js.length;
                    if("Accept-Ranges".equals(name))return "bytes";
                    if("ETag".equals(name))return "\"revision\"";
                    return null;
                }
                @Override public int getContentLength(){return last-first+1+(mode==Mode.OVERSIZE?1:0);}
                @Override public String getContentEncoding(){return mode==Mode.ENCODED?"gzip":null;}
                @Override public InputStream getInputStream(){
                    if(!range)fullBodies.incrementAndGet();
                    byte[] bytes=Arrays.copyOfRange(js,first,last+1);
                    if(range && mode==Mode.DAMAGED)bytes[0]^=1;
                    return new ByteArrayInputStream(bytes);
                }
                public void disconnect(){}
                public boolean usingProxy(){return false;}
                public void connect(){}
                public String getCipherSuite(){return null;}
                public Certificate[] getLocalCertificates(){return null;}
                public Certificate[] getServerCertificates(){return null;}
            };
        }
    }
    private static void download() throws Exception {
        byte[] js=files.get(JS);
        String sha=ReleaseFeed.digest(js);
        for(Mode mode:Mode.values()){
            Fixture mock=new Fixture(js,mode);
            ReleaseFeed.Network net=new ReleaseFeed.Network(false,mock);
            if(mode==Mode.OVERSIZE || mode==Mode.REDIRECT || mode==Mode.ENCODED){
                reject(()->net.script(1,js.length,sha),"invalid response "+mode);
                continue;
            }
            check(Arrays.equals(net.script(1,js.length,sha),js),"script "+mode);
            check(mock.ranges.get()>0 && mock.ranges.get()<=4,"range requests "+mode);
            if(mode==Mode.NORMAL)check(mock.ranges.get()==4,"four parts");
            check(mock.fullBodies.get()==(mode==Mode.NORMAL?0:1),"original body fallback "+mode);
        }
        for(int size:new int[]{524287,524288,524289})for(boolean managed:new boolean[]{true,false}){
            byte[] bytes=Arrays.copyOf(js,size);
            Fixture f=new Fixture(bytes,Mode.NORMAL);
            new ReleaseFeed.Network(managed,f).script(1,size,ReleaseFeed.digest(bytes));
            check(f.ranges.get()==(managed || size<524288?0:4),"range threshold "+size);
        }
    }
    public static void main(String[] args) throws Exception {
        for(String name:new String[]{META,SIG,JS})files.put(name,Files.readAllBytes(Paths.get(args[0],name)));
        routes();release();download();
        System.out.println("PASS ReleaseFeed routing, system proxy preference, trust boundaries, signed fallback and range recovery");
    }
}
