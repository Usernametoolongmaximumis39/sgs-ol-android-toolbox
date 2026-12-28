package tools.sgsol.channel4399;

import java.io.*;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import java.util.zip.ZipFile;
import static java.nio.charset.StandardCharsets.US_ASCII;

/** Offline. Run with release/ and optionally the path of a newly made test APK. */
public final class AccessTest {
    static void check(boolean ok,String name) { if (!ok) throw new AssertionError(name); }
    interface Work { void run() throws Exception; }
    static void reject(Work work) throws Exception {
        try { work.run(); } catch (IOException expected) { return; }
        throw new AssertionError("invalid input accepted");
    }
    static void access() throws Exception {
        String nonce=AccessServer.randomHex(16), date="Mon, 21 Dec 2026 17:06:25 GMT";
        String body="{\"nonce\": \""+nonce+"\", \"allowed\": true}";
        check(AccessServer.parse(nonce,body,date).time==Instant.parse("2026-12-21T17:06:25Z").toEpochMilli(),"UTC");
        check(!AccessServer.parse(nonce,body.replace("true","false"),date).allowed,"denial");
        reject(()->AccessServer.parse(nonce,body,null));
        reject(()->AccessServer.parse(nonce,body,date+" extra"));
        reject(()->AccessServer.parse(nonce,body,date.replace("21","32")));
        reject(()->AccessServer.parse(AccessServer.randomHex(16),body,date));
        reject(()->AccessServer.parse(nonce,body.replace("true","\"true\""),date));
        reject(()->AccessServer.parse(nonce,body.replace("true","false,\"allowed\":true"),date));
        for (String bad:new String[]{"0000000000","4294967296","1","-1","0000000001\n"})
            check(!AccessServer.validCode(bad),"code");
        check(AccessServer.validCode("4294967295"),"upper limit");
    }

    static void session() {
        List<Long> requests=new ArrayList<>();
        AccountAccess gate=new AccountAccess((code,id)->requests.add(id));
        String a="0000000001", b="0000000002";
        check(!gate.poll("",1) && requests.isEmpty(),"no account");
        check(!gate.poll(a,2) && !gate.poll(a,3) && requests.size()==1,"coalesced");
        check(!gate.poll(b,4) && !gate.poll(a,5),"switch back");
        gate.complete(requests.get(0),true,6);
        check(!gate.poll(a,7) && requests.size()==2,"late approval");
        gate.complete(requests.get(1),true,8);
        check(gate.poll(a,9),"accepted");
        check(gate.poll(a,290008) && requests.size()==3 && !gate.poll(a,300008),"expiry while pending");
        gate.complete(requests.get(2),null,300009);
        check(!gate.poll(a,300010) && requests.size()==3,"no offline grant");
        check(!gate.poll(a,305009) && requests.size()==4,"retry");
        gate.complete(requests.get(3),false,305010);
        check(!gate.poll(a,305011) && gate.status().contains("黑名单"),"blocked");
        gate.retryNow();
        check(!gate.poll(a,305012),"retry cannot authorize");
        gate.complete(requests.get(4),true,305013);
        check(gate.poll(a,305014) && !gate.poll(b,305015),"new player must verify");
        gate.reset();
        gate.complete(requests.get(5),true,305016);
        check(!gate.poll(b,305017),"background reset");
    }

    static void receipt(Path dir) throws Exception {
        ReleaseFeed.Source source=(r,file,limit)->Files.readAllBytes(dir.resolve(file));
        ReleaseFeed.Release release=ReleaseFeed.latest(null,null,source);
        long now=Instant.parse("2026-12-21T17:06:25Z").toEpochMilli();
        byte[] bytes=ApkInstallReceipt.create(now,release);
        ApkInstallReceipt receipt=ApkInstallReceipt.read(bytes,release.payload.js);
        check(!receipt.coversActivation(now-1) && receipt.coversActivation(now) &&
            receipt.coversActivation(now+86400000) && !receipt.coversActivation(now+86400001),"24h inclusive");
        reject(()->ApkInstallReceipt.read(new String(bytes,US_ASCII).replace("RELEASE-2","RELEASE-1")
            .getBytes(US_ASCII),release.payload.js));
        byte[] corrupt=release.payload.js.clone();
        corrupt[100]^=1;
        reject(()->ApkInstallReceipt.read(bytes,corrupt));
        ReleaseFeed.Source mirrorOnly=(r,file,limit)->{
            if (r<2) throw new IOException("origin unavailable");
            return source.get(r,file,limit);
        };
        check(ReleaseFeed.fetch(release.payload,null,true,mirrorOnly).payload.sha.equals(release.payload.sha),
            "signed mirror fallback after origin failure");
        check(ReleaseFeed.fetch(release.payload,null,true,source).payload.sha.equals(release.payload.sha),"full verification");
    }

    public static void main(String[] args) throws Exception {
        access(); session(); receipt(Paths.get(args[0]));
        if (args.length>1) try (ZipFile apk=new ZipFile(args[1])) {
            byte[] record=apk.getInputStream(apk.getEntry("assets/"+ApkInstallReceipt.ASSET)).readAllBytes();
            byte[] script=apk.getInputStream(apk.getEntry("assets/scripts/sgsol-toolbox-4399.js")).readAllBytes();
            ApkInstallReceipt receipt=ApkInstallReceipt.read(record,script);
            String loader=new String(apk.getInputStream(apk.getEntry("assets/scripts/sgsol-toolbox-loader.js")).readAllBytes(),US_ASCII);
            check(loader.contains("verifiedScriptPath") && !loader.contains("githubScriptPath"),"APK gated loader");
            System.out.println("APK receipt UTC "+Instant.ofEpochMilli(receipt.verifiedAt)+" JS "+receipt.release.payload.version);
        }
        System.out.println("PASS server time, receipts, signed updates, account access and stale responses");
    }
}
