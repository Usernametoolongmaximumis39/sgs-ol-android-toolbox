package tools.sgsol.channel4399;

import java.io.IOException;
import java.net.*;

/** Optional network probe. Download and verify a published script without executing or installing it. */
public final class ReleaseFeedLive {
    public static void main(String[] args) throws Exception {
        if(args.length<1 || !args[0].matches("[a-f0-9]{64}"))
            throw new IllegalArgumentException("Pass the expected release SHA-256, optionally followed by --blocked-proxy");
        boolean blocked=args.length==2 && "--blocked-proxy".equals(args[1]);
        long start=System.nanoTime();
        try {
            ReleaseFeed.Release release;
            if(blocked){
                // Some Android providers ignore custom ProxySelector hints.
                // Pin a failed transport on the fixture connection itself.
                Proxy unavailable=new Proxy(Proxy.Type.HTTP,new InetSocketAddress("127.0.0.1",1));
                ReleaseFeed.Network failed=new ReleaseFeed.Network(true,uri->
                    (javax.net.ssl.HttpsURLConnection)uri.toURL().openConnection(unavailable));
                ReleaseFeed.Network direct=new ReleaseFeed.Network(false,uri->
                    (javax.net.ssl.HttpsURLConnection)uri.toURL().openConnection(Proxy.NO_PROXY));
                release=ReleaseFeed.latest(null,null,failed,direct);
            }else release=ReleaseFeed.latest(null,null);
            if(!args[0].equals(release.payload.sha) || (blocked && !release.via.endsWith("直连")))
                throw new IOException("Unexpected bytes or transport: "+release.via);
            System.out.println("PASS v"+release.payload.version+" "+release.via+" "+release.payload.js.length+
                " bytes "+release.payload.sha+" "+(System.nanoTime()-start)/1000000+" ms");
        } catch(Exception error){
            error.printStackTrace(System.err);
            System.exit(1);
        }
        System.exit(0);
    }
}
