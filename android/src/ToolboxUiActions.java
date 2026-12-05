package tools.sgsol.channel4399;

import android.Manifest;
import android.app.Activity;
import android.app.Fragment;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;

public final class ToolboxUiActions extends Fragment {
    private static final String TAG = "sgsol-4399-cloud-actions";
    private static final int IMAGE = 1, CAMERA = 2;
    private ValueCallback<Uri[]> picker;
    private PermissionRequest camera;

    static ToolboxUiActions attach(Activity activity) {
        Fragment previous = activity.getFragmentManager().findFragmentByTag(TAG);
        if (previous instanceof ToolboxUiActions) return (ToolboxUiActions) previous;
        ToolboxUiActions actions = new ToolboxUiActions();
        activity.getFragmentManager().beginTransaction().add(actions, TAG).commitAllowingStateLoss();
        activity.getFragmentManager().executePendingTransactions();
        return actions;
    }

    void pickImage(ValueCallback<Uri[]> result) {
        if (picker != null) picker.onReceiveValue(null);
        picker = result;
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("image/*").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(intent, IMAGE);
        } catch (RuntimeException failure) { finishPicker(null); }
    }

    @Override public void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != IMAGE || picker == null) return;
        Uri uri = result == Activity.RESULT_OK && data != null ? data.getData() : null;
        try {
            String mime = uri != null && "content".equals(uri.getScheme()) ? getActivity().getContentResolver().getType(uri) : null;
            finishPicker(mime != null && mime.startsWith("image/") ? uri : null);
        } catch (RuntimeException failure) { finishPicker(null); }
    }

    private void finishPicker(Uri uri) {
        ValueCallback<Uri[]> result = picker;
        picker = null;
        if (result != null) result.onReceiveValue(uri == null ? null : new Uri[]{uri});
    }

    void requestCamera(PermissionRequest request) {
        String[] resources = request.getResources();
        Uri origin = request.getOrigin();
        if (!Uri.parse(ToolboxUi.ORIGIN).getAuthority().equals(origin.getAuthority()) || !"https".equals(origin.getScheme())
            || resources.length != 1 || !PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resources[0]) || camera != null) {
            request.deny();
        } else if (Build.VERSION.SDK_INT < 23 || getActivity().checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            request.grant(resources);
        } else {
            camera = request;
            try { requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA); }
            catch (RuntimeException failure) { camera = null; request.deny(); }
        }
    }

    void cancelCamera(PermissionRequest request) { if (camera == request) camera = null; }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(request, permissions, grants);
        if (request != CAMERA || camera == null) return;
        PermissionRequest pending = camera;
        camera = null;
        if (grants.length == 1 && grants[0] == PackageManager.PERMISSION_GRANTED) pending.grant(pending.getResources());
        else pending.deny();
    }

    void release() {
        finishPicker(null);
        if (camera != null) { camera.deny(); camera = null; }
    }

    @Override public void onDestroy() { release(); super.onDestroy(); }
}
