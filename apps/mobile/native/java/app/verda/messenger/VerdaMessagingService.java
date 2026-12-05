package app.verda.messenger;

import android.util.Log;
import androidx.annotation.NonNull;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/**
 * Pushes from the Verda server through Firebase, also while the app is closed. They carry data only (no text from
 * messages: "Neue Nachricht"), and Verda shows them itself: a call rings with the call screen, everything else is a
 * notification. While Verda is open on screen it shows them itself and the push is left alone.
 */
public class VerdaMessagingService extends FirebaseMessagingService {

    /** a call push that took longer than this to arrive comes too late to ring */
    private static final long CALL_TOO_LATE_MS = 90_000;

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        try {
            Map<String, String> d = message.getData();
            String type = d.get("type");
            if (type == null) return;
            switch (type) {
                case "call":
                    if (VerdaPush.appInFront) return;
                    long sent = message.getSentTime();
                    if (sent > 0 && System.currentTimeMillis() - sent > CALL_TOO_LATE_MS) return;
                    VerdaPush.showIncomingCall(this, VerdaPush.callBundle(d));
                    return;
                case "call_cancel":
                    // answered on another phone or declined: stop ringing
                    VerdaPush.cancelCall(this, d.get("callId"));
                    return;
                case "missed_call":
                    VerdaPush.cancelCall(this, d.get("callId"));
                    if (!VerdaPush.appInFront) VerdaPush.showNotification(this, d);
                    return;
                default:
                    if (!VerdaPush.appInFront) VerdaPush.showNotification(this, d);
            }
        } catch (Throwable e) {
            Log.e(VerdaPush.TAG, "push", e);
        }
    }

    /** Firebase gave the phone a new address for pushes: the open app registers it with the server. */
    @Override
    public void onNewToken(@NonNull String token) {
        try {
            VerdaPushPlugin.tokenChanged(token);
        } catch (Throwable e) {
            Log.w(VerdaPush.TAG, "token", e);
        }
    }
}
