package tools.sgsol.channel4399;

import android.content.Context;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.Signature;
import java.security.KeyFactory;
import java.security.spec.X509EncodedKeySpec;

final class ScriptUpdates {
    private static final int MAX_SIZE = 2 * 1024 * 1024;

    private ScriptUpdates() {}

    private static AtomicFile installed(Context app) {
        return new AtomicFile(new File(app.getNoBackupFilesDir(), "sgsol-manual.update"));
    }

    static String installedPath(Context app) {
        AtomicFile file = installed(app);
        try (FileInputStream stream = file.openRead()) {
            return file.getBaseFile().getAbsolutePath();
        } catch (IOException missing) {
            return "";
        }
    }

    static void reset(Context app) {
        installed(app).delete();
    }

    static String readLoader(Context app) throws IOException {
        return readAsset(app, "scripts/sgsol-toolbox-loader.js");
    }

    static String readAsset(Context app, String path) throws IOException {
        try (InputStream input = app.getAssets().open(path)) {
            return new String(read(input), StandardCharsets.UTF_8);
        }
    }

    static String cacheEmbedded(Context app) throws IOException {
        AtomicFile file = new AtomicFile(new File(app.getCacheDir(), "sgsol-toolbox-4399-built-in.js"));
        byte[] contents;
        try (InputStream input = app.getAssets().open("scripts/sgsol-toolbox-4399.js")) {
            contents = read(input);
        }
        write(file, contents, 0);
        return file.getBaseFile().getAbsolutePath();
    }

    static void install(Context app, String pickedPath) throws Exception {
        File selected = new File(pickedPath).getCanonicalFile();
        File directory = new File(app.getCacheDir(), "selected_files").getCanonicalFile();
        if (!directory.equals(selected.getParentFile()) || !selected.isFile()) throw new IOException("Invalid picker file");
        byte[] contents;
        try (FileInputStream input = new FileInputStream(selected)) { contents = read(input); }
        ReleaseFeed.verify(contents);
        write(installed(app), contents, 0);
    }

    static ReleaseFeed.Release manual(Context app) {
        try (FileInputStream input=installed(app).openRead()) {
            return ReleaseFeed.verify(ReleaseFeed.read(input,ReleaseFeed.MAX));
        } catch(Exception missing) { return null; }
    }
    static void write(AtomicFile file, byte[] contents, int offset) throws IOException {
        FileOutputStream output = file.startWrite();
        try {
            output.write(contents, offset, contents.length - offset);
            file.finishWrite(output);
        } catch (IOException failure) {
            file.failWrite(output);
            throw failure;
        }
    }

    private static byte[] read(InputStream input) throws IOException {
        try (ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            for (int size; (size = input.read(buffer)) != -1;) {
                if (output.size() + size > MAX_SIZE) throw new IOException("Update file is too large");
                output.write(buffer, 0, size);
            }
            return output.toByteArray();
        }
    }
}
