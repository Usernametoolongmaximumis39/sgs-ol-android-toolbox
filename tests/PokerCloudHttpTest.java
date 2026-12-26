package tools.sgsol.channel4399;

import java.io.*;
import java.net.URL;
import java.security.cert.Certificate;
import java.util.Arrays;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.HttpsURLConnection;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Offline. Compile alongside android/src/PokerCloudHttp.java and run this main method. */
public final class PokerCloudHttpTest {
    static final String ROOT = "https://sgsol.qdbyh.cn/inference/v1/";
    static final String FILE = "https://olgamevideofile.sanguosha.com/ab04/sgs_replay_1234_1700000000.sip";
    static final String TOKEN = String.join("", java.util.Collections.nCopies(64, "a"));
    static final String VERSION = "0.3.120";

    static class Mock extends HttpsURLConnection {
        final ByteArrayOutputStream sent = new ByteArrayOutputStream();
        final CountDownLatch waiting = new CountDownLatch(1), closed = new CountDownLatch(1);
        int code = 200, length = -1;
        byte[] data = "{}".getBytes(UTF_8);
        boolean block;
        Mock(String url) throws IOException { super(new URL(url)); }
        public void connect() {}
        public void disconnect() { closed.countDown(); }
        public boolean usingProxy() { return false; }
        public String getCipherSuite() { return ""; }
        public Certificate[] getLocalCertificates() { return null; }
        public Certificate[] getServerCertificates() { return null; }
        public String getHeaderField(String name) { return "Retry-After".equals(name) ? "30" : null; }
        public int getContentLength() { return length; }
        public OutputStream getOutputStream() { return sent; }
        public InputStream getInputStream() { return new ByteArrayInputStream(data); }
        public InputStream getErrorStream() { return getInputStream(); }
        public int getResponseCode() throws IOException {
            waiting.countDown();
            if (block) try { closed.await(5, TimeUnit.SECONDS); }
            catch (InterruptedException e) { throw new IOException(e); }
            return code;
        }
    }

    final AtomicBoolean granted = new AtomicBoolean(true);
    final BlockingQueue<String> replies = new LinkedBlockingQueue<>();
    Mock next;
    final PokerCloudHttp http = new PokerCloudHttp(
        (id, code, size, retry) -> replies.add(id + "/" + code + "/" + size + "/" + retry),
        granted::get, url -> {
            check(next.getURL().toString().equals(url.toString()), "destination");
            return next;
        });

    static void check(boolean ok, String name) { if (!ok) throw new AssertionError(name); }
    void transact(int id, String body, int status) throws Exception {
        check(id > 0 && http.start(id, body) && !http.start(id, body), "start once");
        String expect = id + "/" + status + "/" + (status == 0 ? "0/" : next.data.length + "/30");
        check(expect.equals(replies.poll(5, TimeUnit.SECONDS)), "reply " + expect);
        check(!next.getInstanceFollowRedirects() && !next.getUseCaches(), "no redirects or cache");
        check(Arrays.equals(http.response(id), status == 0 ? null : next.data), "response bytes");
        http.cancel(id);
        check(http.response(id) == null, "release");
    }

    void test() throws Exception {
        granted.set(false);
        check(http.prepare(ROOT + "status", TOKEN, VERSION, "", 0) == 0, "access");
        granted.set(true);
        for (String route : new String[]{"login", "poll", "upload", "../begin", "decide?a=1", "other"})
            check(http.prepare(ROOT + route, TOKEN, VERSION, "", 0) == 0, "invalid " + route);
        for (String url : new String[]{FILE + "?x", FILE.replace("https:", "http:"),
                FILE.replace("com/", "com.invalid/"), FILE.replace("com/", "com:443/")})
            check(http.prepare(url, "", "", "", 0) == 0, "invalid SIP");
        check(http.prepare(FILE, TOKEN, "", "", 0) == 0, "SIP credentials");
        check(http.prepare(ROOT + "upload", TOKEN, VERSION, "bad\r\n", 3) == 0, "header injection");
        check(http.prepare(ROOT + "upload", TOKEN, VERSION, "abc", 12582913) == 0, "upload too large");

        next = new Mock(ROOT + "login");
        transact(http.prepare(ROOT + "login", "", VERSION, "", 0), "[]", 200);
        check(next.getRequestProperty("Authorization") == null, "login");
        next = new Mock(ROOT + "decide");
        next.code = 429;
        next.data = "{\"error\":\"busy\"}".getBytes(UTF_8);
        transact(http.prepare(ROOT + "decide", TOKEN, VERSION, "", 0), "[\"出牌\"]", 429);
        check(("Bearer " + TOKEN).equals(next.getRequestProperty("Authorization"))
            && VERSION.equals(next.getRequestProperty("X-Plugin-Version"))
            && "application/json".equals(next.getRequestProperty("Content-Type"))
            && "POST".equals(next.getRequestMethod()) && "[\"出牌\"]".equals(next.sent.toString("UTF-8")), "cloud POST");

        next = new Mock(FILE);
        byte[] sip = next.data = new byte[]{-1, 1, 0, 3};
        transact(http.prepare(FILE, "", "", "", 0), "", 200);
        check(next.getRequestProperties().isEmpty() && "GET".equals(next.getRequestMethod()), "anonymous SIP GET");
        next = new Mock(ROOT + "upload");
        int id = http.prepare(ROOT + "upload", TOKEN, VERSION, "ticket_1", 4);
        check(!http.start(id, "") && http.append(id, sip) && !http.append(id, sip), "exact file size");
        transact(id, "", 200);
        check("application/octet-stream".equals(next.getRequestProperty("Content-Type"))
            && "ticket_1".equals(next.getRequestProperty("X-Ticket"))
            && Arrays.equals(sip, next.sent.toByteArray()), "SIP upload");

        next = new Mock(FILE);
        next.code = 307;
        transact(http.prepare(FILE, "", "", "", 0), "", 0);
        next = new Mock(FILE);
        next.length = 12582913;
        transact(http.prepare(FILE, "", "", "", 0), "", 0);
        next = new Mock(FILE);
        next.block = true;
        id = http.prepare(FILE, "", "", "", 0);
        check(http.start(id, "") && next.waiting.await(5, TimeUnit.SECONDS), "active GET");
        http.cancel(id);
        check(next.closed.await(1, TimeUnit.SECONDS) && http.response(id) == null, "active cancellation");
    }

    public static void main(String[] args) {
        try { new PokerCloudHttpTest().test(); }
        catch (Throwable error) { error.printStackTrace(); System.exit(1); }
        System.out.println("Poker cloud transport checks passed");
        System.exit(0); // Leave the process immediately instead of waiting for worker idle timeouts.
    }
}
