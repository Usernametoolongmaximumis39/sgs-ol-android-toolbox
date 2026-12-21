package tools.sgsol.channel4399;

import android.app.Activity;
import android.graphics.Color;
import android.net.Uri;
import android.view.MotionEvent;
import android.view.View;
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
import java.net.URI;
import org.json.JSONObject;

final class ToolboxUi extends WebView {
    static final String TAG = "sgsol-4399-web-ui";
    static final String ORIGIN = "https://web.sanguosha.com";
    private static final String BRIDGE = "SgsAndroidToolbox";
    private int viewportWidth;
    private int viewportHeight;
    private int left, top, right, bottom;
    private boolean full, dragging;
    private final ToolboxSyncHttp sync;
    private final ToolboxUiActions actions;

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
        WebSettings settings = getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setTextZoom(100);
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
                destroyUi();
                ToolboxBridge.uiFailed(activity, "工具箱界面已退出，请点入口重试");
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
        final int chunk = 12000;
        for (int offset = 0;;) {
            int end = Math.min(offset + chunk, text.length());
            if (end < text.length() && Character.isHighSurrogate(text.charAt(end - 1))) end--;
            evaluateJavascript("window.__sgsolPrivateSyncResponse&&window.__sgsolPrivateSyncResponse(" +
                id + "," + status + "," + JSONObject.quote(text.substring(offset, end)) + "," + (end == text.length()) + ");", null);
            if (end == text.length()) break;
            offset = end;
        }
    }

    void destroyUi() {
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
        }
        if (!dragging) return false;
        super.dispatchTouchEvent(event);
        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) dragging = false;
        return true;
    }

    private final class Port {
        @JavascriptInterface public boolean supports4399Ball() { return ToolboxBridge.supports4399Ball(); }
        @JavascriptInterface public void hit(int width, int height, int x1, int y1, int x2, int y2, boolean expanded) {
            post(() -> {
                viewportWidth = width;
                viewportHeight = height;
                left = x1; top = y1; right = x2; bottom = y2;
                if (full != expanded) {
                    setFocusable(expanded);
                    setFocusableInTouchMode(expanded);
                }
                full = expanded;
            });
        }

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
