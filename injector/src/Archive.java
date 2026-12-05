import com.android.apksig.apk.ApkUtils;
import com.android.apksig.internal.zip.*;
import com.android.apksig.util.*;
import java.io.*;
import java.nio.*;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.util.*;
import java.util.regex.Pattern;

/** Copy original compressed game data directly. Only replacements are deflated. */
final class Archive {
    static final Pattern OLD_SIGNATURE = Pattern.compile("META-INF/(?:MANIFEST\\.MF|[^/]+\\.(?:RSA|DSA|EC|SF)|SIG-[^/]+)", Pattern.CASE_INSENSITIVE);
    static int alignment(CentralDirectoryRecord r) {
        if (r.getCompressionMethod() != 0 || r.getName().endsWith("/")) return 1;
        return r.getName().endsWith(".so") ? 16384 : 4;
    }
    static void write(Path source, Path out, Map<String,byte[]> replacements) throws Exception {
        try (FileChannel in = FileChannel.open(source);
             OutputStream os = new BufferedOutputStream(Files.newOutputStream(out, StandardOpenOption.CREATE_NEW), 1024*1024)) {
            DataSource src = DataSources.asDataSource(in);
            DataSink sink = DataSinks.asDataSink(os);
            var sections = ApkUtils.findZipSections(src);
            var rows = new ArrayList<>(ZipUtils.parseZipCentralDirectory(src, sections));
            rows.sort(CentralDirectoryRecord.BY_LOCAL_FILE_HEADER_OFFSET_COMPARATOR);
            List<CentralDirectoryRecord> saved = new ArrayList<>();
            long offset = 0, end = sections.getZipCentralDirectoryOffset();
            for (int i = 0; i < rows.size(); i++) {
                var r = rows.get(i);
                String name = r.getName();
                if (replacements.containsKey(name) || OLD_SIGNATURE.matcher(name).matches()
                    || ApkUtils.SOURCE_STAMP_CERTIFICATE_HASH_ZIP_ENTRY_NAME.equals(name)) continue;
                var local = LocalFileRecord.getRecord(src, r, i+1 < rows.size() ? rows.get(i+1).getLocalFileHeaderOffset() : end);
                saved.add(r.createWithModifiedLocalFileHeaderOffset(offset));
                int align = alignment(r);
                long dataAt = offset + local.getDataStartOffsetInRecord();
                if (dataAt % align == 0) offset += local.outputRecord(src, sink);
                else {
                    var extra = local.getExtra();
                    // A valid Android alignment extra field includes the two-byte alignment value.
                    int pad = 6 + (int)Math.floorMod(-dataAt - 6, (long)align);
                    if (extra.remaining() + pad > 65535) throw new IOException("ZIP 对齐字段过长");
                    var buf = ByteBuffer.allocate(extra.remaining() + pad).order(ByteOrder.LITTLE_ENDIAN);
                    buf.put(extra).putShort((short)0xd935).putShort((short)(pad-4)).putShort((short)align);
                    buf.rewind();
                    offset += local.outputRecordWithModifiedExtra(src, buf, sink);
                }
            }
            for (var entry : replacements.entrySet()) {
                var compressed = ZipUtils.deflate(ByteBuffer.wrap(entry.getValue()));
                saved.add(CentralDirectoryRecord.createWithDeflateCompressedData(entry.getKey(), 0, 33,
                    compressed.inputCrc32, compressed.output.length, compressed.inputSizeBytes, offset));
                offset += LocalFileRecord.outputRecordWithDeflateCompressedData(entry.getKey(), 0, 33,
                    compressed.output, compressed.inputCrc32, compressed.inputSizeBytes, sink);
            }
            long bytes = saved.stream().mapToLong(CentralDirectoryRecord::getSize).sum();
            if (saved.size() >= 65535 || offset + bytes >= 0xffffffffL) throw new IOException("不支持 ZIP64 APK");
            var directory = ByteBuffer.allocate(Math.toIntExact(bytes)).order(ByteOrder.LITTLE_ENDIAN);
            for (var r : saved) r.copyTo(directory);
            os.write(directory.array());
            var endRecord = ByteBuffer.allocate(22).order(ByteOrder.LITTLE_ENDIAN);
            endRecord.putInt(0x06054b50).putInt(0).putShort((short)saved.size()).putShort((short)saved.size())
                .putInt((int)bytes).putInt((int)offset).putShort((short)0);
            os.write(endRecord.array());
        }
    }
    static void verifyAlignment(Path apk) throws Exception {
        try (var in = FileChannel.open(apk)) {
            var src = DataSources.asDataSource(in);
            var sections = ApkUtils.findZipSections(src);
            for (var r : ZipUtils.parseZipCentralDirectory(src, sections)) {
                int align = alignment(r);
                if (align == 1) continue;
                var local = LocalFileRecord.getRecord(src, r, sections.getZipCentralDirectoryOffset());
                if ((r.getLocalFileHeaderOffset() + local.getDataStartOffsetInRecord()) % align != 0)
                    throw new IOException("成品 ZIP 对齐失败 " + r.getName());
            }
        }
    }
}
