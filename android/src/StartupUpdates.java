package tools.sgsol.channel4399;

import android.app.*;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.*;
import android.util.AtomicFile;
import android.util.Log;
import java.io.*;
import java.lang.ref.WeakReference;

/** Foreground verification and the first-update prompt on the game's login screen. */
public final class StartupUpdates implements Application.ActivityLifecycleCallbacks {
    private static final String TAG = "SgsToolboxUpdate";
    private static final Handler UI = new Handler(Looper.getMainLooper());
    private static StartupUpdates instance;
    private static final class Active {
        final String path, sha, version;
        Active(File file, ReleaseFeed.Payload p) { path=file.getAbsolutePath(); sha=p.sha; version=p.version; }
    }
    private static volatile Active active;
    private static volatile boolean disabledForSession;
    private static volatile String status = "等待检查脚本";
    private final Application app;
    private final ForegroundUpdateChecks checks;
    private WeakReference<Activity> visible = new WeakReference<>(null);
    private WeakReference<Activity> game = new WeakReference<>(null);
    private AlertDialog dialog;
    private int started;
    private boolean loginReady;
    private boolean updateRequired;
    // Immutable APK data, read only by the one update worker at a time.
    private boolean readReceipt;
    private ApkInstallReceipt receipt;
    private final Runnable background = () -> { if (started == 0) leave(); };

    private StartupUpdates(Application app) {
        this.app = app;
        checks = new ForegroundUpdateChecks(new ForegroundUpdateChecks.Clock() {
            public long now() { return SystemClock.uptimeMillis(); }
            public void after(Runnable r,long ms) { UI.postDelayed(r,ms); }
            public void cancel(Runnable r) { UI.removeCallbacks(r); }
        }, this::start);
    }
    public static synchronized void attach(Application app) {
        String pkg=app.getPackageName();
        if (instance!=null || !("com.gameabc.sgspad".equals(pkg)||"com.sanguosha.sgsolly.m4399".equals(pkg))) return;
        instance=new StartupUpdates(app);
        app.registerActivityLifecycleCallbacks(instance);
    }
    static String path() { Active a=active; return a==null ? "" : a.path; }
    static String digest() { Active a=active; return a==null ? "" : a.sha; }
    static String status() { return status; }
    static boolean disabled() { return disabledForSession; }
    static boolean pending() { return active==null && !disabledForSession; }
    static void onLoginReady() {
        UI.post(() -> {
            if (instance==null || !pending() || instance.game.get()==null) return;
            instance.loginReady=true;
            instance.showGate();
        });
    }
    static void ensure(Activity a) {
        if (a==null) return;
        UI.post(() -> {
            if (instance!=null || a.isFinishing() || a.isDestroyed()) return;
            // Compatibility for an entry that is attached only after the game activity resumed.
            attach(a.getApplication());
            if (instance!=null) {
                instance.onActivityCreated(a,null);
                instance.onActivityStarted(a);
                instance.onActivityResumed(a);
            }
        });
    }
    private static void request(String reason) { UI.post(() -> { if (instance!=null) instance.checks.request(reason); }); }
    static void retryNow() { request("立即重试"); }
    static void manualChanged() { request("手动更新"); }

    private void start(String reason) {
        if (active==null) updatePendingStatus("正在核对安装时间和脚本签名…");
        Log.i(TAG,"检查开始（"+reason+"）");
        new Thread(() -> checkRelease(reason),"Toolbox-GitHub-update").start();
    }
    private byte[] asset(String name,int limit) throws IOException {
        try (InputStream in=app.getAssets().open(name)) { return ReleaseFeed.read(in,limit); }
    }
    private void readReceipt() {
        if (readReceipt) return;
        try {
            receipt=ApkInstallReceipt.read(asset(ApkInstallReceipt.ASSET,ApkInstallReceipt.MAX),
                asset("scripts/sgsol-toolbox-4399.js",ReleaseFeed.MAX));
            readReceipt=true;
        } catch (Exception invalid) { Log.w(TAG,"无法验证 APK 制作记录，首次启动需要联网",invalid); }
    }
    private boolean recentInstall() {
        if (receipt==null) return false;
        try {
            long installed=app.getPackageManager().getPackageInfo(app.getPackageName(),0).lastUpdateTime;
            return receipt.coversInstall(installed,System.currentTimeMillis());
        } catch (Exception unavailable) { return false; }
    }
    private static ReleaseFeed.Release readSaved(AtomicFile file, ReleaseFeed.Payload floor) throws Exception {
        try (FileInputStream in=file.openRead()) {
            ReleaseFeed.Release saved=ReleaseFeed.verify(ReleaseFeed.read(in,ReleaseFeed.MAX));
            ReleaseFeed.floor(saved.payload.version,saved.payload.sha,floor);
            return saved;
        }
    }
    private static ReleaseFeed.Release withManual(ReleaseFeed.Release base, ReleaseFeed.Release manual) {
        return manual!=null && ReleaseFeed.cmp(manual.payload.version,base.payload.version)>0 ? manual : base;
    }
    private static boolean matches(AtomicFile file, String hash) {
        try (FileInputStream in=file.openRead()) { return hash.equals(ReleaseFeed.digest(ReleaseFeed.read(in,ReleaseFeed.MAX))); }
        catch (Exception missing) { return false; }
    }
    private static Active prepare(File dir, ReleaseFeed.Release release) throws Exception {
        ReleaseFeed.Payload p=release.payload;
        Active previous=active;
        if (previous!=null && p.sha.equals(previous.sha)) return previous;
        // The file name binds bytes and digest in one bridge read, even during a hot update.
        AtomicFile file=new AtomicFile(new File(dir,"sgsol-active-"+p.sha+".user.js"));
        if (!matches(file,p.sha)) {
            ScriptUpdates.write(file,p.js,0);
            if (!matches(file,p.sha)) throw new IOException("脚本写入校验失败");
        }
        File[] old=dir.listFiles();
        if (old!=null) for (File f:old) {
            if (f.getName().matches("sgsol-active-[a-f0-9]{64}\\.user\\.js") && !f.equals(file.getBaseFile())
                    && (previous==null || !f.getAbsolutePath().equals(previous.path))) f.delete();
        }
        return new Active(file.getBaseFile(),p);
    }
    private void present(Active choice,String message) {
        if (disabledForSession) return;
        boolean changed=active==null || !choice.sha.equals(active.sha);
        active=choice; status=message; closeDialog();
        if (changed) {
            Log.i(TAG,"脚本就绪　"+message);
            if (started>0) ToolboxBridge.updateReady();
        }
    }
    private boolean managedNetwork() {
        // A VPN can remain invisible to both ProxySelector and the app's network interfaces.
        ConnectivityManager manager=(ConnectivityManager)app.getSystemService(Application.CONNECTIVITY_SERVICE);
        if(manager==null)return true;
        try {
            if(Build.VERSION.SDK_INT>=23 && manager.getDefaultProxy()!=null)return true;
            for(Network network:manager.getAllNetworks()){
                NetworkCapabilities caps=manager.getNetworkCapabilities(network);
                if(caps!=null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN))return true;
            }
        } catch(SecurityException denied) {
            // Do not request additional permissions. ReleaseFeed still checks proxy and tunnel settings.
        } catch(RuntimeException unavailable) { return true; }
        return false;
    }
    private void checkRelease(String reason) {
        Active usable=active;
        String message;
        try {
            readReceipt();
            ReleaseFeed.Payload floor=receipt==null ? null : receipt.release.payload;
            File dir=app.getNoBackupFilesDir();
            AtomicFile envelope=new AtomicFile(new File(dir,"sgsol-github.update"));
            ReleaseFeed.Release saved=null;
            try { saved=readSaved(envelope,floor); } catch (Exception absentOrInvalid) { /* Re-fetch invalid cache. */ }
            ReleaseFeed.Release base=saved!=null ? saved : recentInstall() ? receipt.release : null;
            ReleaseFeed.Release manual=ScriptUpdates.manual(app);
            if (base!=null) {
                ReleaseFeed.Release local=withManual(base,manual);
                try {
                    usable=prepare(dir,local);
                    final Active early=usable;
                    String origin=local!=base ? "已签名手动更新" : saved!=null ? "已验证缓存" : "24 小时内安装，已验证内置脚本";
                    UI.post(() -> present(early,origin+" v"+early.version+"，正在检查 GitHub"));
                } catch (IOException unavailable) { Log.w(TAG,"本地脚本尚未就绪，正在尝试联网",unavailable); }
            }
            if (usable==null) UI.post(() -> requireUpdate("正在从 GitHub 验证脚本…"));
            // A fresh, signed embedded release may satisfy the manifest fast path. An expired/unverified
            // first install without a previous online release must fetch and verify the complete envelope.
            ReleaseFeed.Release online=ReleaseFeed.latest(floor,base,managedNetwork());
            if (saved!=online) {
                ScriptUpdates.write(envelope,online.envelope,0);
                if (!readSaved(envelope,floor).payload.sha.equals(online.payload.sha)) throw new IOException("更新写入校验失败");
            }
            ReleaseFeed.Release chosen=withManual(online,manual);
            usable=prepare(dir,chosen);
            message="GitHub 已确认 v"+online.payload.version+"（"+online.via+"）";
            if (chosen!=online) message+="，使用已签名的手动更新 v"+chosen.payload.version;
        } catch (Exception error) {
            message=usable!=null ? "GitHub 检查失败，继续使用已验证的 v"+usable.version
                : "首次更新尚未完成。"+(error.getMessage()==null?"请检查网络":error.getMessage());
        }
        final Active result=usable;
        final String description=message;
        UI.post(() -> {
            if (result!=null) present(result,description);
            else requireUpdate(description);
            Log.i(TAG,"检查结束（"+reason+"）　"+description);
            checks.complete(result!=null);
        });
    }
    private void closeDialog() { if (dialog!=null) { dialog.dismiss(); dialog=null; } }
    private void requireUpdate(String message) {
        if (!pending()) return;
        updateRequired=true;
        updatePendingStatus(message);
    }
    private void updatePendingStatus(String message) {
        if (!pending()) return;
        status=message;
        showGate();
    }
    private void disableForSession() {
        if (!pending()) return;
        disabledForSession=true;
        status="本次会话已禁用脚本";
        checks.leave();
        closeDialog();
        Log.i(TAG,status);
    }
    private void showGate() {
        Activity a=visible.get();
        if (!loginReady || !updateRequired || !pending() || a!=game.get() || !ToolboxBridge.isGameActivity(a)) return;
        String message=status+"\n更新完成后会自动继续，也可在本次会话禁用工具箱脚本后继续登录。";
        if (dialog!=null && dialog.isShowing()) {
            dialog.setMessage(message);
            return;
        }
        dialog=new AlertDialog.Builder(a).setTitle("工具箱首次更新").setCancelable(false)
            .setMessage(message)
            .setPositiveButton("立即重试",null)
            .setNegativeButton("本次会话禁用脚本",null)
            .show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> retryNow());
        dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setOnClickListener(view -> disableForSession());
    }
    private void leave() { checks.leave(); }
    public void onActivityStarted(Activity a) {
        started++; UI.removeCallbacks(background);
        if (!disabledForSession) checks.enter();
    }
    public void onActivityResumed(Activity a) {
        visible=new WeakReference<>(a);
        if (active!=null) ToolboxBridge.updateReady(); else showGate();
    }
    public void onActivityPaused(Activity a) { if (visible.get()==a) { visible.clear(); closeDialog(); } }
    public void onActivityStopped(Activity a) { started=Math.max(0,started-1); if (started==0) UI.postDelayed(background,600); }
    public void onActivityCreated(Activity a,Bundle b) {
        if (ToolboxBridge.isGameActivity(a)) {
            game=new WeakReference<>(a);
            loginReady=false;
        }
    }
    public void onActivityDestroyed(Activity a) {
        if (game.get()==a) { game.clear(); loginReady=false; }
    }
    public void onActivitySaveInstanceState(Activity a,Bundle b) {}
}
