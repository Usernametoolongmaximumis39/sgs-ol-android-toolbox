package tools.sgsol.channel4399;

/** All transitions run on the UI thread. No preference or JS callback controls the timer. */
final class ForegroundUpdateChecks {
    static final long INTERVAL = 5L * 60 * 1000;
    interface Clock {
        long now();
        void after(Runnable task, long delay);
        void cancel(Runnable task);
    }
    interface Check { void start(String reason); }
    private final Clock clock;
    private final Check check;
    private final Runnable periodic = () -> request("定时");
    private final Runnable retry = () -> request("首次重试");
    private boolean visible, busy;
    private String queued;
    private long started, backoff = 5000;

    ForegroundUpdateChecks(Clock clock, Check check) { this.clock = clock; this.check = check; }
    void enter() {
        if (visible) return;
        visible = true; backoff = 5000;
        request("进入前台");
    }
    void leave() {
        visible = false; queued = null;
        cancelTimers();
    }
    private void cancelTimers() { clock.cancel(periodic); clock.cancel(retry); }
    void request(String reason) {
        if (!visible) return;
        if (busy) { queued = reason; return; }
        cancelTimers(); busy = true; started = clock.now();
        check.start(reason);
    }
    void complete(boolean usable) {
        busy = false;
        if (!visible) return;
        if (queued != null) { String reason = queued; queued = null; request(reason); return; }
        if (usable) {
            backoff = 5000;
            clock.after(periodic, Math.max(0L, INTERVAL - (clock.now() - started)));
        } else {
            clock.after(retry, backoff); backoff = Math.min(60000L, backoff * 2);
        }
    }
}
