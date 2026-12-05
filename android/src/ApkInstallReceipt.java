package tools.sgsol.channel4399;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/** The personal APK signature protects the build time; the independent publisher signature protects the JS. */
public final class ApkInstallReceipt {
    public static final String ASSET = "scripts/sgsol-toolbox-build.receipt";
    public static final int MAX = 2048;
    public static final long WINDOW_MS = 24L * 60 * 60 * 1000;
    private static final String FORMAT = "SGSOL-APK-RELEASE-1";
    public final long verifiedAt;
    public final ReleaseFeed.Release release;

    private ApkInstallReceipt(long verifiedAt, ReleaseFeed.Release release) {
        this.verifiedAt = verifiedAt;
        this.release = release;
    }

    public static byte[] create(long verifiedAt, ReleaseFeed.Release release) {
        if (verifiedAt <= 0 || release.via.isEmpty()) throw new IllegalArgumentException("尚未联网确认发布版本");
        int headLength = release.envelope.length - release.payload.js.length;
        String header = new String(release.envelope, 0, headLength, StandardCharsets.US_ASCII);
        return (FORMAT + "\n" + verifiedAt + "\n" + release.payload.version + "\n" + release.payload.sha + "\n" + header)
            .getBytes(StandardCharsets.US_ASCII);
    }

    public static ApkInstallReceipt read(byte[] receipt, byte[] js) throws Exception {
        if (receipt.length > MAX || js.length > ReleaseFeed.MAX - 1024) throw new IOException("APK 制作记录太大");
        String[] line = new String(receipt, StandardCharsets.US_ASCII).split("\n", -1);
        if (line.length != 6 || !FORMAT.equals(line[0]) || !line[5].isEmpty() || !line[1].matches("[1-9][0-9]{0,17}"))
            throw new IOException("APK 制作记录无效");
        byte[] header = (line[4] + "\n").getBytes(StandardCharsets.US_ASCII);
        byte[] envelope = Arrays.copyOf(header, header.length + js.length);
        System.arraycopy(js, 0, envelope, header.length, js.length);
        ReleaseFeed.Release signed = ReleaseFeed.verify(envelope);
        if (!line[2].equals(signed.payload.version) || !line[3].equals(signed.payload.sha))
            throw new IOException("APK 制作记录与内置脚本不符");
        return new ApkInstallReceipt(Long.parseLong(line[1]), signed);
    }

    public boolean coversInstall(long installedAt, long now) {
        return installedAt >= verifiedAt && installedAt <= now && installedAt - verifiedAt <= WINDOW_MS;
    }
}
