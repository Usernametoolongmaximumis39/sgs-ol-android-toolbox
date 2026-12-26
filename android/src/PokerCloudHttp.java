package tools.sgsol.channel4399;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/** Dedicated inference and SIP file transport. There is no caller-defined header or redirect path. */
final class PokerCloudHttp {
    static final int CHUNK = 24 * 1024;
    private static final int REPLAY_LIMIT = 12 * 1024 * 1024;
    private static final int JSON_LIMIT = 1024 * 1024;
    private static final String CLOUD = "https://sgsol.qdbyh.cn/inference/v1/";
    private static final Pattern REPLAY = Pattern.compile(
        "https://olgamevideofile\\.sanguosha\\.com/[a-f0-9]{4}/sgs_replay_[1-9][0-9]{0,19}_[0-9]{10}\\.sip");
    interface Reply { void ready(int id, int status, int bytes, String retryAfter); }
    interface Open { HttpsURLConnection open(URL url) throws IOException; }
    interface Access { boolean granted(); }

    private final ThreadPoolExecutor workers = new ThreadPoolExecutor(3, 3, 20, TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(8));
    private final Map<Integer, Job> jobs = new ConcurrentHashMap<>();
    private final Reply reply;
    private final Open open;
    private final Access access;
    private int sequence;

    PokerCloudHttp(Reply reply, Access access, Open open) {
        this.reply = reply;
        this.open = open;
        this.access = access;
        workers.allowCoreThreadTimeOut(true);
    }

    synchronized int prepare(String url, String token, String version, String ticket, int length) {
        if (!access.granted() || url == null || url.length() > 160 || token == null || version == null
            || ticket == null || jobs.size() >= 10 || length < 0 || length > REPLAY_LIMIT) return 0;
        boolean download = REPLAY.matcher(url).matches();
        if (download) {
            if (!token.isEmpty() || !ticket.isEmpty() || !version.isEmpty() || length != 0) return 0;
        } else {
            if (!url.startsWith(CLOUD) || !version.matches("[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}")) return 0;
            String route = url.substring(CLOUD.length());
            if (!Arrays.asList("login","poll","status","wait","begin","append","decide","suspend",
                    "history","link","upload").contains(route)) return 0;
            boolean login = route.equals("login") || route.equals("poll");
            if (login ? !token.isEmpty() : !token.matches("[0-9a-f]{64}")) return 0;
            if (route.equals("upload") ? length == 0 || !ticket.matches("[A-Za-z0-9_-]{1,128}")
                    : length != 0 || !ticket.isEmpty()) return 0;
        }
        // At most one pending transfer in either direction, including unread buffers.
        if (download || length > 0) for (Job job : jobs.values()) {
            if (download ? job.download : !job.ticket.isEmpty()) return 0;
        }
        if (++sequence <= 0) sequence = 1;
        if (jobs.containsKey(sequence)) return 0;
        jobs.put(sequence, new Job(sequence, url, token, version, ticket, length, download));
        return sequence;
    }

    synchronized boolean append(int id, byte[] chunk) {
        Job job = jobs.get(id);
        if (job == null || job.started || job.body == null || chunk.length == 0
            || chunk.length > CHUNK || chunk.length > job.body.length - job.offset) return false;
        System.arraycopy(chunk, 0, job.body, job.offset, chunk.length);
        job.offset += chunk.length;
        return true;
    }

    synchronized boolean start(int id, String body) {
        Job job = jobs.get(id);
        if (!access.granted() || job == null || job.started || body == null || body.length() > JSON_LIMIT) return false;
        if (job.download || !job.ticket.isEmpty()) {
            if (!body.isEmpty() || !job.download && job.offset != job.body.length) return false;
        } else {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            if (bytes.length == 0 || bytes.length > JSON_LIMIT) return false;
            job.body = bytes;
        }
        job.started = true;
        try { workers.execute(job); return true; }
        catch (RejectedExecutionException failure) { jobs.remove(id); return false; }
    }

    byte[] response(int id) {
        Job job = jobs.get(id);
        return job != null && access.granted() ? job.result : null;
    }

    void cancel(int id) {
        Job job = jobs.remove(id);
        if (job == null) return;
        workers.remove(job);
        HttpsURLConnection connection = job.connection;
        if (connection != null) connection.disconnect();
    }

    private final class Job implements Runnable {
        final int id;
        final boolean download;
        final String url, token, version, ticket;
        byte[] body;
        int offset;
        boolean started;
        volatile HttpsURLConnection connection;
        volatile byte[] result;

        Job(int id, String url, String token, String version, String ticket, int length, boolean download) {
            this.id = id;
            this.url = url;
            this.token = token;
            this.version = version;
            this.ticket = ticket;
            this.download = download;
            if (length > 0) body = new byte[length];
        }

        boolean current() { return jobs.get(id) == this && access.granted(); }

        @Override public void run() {
            int status = 0;
            String retryAfter = "";
            try {
                if (!current()) return;
                HttpsURLConnection client = open.open(new URL(url));
                connection = client;
                client.setInstanceFollowRedirects(false);
                client.setUseCaches(false);
                client.setConnectTimeout(5000);
                client.setReadTimeout(download || !ticket.isEmpty() ? 20000 : 6500);
                client.setRequestMethod(download ? "GET" : "POST");
                if (!current()) return;
                if (!download) {
                    client.setDoOutput(true);
                    client.setRequestProperty("Origin", "https://web.sanguosha.com");
                    client.setRequestProperty("Content-Type", ticket.isEmpty() ? "application/json" : "application/octet-stream");
                    client.setRequestProperty("X-Plugin-Version", version);
                    if (!token.isEmpty()) client.setRequestProperty("Authorization", "Bearer " + token);
                    if (!ticket.isEmpty()) client.setRequestProperty("X-Ticket", ticket);
                    client.setFixedLengthStreamingMode(body.length);
                    try (OutputStream output = client.getOutputStream()) {
                        if (!current()) return;
                        output.write(body);
                    }
                    body = null;
                }
                int code = client.getResponseCode();
                if (code < 200 || code >= 600 || code >= 300 && code < 400) throw new IOException();
                int limit = download && code < 300 ? REPLAY_LIMIT : JSON_LIMIT;
                if (client.getContentLength() > limit) throw new IOException();
                String header = client.getHeaderField("Retry-After");
                if (header != null && header.matches("[A-Za-z0-9 ,:-]{1,64}")) retryAfter = header;
                try (InputStream input = code < 400 ? client.getInputStream() : client.getErrorStream();
                     ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[16384];
                    for (int size; input != null && (size = input.read(buffer)) != -1;) {
                        if (!current()) return;
                        if (out.size() + size > limit) throw new IOException();
                        out.write(buffer, 0, size);
                    }
                    result = out.toByteArray();
                }
                status = code;
            } catch (IOException | RuntimeException error) {
                // Do not expose requests, credentials or replay data in exceptions.
            } finally {
                HttpsURLConnection client = connection;
                connection = null;
                if (client != null) client.disconnect();
            }
            if (current()) reply.ready(id, status, result == null ? 0 : result.length, retryAfter);
        }
    }
}
