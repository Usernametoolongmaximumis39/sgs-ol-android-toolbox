// Run with JDK 21: javac -encoding UTF-8 -cp "<injector>/lib/*" -d <classes> tests/ChannelStructureTest.java
// java -cp "<injector>/lib/*;<classes>" ChannelStructureTest <Xiaomi stock APK>
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.zip.*;

class ChannelStructureTest {
    static void sample(ZipFile original, Path output, boolean rename, boolean damage) throws Exception {
        try (var out = new ZipOutputStream(Files.newOutputStream(output))) {
            for (var entry : Collections.list(original.entries())) {
                String name = entry.getName();
                if (!name.matches("AndroidManifest[.]xml|classes[0-9]*[.]dex|assets/scripts/(runtimeInit|config|index)[.]js")) continue;
                if (damage && name.equals("assets/scripts/runtimeInit.js")) continue;
                byte[] data;
                try (var input = original.getInputStream(entry)) { data = input.readAllBytes(); }
                if (rename && name.equals("AndroidManifest.xml")) {
                    for (var charset : List.of(StandardCharsets.UTF_16LE, StandardCharsets.UTF_8)) {
                        byte[] from = "com.sanguosha.sgsolaxiaomi.mi".getBytes(charset);
                        byte[] to = "org.example.randomvendor.game".getBytes(charset);
                        if (from.length != to.length) throw new AssertionError();
                        for (int i = 0; i <= data.length - from.length; i++)
                            if (Arrays.equals(data, i, i + from.length, from, 0, from.length))
                                System.arraycopy(to, 0, data, i, to.length);
                    }
                }
                out.putNextEntry(new ZipEntry(name));
                out.write(data);
                out.closeEntry();
            }
        }
    }
    public static void main(String[] args) throws Exception {
        Path temp = Files.createTempFile("channel-structure", ".zip");
        try (var original = new ZipFile(args[0])) {
            sample(original, temp, true, false);
            try (var z = new ZipFile(temp.toFile())) {
                var profile = ApkEngine.metadata(z);
                var mi = "com.sanguosha.sgsolaxiaomi.mi";
                var pin = ApkEngine.stockCertificate(mi);
                if (ApkEngine.identity(mi,pin)!=ApkEngine.Identity.KNOWN_PACKAGE ||
                    ApkEngine.identity(profile.pkg(),pin)!=ApkEngine.Identity.KNOWN_SIGNER ||
                    ApkEngine.identity(profile.pkg(),"other")!=ApkEngine.Identity.UNKNOWN) throw new AssertionError();
                try {
                    ApkEngine.identity(mi,ApkEngine.STOCK);
                    throw new AssertionError("Wrong signer accepted");
                } catch (java.io.IOException expected) {}
                ApkEngine.scripts(z,ApkEngine.Identity.UNKNOWN);
                if (!profile.pkg().equals("org.example.randomvendor.game")) throw new AssertionError();
                ApkEngine.startupDex(z, profile);
            }
            for (boolean rename : new boolean[]{true,false}) {
                sample(original, temp, rename, true);
                try (var z = new ZipFile(temp.toFile())) {
                    if (!rename) {
                        ApkEngine.scripts(z, ApkEngine.Identity.KNOWN_PACKAGE);
                        ApkEngine.startupDex(z, ApkEngine.metadata(z));
                    }
                    ApkEngine.scripts(z, ApkEngine.Identity.UNKNOWN);
                    throw new AssertionError("Missing runtimeInit accepted");
                } catch (java.io.IOException expected) {
                    if (!expected.getMessage().contains("启动结构")) throw expected;
                }
            }
            System.out.println("channel structure tests passed");
        } finally { Files.deleteIfExists(temp); }
    }
}
