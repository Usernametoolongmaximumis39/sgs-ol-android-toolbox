package tools.sgsol.channel4399;

import android.app.Activity;
import android.view.View;
import android.view.ViewGroup;
import java.util.WeakHashMap;

final class ChannelBall {
    // Only restore views we actually hid. SDK windows can be replaced on resume.
    private static final WeakHashMap<View, Boolean> changed = new WeakHashMap<>();

    static void apply(boolean hide) {
        if (!hide) {
            for (View v : changed.keySet())
                if (v.getVisibility() == View.GONE) v.setVisibility(View.VISIBLE);
            changed.clear();
            return;
        }
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            for (View root : android.view.inspector.WindowInspector.getGlobalWindowViews()) scan(root);
        } else {
            try {
                Activity activity = ToolboxBridge.currentActivity();
                if (activity != null) scan(activity.getWindow().getDecorView());
            } catch (ReflectiveOperationException ignored) {}
        }
    }

    static boolean matches(String name) {
        return name.equals("com.xiaomi.gamecenter.sdk.ui.mifloat.floatwindow.MiFloatView")
            || name.startsWith("cn.uc.gamesdk.floater.view.SdkFloatButton$");
    }

    // Unlisted SDKs must expose a ball-specific class or resource and a small edge view.
    private static final java.util.regex.Pattern BALL = java.util.regex.Pattern.compile(
        "(?:float(?:ing)?|suspend|hover|assist|drag)(?:ball|icon|button|btn|orb|bubble)|(?:game|sdk)floatview");
    static boolean candidate(String name, String id, int w, int h, int left, int screen, float density) {
        if (density <= 0 || screen <= 0 || Math.min(w,h) < 12*density || Math.max(w,h) > 96*density
            || Math.max(w,h) > 2*Math.min(w,h) || left+w <= 0 || left >= screen
            || Math.min(left,screen-left-w) > 32*density) return false;
        String key = (name + ":" + id).toLowerCase(java.util.Locale.ROOT).replace("_","").replace("-","");
        if (key.contains("login") || key.contains("payment") || key.contains("dialog") ||
            key.contains("keyboard") || key.contains("toolbox") || key.contains("menu") ||
            key.contains("floatingactionbutton") || key.contains("close") || key.contains("webview")) return false;
        return BALL.matcher(key).find();
    }

    private static boolean generic(View v) {
        if (v.getWidth() <= 0 || v.getHeight() <= 0) return false;
        android.content.res.Resources res = v.getResources();
        float scale = res.getDisplayMetrics().density;
        if (Math.max(v.getWidth(),v.getHeight()) > 96*scale) return false;
        String id = "";
        if (v.getId() > 0) {
            try { id = res.getResourceEntryName(v.getId()); }
            catch (android.content.res.Resources.NotFoundException ignored) {}
        }
        String type = v.getClass().getName();
        if (type.startsWith("tools.sgsol.")) return false;
        int[] xy = new int[2];
        v.getLocationOnScreen(xy);
        return candidate(type,id,v.getWidth(),v.getHeight(),xy[0],res.getDisplayMetrics().widthPixels,scale);
    }

    private static void scan(View view) {
        if (view.getVisibility() != View.VISIBLE) return;
        if (matches(view.getClass().getName()) || generic(view)) {
            changed.put(view, true);
            view.setVisibility(View.GONE);
        } else if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup)view;
            for (int i = 0; i < group.getChildCount(); i++) scan(group.getChildAt(i));
        }
    }
}
