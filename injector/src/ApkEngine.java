import com.android.apksig.*;
import com.android.apksig.apk.ApkUtils;
import com.android.apksig.internal.apk.AndroidBinXmlParser;
import com.android.tools.smali.dexlib2.dexbacked.DexBackedDexFile;
import java.io.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.security.cert.X509Certificate;
import java.util.*;
import java.util.zip.*;
import tools.sgsol.channel4399.ReleaseFeed;
import tools.sgsol.channel4399.ApkInstallReceipt;
import tools.sgsol.channel4399.AccessServer;

public final class ApkEngine {
    static final String STOCK = "a612ed731a304f059bd9f66c6eb8ff2f0156938981d85d5ac5d096a637f852a1";
    static String stockCertificate(String pkg) throws IOException {
        return switch (pkg) {
            case "com.sanguosha.sgsolaxiaomi.mi" -> "17d251c5e28a4f5e8ea898a6dcfaf78dc52500bac12e435e4cbcc6e19d70df78";
            case "com.sanguosha.sgsolauc.uc" -> "c74bcef49a25da9fcfef5a6f721a58f62f19deef39ad1b9ce15be32e21445fe8";
            case "com.gameabc.sgspad", "com.sanguosha.sgsolly.m4399", "com.yoka.sgsol.vivo", "com.gameabc.sgspad.huawei", "com.yoka.sgsol.honor", "com.tencent.tmgp.sgspad.yyb" -> STOCK;
            case "com.sgspad.nearme.gamecenter" -> "84d27678adf5babdc2a65d89dd2a77f08abe16a0b76183324ccaa9b3d648465a";
            default -> null;
        };
    }
    static final String CONFIG = "assets/scripts/config.js", BASE = "assets/scripts/sgsol-toolbox-";
    static final String SCRIPT = BASE+"4399.js", LOADER = BASE+"loader.js", PANEL = BASE+"ui.html";
    static final String RECEIPT = "assets/"+ApkInstallReceipt.ASSET;
    static final String BRIDGE = "Lh5/sgs/platform/JSBridge;", TOOLBOX = "Ltools/sgsol/channel4399/ToolboxBridge;";
    static final int MIB = 1024*1024;
    record Profile(String pkg, String version, int code, String channel, int count) {}
    static void require(boolean ok, String why) throws IOException { if (!ok) throw new IOException(why); }
    static String digest(byte[] data) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
    }
    static byte[] read(ZipFile z, String name, int max) throws IOException {
        ZipEntry e = z.getEntry(name);
        require(e != null && e.getSize() > 0 && e.getSize() <= max, "APK 缺少有效的 " + name);
        try (var in = z.getInputStream(e)) {
            byte[] bytes = in.readNBytes((int)e.getSize()+1);
            require(bytes.length == e.getSize(), "APK 文件损坏 " + name);
            return bytes;
        }
    }
    static byte[] resource(String name) throws IOException {
        try (InputStream in = ApkEngine.class.getResourceAsStream("/payload/"+name)) {
            require(in != null, "修改器缺少内置文件 " + name);
            return in.readAllBytes();
        }
    }
    static String dexName(int n) { return n == 1 ? "classes.dex" : "classes"+n+".dex"; }
    static Profile metadata(ZipFile z) throws Exception {
        Set<String> names = new HashSet<>();
        for (var it = z.entries(); it.hasMoreElements();) require(names.add(it.nextElement().getName()), "APK 中有重复条目");
        byte[] manifest = read(z, "AndroidManifest.xml", 4*MIB);
        String pkg = ApkUtils.getPackageNameFromBinaryAndroidManifest(ByteBuffer.wrap(manifest));
        // Package identity is metadata. Compatibility comes from the scripts and DEX below.
        require(pkg != null && pkg.matches("[A-Za-z][A-Za-z0-9_]*(?:[.][A-Za-z][A-Za-z0-9_]*)+"), "无效的 Android 应用 ID");
        String channel = switch (pkg) {
            case "com.sanguosha.sgsolly.m4399" -> "4399";
            case "com.gameabc.sgspad" -> "官服";
            case "com.sanguosha.sgsolaxiaomi.mi" -> "小米";
            case "com.sanguosha.sgsolauc.uc" -> "九游";
            case "com.yoka.sgsol.vivo" -> "vivo";
            case "com.gameabc.sgspad.huawei" -> "华为";
            case "com.yoka.sgsol.honor" -> "荣耀";
            case "com.sgspad.nearme.gamecenter" -> "OPPO";
            case "com.tencent.tmgp.sgspad.yyb" -> "应用宝";
            default -> "其他渠道";
        };
        require(!names.contains(LOADER) && !names.contains(SCRIPT), "这份 APK 已装入工具箱，请选择原包重新制作。");
        require(!names.contains("assets/scripts/xiaochao-loader.js"), "这是已有小抄加载器的修改包，请选择完整渠道原包。");
        var xml = new AndroidBinXmlParser(ByteBuffer.wrap(manifest));
        String version = "";
        while (xml.next() != AndroidBinXmlParser.EVENT_END_DOCUMENT) {
            if (xml.getEventType() != AndroidBinXmlParser.EVENT_START_ELEMENT || !"manifest".equals(xml.getName())) continue;
            for (int i=0; i<xml.getAttributeCount(); i++) {
                require(!"split".equals(xml.getAttributeName(i)), "不支持拆分 APK，请选择完整安装包。");
                if (xml.getAttributeNameResourceId(i) == 0x0101021c && xml.getAttributeValueType(i) == AndroidBinXmlParser.VALUE_TYPE_STRING)
                    version = xml.getAttributeStringValue(i);
            }
            break;
        }
        int code = ApkUtils.getVersionCodeFromBinaryAndroidManifest(ByteBuffer.wrap(manifest));
        if (version.isEmpty()) version = Integer.toString(code);
        int count = 0; while (names.contains(dexName(count+1))) count++;
        return new Profile(pkg, version, code, channel, count);
    }
    enum Identity { KNOWN_PACKAGE, KNOWN_SIGNER, UNKNOWN }
    static Identity identity(String pkg, String sha) throws IOException {
        String expected = stockCertificate(pkg);
        if (expected != null) {
            require(expected.equals(sha), "渠道签名与已核对的发行证书不符，请使用渠道原包。");
            return Identity.KNOWN_PACKAGE;
        }
        return Set.of(STOCK,stockCertificate("com.sanguosha.sgsolaxiaomi.mi"),stockCertificate("com.sanguosha.sgsolauc.uc")).contains(sha)
            ? Identity.KNOWN_SIGNER : Identity.UNKNOWN;
    }
    static void scripts(ZipFile z, Identity id) throws IOException {
        if (id != Identity.KNOWN_PACKAGE)
            require(z.getEntry("assets/scripts/runtimeInit.js")!=null && z.getEntry("assets/scripts/index.js")!=null,
                "不支持这个版本的游戏启动结构。");
        String config = new String(read(z, CONFIG, MIB), StandardCharsets.UTF_8);
        require(config.contains("h5.sgs.platform.JSBridge") && !config.contains("__sgsol4399ToolboxLoaded"), "游戏脚本入口不兼容或已经修改。");
    }
    static String[] startupDex(ZipFile z, Profile p) throws IOException {
        require(p.count > 0 && p.count < 100 && z.stream().filter(e -> e.getName().matches("classes(?:[0-9]+)?[.]dex")).count() == p.count,
            "不支持这个版本的 DEX 结构。");
        String found = null, appDex=null;
        var required = new HashSet<>(List.of("Lh5/sgs/platform/MainActivity;", "Lcom/gs/sdk/GSSDK;", "Llayaair/game/browser/ConchJNI;"));
        for (int i=1; i<=p.count; i++) {
            String name = dexName(i);
            var dex = new DexBackedDexFile(null, read(z, name, 100*MIB));
            for (var cls : dex.getClasses()) {
                String type = cls.getType();
                require(!TOOLBOX.equals(type), "这份 APK 已包含安卓工具箱桥接程序。");
                required.remove(type);
                if(type.equals("Lcom/gs/sdk/GSSDKApplication;")){require(appDex==null,"重复的 Application 类");appDex=name;}
                if (!BRIDGE.equals(type)) continue;
                require(found == null, "APK 含重复的游戏入口。");
                found = name;
            }
        }
        require(found != null && appDex!=null && required.isEmpty(), "此版本缺少兼容的游戏入口或安卓桥接接口。");
        return new String[]{found,appDex};
    }
    static String gameDex(ZipFile z,Profile p)throws IOException{return startupDex(z,p)[0];}
    static ReleaseFeed.Release latest()throws Exception {
        say("正在从 GitHub 获取通用脚本并验证发布者签名…");
        ReleaseFeed.Release release=ReleaseFeed.latest(ReleaseFeed.identify(resource("toolbox.user.js")),null);
        say("GitHub 脚本 v"+release.payload.version+"（"+release.via+"）　SHA-256 "+release.payload.sha);return release;
    }
    static X509Certificate certificate(Path apk) throws Exception {
        var result = new ApkVerifier.Builder(apk.toFile()).build().verify();
        require(result.isVerified() && result.getSignerCertificates().size() == 1, "APK 签名验证失败，文件可能不完整或被改动。");
        return result.getSignerCertificates().get(0);
    }
    static void say(String s) { System.out.println(s); System.out.flush(); }
    static void describe(Profile p) { say("识别为 " + p.channel+"　版本 "+p.version+"（"+p.code+"）　"+p.pkg); }
    static String[] check(Path apk, ZipFile z, Profile p, String requested, boolean building) throws Exception {
        require(requested==null || requested.equals(p.pkg),"来源与原包渠道不一致。");
        say("正在验证渠道原包签名…");
        String actual=digest(certificate(apk).getEncoded());
        Identity id=identity(p.pkg,actual);
        if (id==Identity.KNOWN_PACKAGE) describe(p);
        scripts(z,id);
        if (id==Identity.KNOWN_SIGNER) {
            describe(p);
            say("新包名，已匹配发行证书和游戏脚本。");
        }
        // Every build must verify the actual patch targets, including pinned channels.
        if (id!=Identity.UNKNOWN && !building) return null;
        String[] targets=startupDex(z,p);
        if (id==Identity.UNKNOWN) {
            describe(p);
            say("未收录的渠道发行证书，需自行核对来源。证书 SHA-256 " + actual);
            if (building) {
                say("@channel " + p.pkg + " " + actual);
                require(System.in.read()==1,"未确认新渠道证书，已停止制作。命令行请核实后添加 --trust-sha256 指纹。");
            }
        }
        return targets;
    }
    static void build(Path apk, Path dest) throws Exception {
        require(!Files.exists(dest, LinkOption.NOFOLLOW_LINKS) && !apk.equals(dest), "输出已存在，请选择新文件。原包及已有成品不会被覆盖。");
        Path parent = dest.getParent();
        require(parent != null && Files.isDirectory(parent), "输出目录不存在。");
        try (ZipFile z = new ZipFile(apk.toFile())) {
            Profile p=metadata(z);
            String[] targets=check(apk,z,p,null,true);
            require(Files.getFileStore(parent).getUsableSpace() >= 2L*Files.size(apk)+64L*MIB, "输出磁盘空间不足，至少需预留两份 APK 加 64 MB。");
            String target=targets[0];
            var release=latest();
            say("正在向工具箱核验服务确认制作时间…");
            long verifiedAt=AccessServer.buildTime();
            byte[] receipt=ApkInstallReceipt.create(verifiedAt,release);
            Path stage = Files.createTempDirectory(parent,".sgsol-apk-");
            Path before=stage.resolve("game.dex"), after=stage.resolve("game-new.dex"), unsigned=stage.resolve("aligned.apk"), signed=stage.resolve("signed.apk");
            try {
                say("正在接入游戏的工具箱启动回调…");
                Files.write(before, read(z,target,100*MIB));
                PatchGameReady.main(new String[]{before.toString(), after.toString()});
                var changes = new LinkedHashMap<String,byte[]>();
                byte[] loader = resource("loader.js");
                var config = new ByteArrayOutputStream();
                config.write(read(z,CONFIG,MIB)); config.write('\n'); config.write(loader);
                changes.put(CONFIG,config.toByteArray()); changes.put(LOADER,loader);
                changes.put(SCRIPT,release.payload.js); changes.put(RECEIPT,receipt); changes.put(PANEL,resource("ui.html"));
                changes.put(target,Files.readAllBytes(after));
                Files.write(before,targets[1].equals(target)?changes.get(target):read(z,targets[1],100*MIB));
                PatchGameReady.main(new String[]{before.toString(),after.toString(),"application"});
                changes.put(targets[1],Files.readAllBytes(after)); changes.put(dexName(p.count+1),resource("bridge.dex"));
                say("正在复制游戏资源并写入通用脚本…");
                Archive.write(apk,unsigned,changes);
                say("@identity");
                byte[] pfx = System.in.readNBytes(65537);
                require(pfx.length > 0 && pfx.length <= 65536,"未收到本机个人签名。");
                var ks = KeyStore.getInstance("PKCS12");
                try { ks.load(new ByteArrayInputStream(pfx),new char[0]); } finally { Arrays.fill(pfx,(byte)0); }
                String alias = ks.aliases().nextElement();
                var cert = (X509Certificate)ks.getCertificate(alias);
                var signer = new ApkSigner.SignerConfig.Builder("TOOLBOX",(PrivateKey)ks.getKey(alias,new char[0]),List.of(cert)).build();
                say("正在用个人证书签名…");
                new ApkSigner.Builder(List.of(signer)).setInputApk(unsigned.toFile()).setOutputApk(signed.toFile())
                    .setV1SigningEnabled(true).setV2SigningEnabled(true).setV3SigningEnabled(true).setV4SigningEnabled(false)
                    .setLibraryPageAlignmentBytes(16384).build().sign();
                say("正在复核 APK 签名、文件对齐和内置脚本…");
                require(cert.equals(certificate(signed)),"成品签名证书不一致。");
                Archive.verifyAlignment(signed);
                try (var result = new ZipFile(signed.toFile())) {
                    for (var change : changes.entrySet())
                        require(Arrays.equals(change.getValue(), read(result,change.getKey(),100*MIB)), "成品内容校验失败 "+change.getKey());
                    require(Arrays.equals(read(z,"AndroidManifest.xml",4*MIB),read(result,"AndroidManifest.xml",4*MIB)), "包清单发生变化。");
                }
                Files.move(signed,dest);
                var deadline=java.time.Instant.ofEpochMilli(verifiedAt+ApkInstallReceipt.WINDOW_MS).atZone(java.time.ZoneId.systemDefault());
                say("首次联网核验截止 "+java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss XXX").format(deadline)+"（含）。超时须先联网验证最新签名脚本。前台每 5 分钟自动检查更新。");
                say("证书 SHA-256　"+digest(cert.getEncoded())); say("脚本 SHA-256　"+digest(changes.get(SCRIPT)));
                say("已生成　"+dest);
            } finally {
                for (Path f : List.of(before,after,unsigned,signed,stage)) Files.deleteIfExists(f);
            }
        }
    }
    public static void main(String[] args) {
        try {
            if(args.length==2 && args[0].equals("script")){
                Path out=Path.of(args[1]).toAbsolutePath(); require(!Files.exists(out),"输出文件已存在。");
                byte[] bytes=latest().payload.js;
                Path tmp=Files.createTempFile(out.getParent(),".sgsol-js-",".tmp");
                try{Files.write(tmp,bytes);Files.move(tmp,out);}finally{Files.deleteIfExists(tmp);}return;
            }
            var in = Path.of(args[1]).toRealPath();
            if (args[0].equals("inspect") && args.length == 2) {
                try (var z = new ZipFile(in.toFile())) { check(in,z,metadata(z),null,false); }
            } else if(args[0].equals("stock") && args.length==3){
                try (var z = new ZipFile(in.toFile())) { check(in,z,metadata(z),args[2],false); }
            } else if (args[0].equals("build") && args.length == 3) build(in,Path.of(args[2]).toAbsolutePath().normalize());
            else throw new IOException("参数有误");
        } catch (ZipException e) {
            System.err.println("无法读取完整的 APK 压缩包，请检查所选文件是否正确或下载完整。"); System.exit(1);
        } catch (Exception e) {
            String error=e.getMessage();
            System.err.println("制作未完成　" + (error == null ? e.getClass().getSimpleName() : error));
            System.exit(1);
        }
    }
}
