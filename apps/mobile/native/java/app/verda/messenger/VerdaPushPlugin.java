package app.verda.messenger;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.messaging.FirebaseMessaging;
import java.lang.ref.WeakReference;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

/**
 * The web app's side of pushes (lib/nativePush.ts): starts Firebase with the server's project and hands over the
 * phone's push address, and shows the incoming call screen while the app runs in the background.
 */
@CapacitorPlugin(name = "VerdaPush")
public class VerdaPushPlugin extends Plugin {

    private static WeakReference<VerdaPushPlugin> instance = new WeakReference<>(null);

    @Override
    public void load() {
        instance = new WeakReference<>(this);
    }

    /** Firebase renewed the push address: the web app registers the new one. */
    static void tokenChanged(String token) {
        VerdaPushPlugin plugin = instance.get();
        if (plugin == null) return;
        JSObject data = new JSObject();
        data.put("token", token);
        plugin.notifyListeners("token", data);
    }

    /**
     * apiUrl: the server, for declining from the call screen. fcm: the Firebase project the server names (null: the
     * server has no pushes set up). Resolves with the push address to register at the server.
     */
    @PluginMethod
    public void configure(PluginCall call) {
        VerdaPush.saveApiUrl(getContext(), call.getString("apiUrl"));
        JSObject fcm = call.getObject("fcm");
        if (fcm == null) {
            call.resolve(new JSObject());
            return;
        }
        try {
            if (!VerdaPush.useFirebase(getContext(), fcm.getString("projectId"), fcm.getString("appId"), fcm.getString("apiKey"), fcm.getString("senderId"))) {
                call.reject("Firebase-Angaben unvollständig", "invalid");
                return;
            }
            FirebaseMessaging.getInstance()
                .getToken()
                .addOnCompleteListener(task -> {
                    if (task.isSuccessful() && task.getResult() != null) {
                        JSObject result = new JSObject();
                        result.put("token", task.getResult());
                        call.resolve(result);
                    } else {
                        // e.g. a phone without Google services
                        Exception e = task.getException();
                        Log.w(VerdaPush.TAG, "no push token", e);
                        call.reject(e != null && e.getMessage() != null ? e.getMessage() : "no push token", "unavailable");
                    }
                });
        } catch (Throwable e) {
            Log.w(VerdaPush.TAG, "Firebase", e);
            call.reject(e.getMessage() != null ? e.getMessage() : "Firebase", "unavailable");
        }
    }

    /** The open app (in the background) got a call over its connection: the same ringing screen as a push brings. */
    @PluginMethod
    public void showIncomingCall(PluginCall call) {
        Map<String, String> data = new HashMap<>();
        JSObject options = call.getData();
        for (Iterator<String> keys = options.keys(); keys.hasNext();) {
            String key = keys.next();
            Object value = options.opt(key);
            if (value instanceof String) data.put(key, (String) value);
            else if (value instanceof Boolean) data.put(key, (Boolean) value ? "1" : "0");
        }
        Bundle bundle = VerdaPush.callBundle(data);
        if (bundle.getString("apiUrl") == null) bundle.putString("apiUrl", VerdaPush.apiUrl(getContext()));
        JSObject result = new JSObject();
        try {
            result.put("shown", VerdaPush.showIncomingCall(getContext(), bundle));
        } catch (Throwable e) {
            Log.w(VerdaPush.TAG, "call screen", e);
            result.put("shown", false);
        }
        call.resolve(result);
    }

    /** The call was answered, declined or has ended: stops the ringing and closes the call screen. */
    @PluginMethod
    public void cancelIncomingCall(PluginCall call) {
        try {
            VerdaPush.cancelCall(getContext(), call.getString("callId"));
        } catch (Throwable e) {
            Log.w(VerdaPush.TAG, "cancel call", e);
        }
        call.resolve();
    }

    /** Android 14+ lets people turn off full-screen notifications per app: then calls only show as a banner. */
    @PluginMethod
    public void fullScreenAllowed(PluginCall call) {
        boolean allowed = true;
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
                allowed = nm == null || nm.canUseFullScreenIntent();
            }
        } catch (Throwable e) {
            Log.w(VerdaPush.TAG, "full screen", e);
        }
        JSObject result = new JSObject();
        result.put("allowed", allowed);
        call.resolve(result);
    }

    /** Opens the system setting for the call screen (Android 14+), else the app's notification settings. */
    @PluginMethod
    public void openFullScreenSettings(PluginCall call) {
        Context context = getContext();
        Uri pkg = Uri.parse("package:" + context.getPackageName());
        Intent[] tries = {
            Build.VERSION.SDK_INT >= 34 ? new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg) : null,
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName())
                : null,
            new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg),
        };
        for (Intent intent : tries) {
            if (intent == null) continue;
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
                call.resolve();
                return;
            } catch (Exception ignored) {}
        }
        call.reject("Einstellungen nicht gefunden");
    }
}
