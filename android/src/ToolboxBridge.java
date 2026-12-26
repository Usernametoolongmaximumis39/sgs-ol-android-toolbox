package tools.sgsol.channel4399;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.Switch;
import android.widget.TextView;
import java.lang.ref.WeakReference;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.security.SecureRandom;
import org.json.JSONObject;

public final class ToolboxBridge {
    private static final String CHANNEL_4399 = "com.sanguosha.sgsolly.m4399";
    public static boolean supports4399Ball() { return app != null && !"com.gameabc.sgspad".equals(app.getPackageName()); }
    private static final String PREF = "hide4399Ball";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final ToolboxSyncHttp BATTLE_HTTP = new ToolboxSyncHttp(ToolboxBridge::deliverBattleResult);
    private static final PokerCloudHttp POKER_HTTP = new PokerCloudHttp(ToolboxBridge::deliverPokerReply,
        StartupUpdates::granted, url -> (javax.net.ssl.HttpsURLConnection) url.openConnection());
    private static final SecureRandom BATTLE_RANDOM = new SecureRandom();
    private static final Runnable APPLY = ToolboxBridge::applyBall;
    private static WeakReference<Object> changedController = new WeakReference<>(null);
    private static volatile boolean hidden;
    private static volatile String ballStatus = "";
    private static volatile Context app;
    private static volatile boolean panelReady;
    private static volatile boolean jsReady;
    private static WeakReference<ToolboxUi> attachedUi = new WeakReference<>(null);
    private static volatile String startupStatus = "等待大厅脚本";
    private static SQLiteDatabase ledger;

    private ToolboxBridge() {}

    public static synchronized boolean available() {
        if (app != null) return true;
        try {
            Activity activity = currentActivity();
            if (!isGameActivity(activity)) return false;
            app = activity.getApplicationContext();
            return true;
        } catch (ReflectiveOperationException | RuntimeException error) {
            Log.w("SgsToolbox4399", "Toolbox context unavailable", error);
            return false;
        }
    }

    static Activity currentActivity() throws ReflectiveOperationException {
        Class<?> sdk = Class.forName("com.gs.sdk.GSSDK");
        return (Activity) sdk.getMethod("getContext").invoke(sdk.getMethod("getInstance").invoke(null));
    }

    // Called after the game's own JS-ready callback has finished its normal work.
    public static void onGameJsReady() {
        jsReady=true;
        MAIN.post(() -> launch(8));
    }
    static void updateReady() { if(jsReady) MAIN.post(()->launch(0)); }
    static void hideLauncher(Activity activity) {
        if (!isGameActivity(activity)) return;
        View launcher=activity.getWindow().getDecorView().findViewWithTag("sgsol-4399-launcher");
        if (launcher!=null) launcher.setVisibility(View.GONE);
    }
    public static String verifiedScriptPath(String code) {
        String path=StartupUpdates.pathFor(code);
        boolean hide=!path.isEmpty() && supports4399Ball() && preferences().getBoolean(PREF,false);
        if (hidden!=hide) { hidden=hide; refreshBall(); }
        return path;
    }
    public static String githubUpdateStatus(){return StartupUpdates.status();}
    public static boolean startupUpdatePending(){return StartupUpdates.pending();}
    public static void onLoginScreenReady(){StartupUpdates.onLoginReady();}

    private static void launch(int retries) {
        if (StartupUpdates.disabled()) return;
        try {
            Activity activity = currentActivity();
            if (!isGameActivity(activity)) {
                if (retries > 0) MAIN.postDelayed(() -> launch(retries - 1), 400);
                return;
            }
            if (!available()) return;
            StartupUpdates.ensure(activity);
            attachLauncher(activity);
            String loader = ScriptUpdates.readLoader(app);
            sendJs("window.__sgsol4399NativeReady=true;\n" + loader);
        } catch (Exception | LinkageError error) {
            reportStartup("原生加载器启动失败（" + error.getClass().getSimpleName() + "）");
            Log.w("SgsToolbox4399", "Native bootstrap failed", error);
        }
    }

    static boolean isGameActivity(Activity activity) {
        return activity != null
            && "h5.sgs.platform.MainActivity".equals(activity.getClass().getName())
            && !activity.isFinishing() && !activity.isDestroyed();
    }

    private static void attachLauncher(Activity activity) {
        if (!(activity.getWindow().getDecorView() instanceof FrameLayout)) return;
        FrameLayout root = (FrameLayout) activity.getWindow().getDecorView();
        if (root.findViewWithTag("sgsol-4399-launcher") != null) return;
        float scale = activity.getResources().getDisplayMetrics().density;
        TextView button = new TextView(activity);
        button.setTag("sgsol-4399-launcher");
        button.setText("工具箱");
        button.setTextSize(13);
        button.setTextColor(0xfff0d7a3);
        button.setGravity(Gravity.CENTER);
        button.setPadding(Math.round(10 * scale), 0, Math.round(10 * scale), 0);
        button.setFocusable(true);
        GradientDrawable background = new GradientDrawable();
        background.setColor(0xe633251b);
        background.setStroke(Math.max(1, Math.round(scale)), 0xffa17a49);
        background.setCornerRadius(8 * scale);
        button.setBackground(background);
        FrameLayout.LayoutParams position = new FrameLayout.LayoutParams(-2, Math.round(40 * scale), Gravity.LEFT | Gravity.CENTER_VERTICAL);
        position.leftMargin = Math.round(8 * scale);
        root.addView(button, position);
        button.setElevation(12 * scale);
        button.setOnClickListener(view -> openPanel(activity));
    }

    private static void openPanel(Activity activity) {
        try {
            if (!panelReady) launch(0);
            sendJs("window.__sgsol4399OpenRequested=true;if(typeof window.__sgsol4399OpenPanel==='function')window.__sgsol4399OpenPanel();");
        } catch (ReflectiveOperationException | RuntimeException | LinkageError error) {
            Log.w("SgsToolbox4399", "Cannot open toolbox panel", error);
        }
        MAIN.postDelayed(() -> {
            if (panelReady || StartupUpdates.disabled() || !isGameActivity(activity)) return;
            AlertDialog.Builder dialog = new AlertDialog.Builder(activity).setTitle("三国杀OL工具箱")
                .setMessage(StartupUpdates.status()+"\n"+startupStatus)
                .setNeutralButton("重新核验",(d,w)->StartupUpdates.retryNow());
            if (StartupUpdates.granted() && supports4399Ball()) {
                Switch control = new Switch(activity);
                control.setText("隐藏渠道悬浮球");
                control.setPadding(32, 12, 32, 12);
                control.setChecked(isHidden());
                control.setOnCheckedChangeListener((toggle, value) -> setHidden(value));
                dialog.setView(control);
            }
            dialog.setPositiveButton(android.R.string.ok, null).show();
        }, 1400);
    }

    private static void sendJs(String script) throws ReflectiveOperationException {
        Class.forName("layaair.game.browser.ConchJNI").getMethod("RunJS", String.class).invoke(null, script);
    }

    public static boolean supportsToolboxUi() { return true; }

    public static boolean supportsToolboxCloud() { return true; }

    public static boolean supportsBattleContribution() { return true; }

    public static boolean supportsPokerCloud() { return true; }

    public static int preparePokerCloud(String url, String token, String version, String ticket, int bytes) {
        int id = POKER_HTTP.prepare(url, token, version, ticket, bytes);
        // A game scene or the whole JS context can disappear without an abort.
        if (id > 0) MAIN.postDelayed(() -> POKER_HTTP.cancel(id), 45000);
        return id;
    }

    public static boolean appendPokerUpload(int id, String chunk) {
        if (!StartupUpdates.granted() || chunk == null || chunk.length() > PokerCloudHttp.CHUNK / 3 * 4) return false;
        try { return POKER_HTTP.append(id, Base64.decode(chunk, Base64.NO_WRAP)); }
        catch (IllegalArgumentException invalid) { return false; }
    }

    public static boolean startPokerCloud(int id, String body) { return POKER_HTTP.start(id, body); }

    public static String readPokerCloud(int id, int offset) {
        byte[] data = POKER_HTTP.response(id);
        if (data == null || offset < 0 || offset >= data.length) return "";
        return Base64.encodeToString(data, offset, Math.min(PokerCloudHttp.CHUNK, data.length - offset), Base64.NO_WRAP);
    }

    public static void cancelPokerCloud(int id) { POKER_HTTP.cancel(id); }

    private static void deliverPokerReply(int id, int status, int size, String retryAfter) {
        MAIN.post(() -> {
            if (!StartupUpdates.granted()) { POKER_HTTP.cancel(id); return; }
            try {
                sendJs("window.__sgsolPokerCloudReply&&window.__sgsolPokerCloudReply(" + id + "," + status + ","
                    + size + "," + JSONObject.quote(retryAfter) + ");");
            } catch (Exception | LinkageError unavailable) { POKER_HTTP.cancel(id); }
        });
    }

    public static String newBattleDeviceProof() {
        byte[] proof = new byte[32];
        BATTLE_RANDOM.nextBytes(proof);
        StringBuilder hex = new StringBuilder(64);
        for (byte value : proof) hex.append(Character.forDigit((value & 0xff) >>> 4, 16))
            .append(Character.forDigit(value & 0xf, 16));
        return hex.toString();
    }

    public static boolean startBattleContribution(int id, String path, String body, String token) {
        return StartupUpdates.granted() && MAIN.post(() -> {
            if (StartupUpdates.granted()) BATTLE_HTTP.startBattle(id,path,body,token);
        });
    }

    public static void cancelBattleContribution(int id) {
        MAIN.post(() -> BATTLE_HTTP.cancel(id));
    }

    private static void deliverBattleResult(int id, int status, String ignored) {
        try {
            sendJs("window.__sgsol4399BattleResponse&&window.__sgsol4399BattleResponse(" + id + "," + status + ");");
        } catch (Exception | LinkageError error) {
            Log.w("SgsToolbox4399", "Battle contribution response unavailable", error);
        }
    }

    public static void openBattleLookup() {
        MAIN.post(() -> {
            try {
                Activity activity = currentActivity();
                if (isGameActivity(activity)) activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://battle.3gs.xyz/")));
            } catch (Exception | LinkageError error) {
                Log.w("SgsToolbox4399", "Battle lookup unavailable", error);
            }
        });
    }

    public static boolean showToolboxUi() {
        if (!StartupUpdates.granted()) return false;
        MAIN.post(() -> {
            if (!StartupUpdates.granted()) return;
            Activity activity = null;
            ToolboxUi ui = null;
            try {
                activity = currentActivity();
                if (!isGameActivity(activity) || !(activity.getWindow().getDecorView() instanceof FrameLayout)) return;
                FrameLayout root = (FrameLayout) activity.getWindow().getDecorView();
                if (root.findViewWithTag(ToolboxUi.TAG) != null) return;
                ui = new ToolboxUi(activity);
                attachedUi = new WeakReference<>(ui);
                panelReady = false;
                root.addView(ui, new FrameLayout.LayoutParams(-1, -1));
                ui.setElevation(16 * activity.getResources().getDisplayMetrics().density);
                ui.load(activity);
            } catch (Exception | LinkageError error) {
                if (ui != null) ui.destroyUi();
                uiFailed(activity, "工具箱界面加载失败（" + error.getClass().getSimpleName() + "）");
                Log.w("SgsToolbox4399", "Cannot create toolbox UI", error);
            }
        });
        return true;
    }

    static void receiveUiMessage(ToolboxUi sender, String message) {
        if (!StartupUpdates.granted() || attachedUi.get() != sender) return;
        try {
            sendJs("window.__sgsol4399UiRequest&&window.__sgsol4399UiRequest(" + JSONObject.quote(message) + ");");
        } catch (Exception | LinkageError error) {
            Log.w("SgsToolbox4399", "Toolbox UI message failed", error);
        }
    }

    public static void deliverToolboxUi(String message) {
        if (message == null) return;
        MAIN.post(() -> {
            ToolboxUi ui = attachedUi.get();
            if (ui == null || ui.getParent() == null) return;
            ui.deliver(message);
            if (!panelReady && message.startsWith("{\"type\":\"state\",")) {
                setPanelReady(true);
                if (ui.getParent() instanceof FrameLayout) {
                    View fallback = ((FrameLayout) ui.getParent()).findViewWithTag("sgsol-4399-launcher");
                    if (fallback != null) fallback.setVisibility(View.GONE);
                }
            }
        });
    }

    public static void closeToolboxUi() {
        MAIN.post(() -> {
            ToolboxUi ui = attachedUi.get();
            Activity activity = ui != null && ui.getContext() instanceof Activity ? (Activity) ui.getContext() : null;
            if (ui != null) ui.destroyUi();
            uiFailed(activity, "等待大厅脚本");
        });
    }

    static void rendererGone(ToolboxUi sender, Activity activity) {
        boolean current = attachedUi.get() == sender;
        if (current) receiveUiMessage(sender, "{\"type\":\"disconnected\"}");
        sender.destroyUi();
        if (current) uiFailed(activity, "工具箱界面已退出，请点入口重试");
    }

    static void uiFailed(Activity activity, String status) {
        attachedUi.clear();
        setPanelReady(false);
        reportStartup(status);
        if (activity != null) {
            View fallback = activity.getWindow().getDecorView().findViewWithTag("sgsol-4399-launcher");
            if (fallback != null) fallback.setVisibility(View.VISIBLE);
        }
    }

    public static void reportStartup(String message) {
        if (message != null) startupStatus = message;
    }

    public static void setPanelReady(boolean ready) {
        panelReady = ready;
        if (ready) startupStatus = "工具箱面板已挂载";
    }

    public static boolean selectScriptUpdate() {
        if (!StartupUpdates.granted() || !available()) return false;
        try {
            Activity activity = currentActivity();
            if (activity == null || !"h5.sgs.platform.MainActivity".equals(activity.getClass().getName())) return false;
            java.lang.reflect.Method picker = activity.getClass().getMethod("selectFiles");
            return MAIN.post(() -> {
                try {
                    if (StartupUpdates.granted() && currentActivity() == activity && !activity.isFinishing())
                        picker.invoke(activity);
                } catch (ReflectiveOperationException | RuntimeException error) {
                    Log.w("SgsToolbox4399", "Cannot open script picker", error);
                    android.widget.Toast.makeText(activity, "无法打开文件选择器", android.widget.Toast.LENGTH_SHORT).show();
                }
            });
        } catch (ReflectiveOperationException | RuntimeException error) {
            Log.w("SgsToolbox4399", "Cannot open script picker", error);
            return false;
        }
    }

    public static synchronized boolean importScriptUpdate(String path) {
        if (!StartupUpdates.granted() || !available() || path == null || path.isEmpty()) return false;
        try {
            ScriptUpdates.install(app, path);
            StartupUpdates.manualChanged();
            return true;
        } catch (Exception error) {
            Log.w("SgsToolbox4399", "Script update rejected", error);
            return false;
        }
    }

    public static synchronized boolean resetScriptUpdate() {
        if (!StartupUpdates.granted() || !available()) return false;
        ScriptUpdates.reset(app);
        boolean removed = ScriptUpdates.installedPath(app).isEmpty();
        if (removed) StartupUpdates.manualChanged();
        return removed;
    }

    private static SharedPreferences preferences() {
        return app.getSharedPreferences("sgsol-toolbox-4399", Context.MODE_PRIVATE);
    }

    public static boolean isHidden() { return hidden; }
    public static String ballStatus() { return ballStatus; }

    public static boolean setHidden(boolean value) {
        if (!StartupUpdates.granted() || !available() || !supports4399Ball()) return false;
        preferences().edit().putBoolean(PREF, value).apply();
        hidden = value;
        refreshBall();
        return true;
    }

    private static void refreshBall() {
        MAIN.removeCallbacks(APPLY);
        MAIN.post(APPLY);
    }

    private static void applyBall() {
        if (!CHANNEL_4399.equals(app.getPackageName())) {
            try {
                ChannelBall.apply(hidden);
                ballStatus = "";
            } catch (RuntimeException error) {
                ballStatus = "暂时无法切换渠道悬浮球";
            }
            if (hidden) MAIN.postDelayed(APPLY, 1000);
            return;
        }
        if (!hidden && changedController.get() == null) {
            ballStatus = "";
            return;
        }
        try {
            Class<?> providerClass = Class.forName("cn.m4399.operate.provider.g");
            Object provider = providerClass.getMethod("n").invoke(null);
            Object controller = provider == null ? null : providerClass.getMethod("t").invoke(provider);
            if (controller == null) {
                ballStatus = "等待 4399 悬浮球初始化";
            } else {
                updateController(controller);
                ballStatus = "";
            }
        } catch (ReflectiveOperationException | RuntimeException error) {
            if (ballStatus.isEmpty() || ballStatus.startsWith("等待")) {
                Log.w("SgsToolbox4399", "4399 floating ball update failed", error);
            }
            ballStatus = "暂时无法切换 4399 悬浮球";
        }
        if (hidden || changedController.get() != null) MAIN.postDelayed(APPLY, 1000);
    }

    private static void updateController(Object controller) throws ReflectiveOperationException {
        Class<?> type = controller.getClass();
        Class<?> source = Class.forName("cn.m4399.operate.extension.fab.FabController$ShowSource");
        Object centerSetting = source.getField("CENTER_SET_HIDE").get(null);
        Field centerHidden = type.getDeclaredField("j");
        centerHidden.setAccessible(true);
        if (hidden && !centerHidden.getBoolean(controller)) {
            Method hide = type.getMethod("a", source);
            hide.invoke(controller, centerSetting);
            changedController = new WeakReference<>(controller);
        } else if (!hidden && controller == changedController.get()) {
            type.getMethod("b", source).invoke(controller, centerSetting);
            changedController.clear();
            Field ballView = type.getDeclaredField("a");
            ballView.setAccessible(true);
            if (ballView.get(controller) == null) {
                Activity activity = (Activity) type.getMethod("i").invoke(controller);
                if (activity != null && !activity.isFinishing() && !activity.isDestroyed()) {
                    Class<?> center = Class.forName("cn.m4399.operate.OperateCenter");
                    center.getMethod("showBall", Activity.class).invoke(center.getMethod("getInstance").invoke(null), activity);
                }
            }
        } else if (!hidden) {
            changedController.clear();
        }
    }

    private static SQLiteDatabase ledger() {
        if (ledger == null) {
            ledger = app.openOrCreateDatabase("sgsol-toolbox-ledger.db", Context.MODE_PRIVATE, null);
            ledger.execSQL("CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, account TEXT NOT NULL, row_json TEXT NOT NULL)");
            ledger.execSQL("CREATE INDEX IF NOT EXISTS records_account ON records(account)");
        }
        return ledger;
    }

    public static boolean supportsLedgerPages() { return true; }

    // Keyset paging avoids both OFFSET scans and a single unbounded synchronous JS call.
    // rowid advances on REPLACE; the controller merges concurrent writes by record id.
    public static synchronized String ledgerPage(String account, String after) {
        if (!StartupUpdates.granted() || !available() || account == null || account.isEmpty()) return null;
        try (Cursor rows = ledger().query("records", new String[]{"rowid", "row_json"}, "account=? AND rowid>?",
                new String[]{account, after}, null, null, "rowid", "129")) {
            StringBuilder json = new StringBuilder("[");
            long last = 0;
            boolean more = false;
            int count = 0;
            while (rows.moveToNext()) {
                if (count == 128 || json.length() >= 65536) { more = true; break; }
                last = rows.getLong(0);
                json.append(rows.getString(1)).append(',');
                count++;
            }
            // The final element is the continuation token, not a ledger record.
            return json.append('"').append(more ? Long.toString(last) : "").append("\"]").toString();
        } catch (RuntimeException error) {
            Log.w("SgsToolbox4399", "Ledger page read failed", error);
            return null;
        }
    }

    public static synchronized String ledgerList(String account) {
        if (!StartupUpdates.granted() || !available() || account == null || account.isEmpty()) return null;
        try (Cursor rows = ledger().query("records", new String[]{"row_json"}, "account=?",
                new String[]{account}, null, null, "rowid")) {
            StringBuilder json = new StringBuilder("[");
            while (rows.moveToNext()) {
                if (json.length() > 1) json.append(',');
                json.append(rows.getString(0));
            }
            return json.append(']').toString();
        } catch (RuntimeException error) {
            Log.w("SgsToolbox4399", "Ledger read failed", error);
            return null;
        }
    }

    public static synchronized boolean ledgerPut(String payload) {
        if (!StartupUpdates.granted() || !available()) return false;
        try {
            JSONObject row = new JSONObject(payload);
            String id = row.getString("id");
            String account = row.getString("account");
            if (id.isEmpty() || account.isEmpty()) return false;
            ContentValues values = new ContentValues();
            values.put("id", id);
            values.put("account", account);
            values.put("row_json", payload);
            return ledger().insertWithOnConflict("records", null, values, SQLiteDatabase.CONFLICT_REPLACE) != -1;
        } catch (Exception error) {
            Log.w("SgsToolbox4399", "Ledger write failed", error);
            return false;
        }
    }
}
