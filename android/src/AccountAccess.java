package tools.sgsol.channel4399;

/** A device-only check never grants a player session. All times here are elapsedRealtime. */
final class AccountAccess {
    interface Request { void start(String code,long generation); }
    private final Request request;
    private String current="";
    private long generation, expires, next;
    private boolean busy;
    private long retry=5000;
    private String message="等待登录后联网核验";

    AccountAccess(Request request) { this.request=request; }

    synchronized void reset() {
        current="";
        generation++;
        expires=next=0;
        retry=5000;
        message="等待登录后联网核验";
        // Keep one in-flight request at most, even across rapid switches.
    }

    synchronized boolean poll(String code,long now) {
        if (!current.equals(code)) {
            reset();
            if (!AccessServer.validCode(code)) return false;
            current=code;
            message="正在联网核验当前账号";
        }
        if (current.isEmpty()) return false;
        if (!busy && now>=next) {
            busy=true;
            request.start(current,generation);
        }
        return granted(now);
    }

    synchronized boolean granted(long now) { return !current.isEmpty() && now<expires; }
    synchronized String status() { return message; }
    synchronized void retryNow() { next=0; }

    // Return a one-shot notice only when entering a new failure state.
    synchronized String complete(long ticket,Boolean allowed,long now) {
        busy=false;
        if (ticket!=generation) return null;
        String previous=message;
        if (Boolean.TRUE.equals(allowed)) {
            expires=now+ForegroundUpdateChecks.INTERVAL;
            next=expires-15000;
            retry=5000;
            message="账号核验通过";
        } else {
            expires=0;
            next=now+(allowed==null ? retry : ForegroundUpdateChecks.INTERVAL);
            retry=Math.min(60000,retry*2);
            message=allowed==null ? "联网核验失败，工具箱已暂停，将自动重试" : "当前账号或设备受黑名单限制，工具箱已停用";
        }
        return expires==0 && !previous.equals(message) ? message : null;
    }
}
