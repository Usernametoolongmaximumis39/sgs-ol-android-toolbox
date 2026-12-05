package tools.sgsol.channel4399;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import android.os.Handler;
import android.os.Looper;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

final class ToolboxSyncHttp {
    private static final int LIMIT = 24 * 1024 * 1024;
    private static final int BATTLE_LIMIT = 64 * 1024;
    private static final Set<String> BATTLE_METHODS = new HashSet<>(Arrays.asList("share", "unshare", "contribute"));
    private static final Set<String> PRIVATE_PATHS = new HashSet<>(Arrays.asList(
        "/v1/proof", "/v1/confirm", "/v1/bind", "/v1/recover", "/v1/unbind",
        "/v1/private/request", "/v1/private/join", "/v1/private/release", "/v1/private/view",
        "/v1/private/bind-credential", "/v1/private/scan", "/v1/preferences/sync",
        "/ledger/sync", "/appearances/sync", "/v1/backup/read"
    ));
    private static final Set<String> BROWSER_PATHS = new HashSet<>(Arrays.asList(
        "/v1/sync/changes", "/v2/vault/register", "/v2/vault/join", "/v2/vault/exchange",
        "/v2/vault/backup", "/v2/vault/changes", "/v2/vault/redeem-invitation", "/v2/vault/scan"
    ));

    interface Response {
        void deliver(int id, int status, String body);
    }

    private final Response response;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<Integer, Job> jobs = new HashMap<>();
    private final ThreadPoolExecutor workers = new ThreadPoolExecutor(2, 2, 30, TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(16));

    ToolboxSyncHttp(Response response) { this.response = response; workers.allowCoreThreadTimeOut(true); }

    static boolean allowedBrowserRequest(String method, URI uri) {
        String path = uri.getRawPath();
        if (uri.getRawUserInfo() != null || uri.getRawFragment() != null) return false;
        if ("GET".equals(method)) {
            return "https".equals(uri.getScheme()) && (
                "ol-video.sanguosha.com".equals(uri.getHost()) && "/api/video/getRecord".equals(path) ||
                "olgamevideofile.sanguosha.com".equals(uri.getHost()));
        }
        return ("OPTIONS".equals(method) || "POST".equals(method)) && uri.getRawQuery() == null
            && ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))
            && (PRIVATE_PATHS.contains(path) || BROWSER_PATHS.contains(path));
    }

    void start(int id, String address, String body, String token) {
        if (jobs.containsKey(id)) return;
        if (address == null || address.length() > 512 || body == null || body.length() > LIMIT
            || token == null || !token.isEmpty() && !token.matches("[a-zA-Z0-9_-]{43}")) {
            response.deliver(id, 0, "私有同步请求无效");
            return;
        }
        try {
            URI uri = new URI(address);
            if (!"http".equals(uri.getScheme()) || uri.getHost() == null || uri.getRawUserInfo() != null
                || uri.getRawQuery() != null || uri.getRawFragment() != null || !PRIVATE_PATHS.contains(uri.getRawPath()))
                throw new IOException("Invalid sync address");
            submit(new Job(id, uri, body, token, false));
        } catch (IOException | java.net.URISyntaxException | RejectedExecutionException failure) {
            jobs.remove(id);
            response.deliver(id, 0, "私有同步请求无法发出");
        }
    }

    void startBattle(int id, String path, String body, String token) {
        if (jobs.containsKey(id)) return;
        if (!BATTLE_METHODS.contains(path) || body == null || body.length() > BATTLE_LIMIT
            || token == null || !token.isEmpty() && !token.matches("[a-f0-9]{64}")) {
            response.deliver(id, 0, "");
            return;
        }
        try {
            submit(new Job(id, URI.create("https://battle.3gs.xyz/api/" + path), body, token, true));
        } catch (RejectedExecutionException failure) {
            jobs.remove(id);
            response.deliver(id, 0, "");
        }
    }

    private void submit(Job job) {
        jobs.put(job.id, job);
        workers.execute(job);
    }

    void cancel(int id) {
        Job job = jobs.remove(id);
        if (job == null) return;
        workers.remove(job);
        job.stop();
    }

    void close() {
        for (Job job : jobs.values()) job.stop();
        jobs.clear();
        workers.shutdownNow();
    }

    private final class Job implements Runnable {
        private final int id;
        private final URI address;
        private final String body, token;
        private final boolean battle;
        private volatile HttpURLConnection connection;
        private volatile boolean stopped;

        Job(int id, URI address, String body, String token, boolean battle) {
            this.id = id; this.address = address; this.body = body; this.token = token; this.battle = battle;
        }

        @Override public void run() {
            int status = 0;
            String reply = "无法连接私有同步服务器";
            try {
                HttpURLConnection client = (HttpURLConnection) address.toURL().openConnection();
                connection = client;
                if (stopped) return;
                client.setInstanceFollowRedirects(false);
                client.setUseCaches(false);
                client.setConnectTimeout(battle ? 6000 : 10000);
                client.setReadTimeout(battle ? 6000 : 28000);
                client.setRequestMethod("POST");
                client.setDoOutput(true);
                client.setRequestProperty("Origin", ToolboxUi.ORIGIN);
                client.setRequestProperty("Content-Type", "application/json");
                if (!token.isEmpty()) client.setRequestProperty("Authorization", "Bearer " + token);
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                if (bytes.length > (battle ? BATTLE_LIMIT : LIMIT)) throw new IOException("Request too large");
                client.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream output = client.getOutputStream()) { output.write(bytes); }
                int code = client.getResponseCode();
                if (battle) reply = "";
                else try (InputStream input = code < 400 ? client.getInputStream() : client.getErrorStream()) {
                    reply = input == null ? "{}" : read(input);
                }
                status = code;
            } catch (IOException | RuntimeException failure) {
                // The shared client reports a connection error without exposing a request or token.
            } finally {
                if (connection != null) connection.disconnect();
            }
            if (stopped) return;
            final int result = status;
            final String text = reply;
            main.post(() -> {
                if (jobs.get(id) != this) return;
                jobs.remove(id);
                response.deliver(id, result, text);
            });
        }

        void stop() {
            stopped = true;
            HttpURLConnection client = connection;
            if (client != null) client.disconnect();
        }
    }

    private static String read(InputStream input) throws IOException {
        try (ByteArrayOutputStream reply = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            for (int size; (size = input.read(buffer)) != -1;) {
                if (reply.size() + size > LIMIT) throw new IOException("Sync response too large");
                reply.write(buffer, 0, size);
            }
            return new String(reply.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
