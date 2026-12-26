package tools.sgsol.channel4399;

import android.app.Activity;
import android.content.Context;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.net.Uri;
import android.os.Build;
import android.view.DisplayCutout;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewTreeObserver;
import android.view.WindowInsets;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebChromeClient;
import android.webkit.ValueCallback;
import android.widget.FrameLayout;
import java.io.IOException;
import java.io.ByteArrayInputStream;
import java.lang.ref.WeakReference;
import java.net.URI;
import java.util.Collections;
import java.util.List;
import org.json.JSONObject;

final class ToolboxUi extends WebView {
    static final String TAG = "sgsol-4399-web-ui";
    static final String ORIGIN = "https://web.sanguosha.com";
    private static final String BRIDGE = "SgsAndroidToolbox";
    private int viewportWidth;
    private int viewportHeight;
    private int left, top, right, bottom;
    private boolean full, docked, dragging, disposed, pageReady;
    private String lastLayout = "";
    private WeakReference<View> gameFocus;
    private final ToolboxSyncHttp sync;
    private final ToolboxUiActions actions;
    private final Runnable pushLayout = this::pushLayout;
    private final ViewTreeObserver.OnGlobalLayoutListener layoutListener = this::pushLayout;
    // A 180-degree flip moves the cutout without changing this view's size.
    private final DisplayManager.DisplayListener displayListener = new DisplayManager.DisplayListener() {
        @Override public void onDisplayAdded(int id) {}
        @Override public void onDisplayRemoved(int id) {}
        @Override public void onDisplayChanged(int id) {
            removeCallbacks(pushLayout);
            postDelayed(pushLayout, 250);
        }
    };

    ToolboxUi(Activity activity) {
        super(activity);
        sync = new ToolboxSyncHttp(this::deliverSyncResponse);
        actions = ToolboxUiActions.attach(activity);
        setTag(TAG);
        setBackgroundColor(Color.TRANSPARENT);
        setVerticalScrollBarEnabled(false);
        setHorizontalScrollBarEnabled(false);
        setOverScrollMode(View.OVER_SCROLL_NEVER);
        setFocusable(false);
        if (Build.VERSION.SDK_INT >= 28) Api28.listenForBack(this);
        WebSettings settings = getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setTextZoom(100);
        // Taking focus for the sheet must not focus the first control or raise the keyboard.
        settings.setNeedInitialFocus(false);
        addJavascriptInterface(new Port(), BRIDGE);
        setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                actions.pickImage(result);
                return true;
            }
            @Override public void onPermissionRequest(PermissionRequest request) { actions.requestCamera(request); }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) { actions.cancelCamera(request); }
        });
        setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                // loadDataWithBaseURL can expose its packaged document as a data URL.
                if (request.isForMainFrame() && "data".equals(request.getUrl().getScheme())) return null;
                try {
                    if (StartupUpdates.granted() && !request.isForMainFrame() && ToolboxSyncHttp.allowedBrowserRequest(request.getMethod(),
                        URI.create(request.getUrl().toString()))) return null;
                } catch (IllegalArgumentException invalidUrl) { /* Block malformed URLs. */ }
                return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", null, new ByteArrayInputStream(new byte[0]));
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                ToolboxBridge.rendererGone(ToolboxUi.this, activity);
                return true;
            }
        });
    }

    void load(Activity activity) throws IOException {
        String html = ScriptUpdates.readAsset(activity, "scripts/sgsol-toolbox-ui.html");
        loadDataWithBaseURL(ORIGIN + "/220/sgsolApp/toolbox-local/", html, "text/html", "UTF-8", null);
    }

    void deliver(String message) {
        evaluateJavascript("window.__sgsolReceiveToolboxState&&window.__sgsolReceiveToolboxState(" + JSONObject.quote(message) + ");", null);
    }

    void deliverSyncResponse(int id, int status, String text) {
        deliverSyncChunk(id, status, text, 0);
    }

    // Wait for WebView to consume each batch instead of queuing up to 24 MiB on the UI thread.
    private void deliverSyncChunk(int id, int status, String text, int offset) {
        if (disposed) return;
        int end = Math.min(offset + 48000, text.length());
        if (end < text.length() && Character.isHighSurrogate(text.charAt(end - 1))) end--;
        final int next = end;
        boolean last = next == text.length();
        String script = "window.__sgsolPrivateSyncResponse&&window.__sgsolPrivateSyncResponse(" +
            id + "," + status + "," + JSONObject.quote(text.substring(offset, next)) + "," + last + ");";
        evaluateJavascript(script, last ? null : result -> {
            if (!disposed && !"false".equals(result)) deliverSyncChunk(id, status, text, next);
        });
    }

    void destroyUi() {
        if (disposed) return;
        setModal(false);
        disposed = true;
        removeCallbacks(pushLayout);
        sync.close();
        actions.release();
        removeJavascriptInterface(BRIDGE);
        if (getParent() instanceof FrameLayout) ((FrameLayout) getParent()).removeView(this);
        destroy();
    }

    @Override public boolean dispatchTouchEvent(MotionEvent event) {
        int action = event.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            if (!full && (viewportWidth <= 0 || viewportHeight <= 0 || getWidth() <= 0 || getHeight() <= 0)) return false;
            float x = event.getX() * viewportWidth / Math.max(1, getWidth());
            float y = event.getY() * viewportHeight / Math.max(1, getHeight());
            dragging = full || (x >= left && x <= right && y >= top && y <= bottom);
            // The game keeps this touch. The page only learns that it happened.
            if (!dragging && docked) callPage("__sgsolOutsideTouch", "");
        }
        if (!dragging) return false;
        super.dispatchTouchEvent(event);
        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) dragging = false;
        return true;
    }

    private void callPage(String function, String arguments) {
        if (!disposed) evaluateJavascript("window." + function + "&&window." + function + "(" + arguments + ");", null);
    }

    // Back closes one level of the toolbox instead of reaching the game.
    private boolean handleBack(KeyEvent event) {
        if (disposed || event.getKeyCode() != KeyEvent.KEYCODE_BACK || !full && !docked) return false;
        if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) callPage("__sgsolBack", "");
        return true;
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        return full && handleBack(event) || super.dispatchKeyEvent(event);
    }

    // Only the sheet takes focus. The handle and dock leave it with the game.
    private void setModal(boolean modal) {
        if (full == modal) return;
        full = modal;
        if (modal) {
            View focused = getRootView().findFocus();
            gameFocus = focused == null || focused == this ? null : new WeakReference<>(focused);
            setFocusable(true);
            setFocusableInTouchMode(true);
            requestFocus();
            return;
        }
        InputMethodManager keyboard = (InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
        if (keyboard != null) keyboard.hideSoftInputFromWindow(getWindowToken(), 0);
        boolean owned = hasFocus();
        setFocusableInTouchMode(false);
        setFocusable(false);
        View previous = gameFocus == null ? null : gameFocus.get();
        gameFocus = null;
        if (owned && previous != null && previous.isAttachedToWindow()) previous.requestFocus();
    }

    @Override protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        getViewTreeObserver().addOnGlobalLayoutListener(layoutListener);
        DisplayManager displays = (DisplayManager) getContext().getSystemService(Context.DISPLAY_SERVICE);
        if (displays != null) displays.registerDisplayListener(displayListener, null);
    }

    @Override protected void onDetachedFromWindow() {
        getViewTreeObserver().removeOnGlobalLayoutListener(layoutListener);
        DisplayManager displays = (DisplayManager) getContext().getSystemService(Context.DISPLAY_SERVICE);
        if (displays != null) displays.unregisterDisplayListener(displayListener);
        super.onDetachedFromWindow();
    }

    @Override public WindowInsets onApplyWindowInsets(WindowInsets insets) {
        WindowInsets result = super.onApplyWindowInsets(insets);
        post(pushLayout);
        return result;
    }

    // Send the page whatever still covers this view: safe insets, then the keyboard.
    private void pushLayout() {
        if (disposed || !pageReady || viewportWidth <= 0 || getWidth() <= 0 || getHeight() <= 0) return;
        int[] covered = coveredEdges();
        float scale = viewportWidth / (float) getWidth();
        StringBuilder values = new StringBuilder();
        for (int edge : covered) {
            if (values.length() > 0) values.append(',');
            values.append(Math.round(edge * scale));
        }
        String layout = values.toString();
        if (layout.equals(lastLayout)) return;
        lastLayout = layout;
        callPage("__sgsolSetInsets", layout);
    }

    // Pixels in the order left, top, right, bottom, keyboard.
    private int[] coveredEdges() {
        int[] edges = new int[5];
        View root = getRootView();
        WindowInsets insets = Build.VERSION.SDK_INT >= 23 ? getRootWindowInsets() : null;
        if (insets != null && Build.VERSION.SDK_INT >= 30) Api30.read(insets, edges);
        else if (insets != null) {
            edges[0] = insets.getSystemWindowInsetLeft();
            edges[1] = insets.getSystemWindowInsetTop();
            edges[2] = insets.getSystemWindowInsetRight();
            // Before API 30 the system inset also contains the keyboard.
            edges[3] = Math.min(insets.getSystemWindowInsetBottom(), insets.getStableInsetBottom());
            if (Build.VERSION.SDK_INT >= 28) Api28.addCutout(insets, edges);
        }
        if (Build.VERSION.SDK_INT < 30) {
            Rect visible = new Rect();
            int[] screen = new int[2];
            getWindowVisibleDisplayFrame(visible);
            root.getLocationOnScreen(screen);
            int hidden = screen[1] + root.getHeight() - visible.bottom;
            // Smaller gaps are navigation bars, not a keyboard.
            if (hidden > root.getHeight() / 5) edges[4] = hidden;
        }
        // Insets are measured from the window. Drop any part the layout already avoids.
        int[] at = new int[2];
        getLocationInWindow(at);
        int gapRight = Math.max(0, root.getWidth() - at[0] - getWidth());
        int gapBottom = Math.max(0, root.getHeight() - at[1] - getHeight());
        int[] gaps = {Math.max(0, at[0]), Math.max(0, at[1]), gapRight, gapBottom, gapBottom};
        for (int i = 0; i < edges.length; i++) edges[i] = Math.max(0, edges[i] - gaps[i]);
        return edges;
    }

    // Let an inward drag on the handle win over the system Back gesture.
    private void updateGestureExclusion() {
        if (Build.VERSION.SDK_INT < 29 || viewportWidth <= 0 || viewportHeight <= 0) return;
        float scaleX = getWidth() / (float) viewportWidth, scaleY = getHeight() / (float) viewportHeight;
        Api29.exclude(this, full ? Collections.<Rect>emptyList() : Collections.singletonList(new Rect(
            Math.round(left * scaleX), Math.round(top * scaleY), Math.round(right * scaleX), Math.round(bottom * scaleY))));
    }

    // Newer framework types stay in their own classes so API 22 never has to resolve them.
    private static final class Api28 {
        static void addCutout(WindowInsets insets, int[] edges) {
            DisplayCutout cutout = insets.getDisplayCutout();
            if (cutout == null) return;
            edges[0] = Math.max(edges[0], cutout.getSafeInsetLeft());
            edges[1] = Math.max(edges[1], cutout.getSafeInsetTop());
            edges[2] = Math.max(edges[2], cutout.getSafeInsetRight());
            edges[3] = Math.max(edges[3], cutout.getSafeInsetBottom());
        }

        // The dock is not focusable, so it can only see Back if the game leaves it unhandled.
        static void listenForBack(ToolboxUi ui) {
            ui.addOnUnhandledKeyEventListener((view, event) -> ui.handleBack(event));
        }
    }

    private static final class Api29 {
        static void exclude(View view, List<Rect> rects) { view.setSystemGestureExclusionRects(rects); }
    }

    private static final class Api30 {
        static void read(WindowInsets insets, int[] edges) {
            Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            edges[0] = safe.left;
            edges[1] = safe.top;
            edges[2] = safe.right;
            edges[3] = safe.bottom;
            edges[4] = insets.getInsets(WindowInsets.Type.ime()).bottom;
        }
    }

    private final class Port {
        @JavascriptInterface public boolean supports4399Ball() { return ToolboxBridge.supports4399Ball(); }
        // expanded: the sheet takes every touch. dock: the rectangle is the quick dock over a live game.
        @JavascriptInterface public void hit(int width, int height, int x1, int y1, int x2, int y2, boolean expanded, boolean dock) {
            post(() -> {
                if (disposed) return;
                viewportWidth = width;
                viewportHeight = height;
                left = x1; top = y1; right = x2; bottom = y2;
                docked = dock && !expanded;
                setModal(expanded);
                updateGestureExclusion();
                pageReady = true;
                pushLayout();
            });
        }

        // Some games consume insets before they reach this view, so the page can ask again.
        @JavascriptInterface public void refreshLayout() { post(pushLayout); }

        @JavascriptInterface public void send(String message) {
            if (message == null || message.length() > 75000) return;
            post(() -> ToolboxBridge.receiveUiMessage(ToolboxUi.this, message));
        }

        @JavascriptInterface public void sync(int id, String address, String body, String token) {
            post(() -> { if (StartupUpdates.granted() && getParent() != null) sync.start(id, address, body, token); });
        }

        @JavascriptInterface public void cancelSync(int id) { post(() -> sync.cancel(id)); }
    }
}
