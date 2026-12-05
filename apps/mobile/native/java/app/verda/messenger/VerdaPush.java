package app.verda.messenger;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONObject;

/**
 * Notifications while the app is closed: Firebase brings the server's pushes (VerdaMessagingService), and Verda shows
 * them itself — messages as notifications, calls as a ringing "Anruf von …" screen (IncomingCallActivity). The open
 * app shows the same call screen through VerdaPushPlugin while it runs in the background.
 *
 * Firebase starts from the project the server names (/config fcmClient), so the app needs no google-services.json:
 * the options are kept here for the next start of the app.
 */
final class VerdaPush {

    static final String TAG = "VerdaPush";
    private static final String PREFS = "verda_push";

    /** the channel ids of the web app's notifications (native.ts): the same chat replaces its notification */
    static final String CHANNEL_MESSAGES = "messages";
    static final String CHANNEL_OTHER = "other";
    static final String CHANNEL_INCOMING = "incoming_calls";
    static final String CHANNEL_MISSED = "missed_calls";

    static final int BRAND = 0xFF0F8F5F;
    /** a call rings at most this long (the server ends it sooner and sends call_cancel or missed_call) */
    static final long RING_MS = 60_000;

    /** whether Verda's main screen is in front: the open app shows calls and messages itself */
    static volatile boolean appInFront;

    /** calls that were answered, declined or ended: a late push for one of them must not ring again */
    private static final Map<String, Long> handledCalls = Collections.synchronizedMap(
        new LinkedHashMap<String, Long>() {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, Long> eldest) {
                return size() > 64;
            }
        }
    );

    private VerdaPush() {}

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean empty(String s) {
        return s == null || s.trim().isEmpty();
    }

    static String or(String s, String fallback) {
        return empty(s) ? fallback : s;
    }

    /** The notification id the web app uses for a tag (native.ts notificationId): either side replaces or clears it. */
    static int notificationId(String tag) {
        int h = 7;
        for (int i = 0; i < tag.length(); i++) h = h * 31 + tag.charAt(i);
        return Math.abs(h % 2_000_000_000) + 1;
    }

    /* ───────────── server address, Firebase ───────────── */

    static void saveApiUrl(Context context, String apiUrl) {
        if (!empty(apiUrl)) prefs(context).edit().putString("apiUrl", apiUrl.trim()).apply();
    }

    static String apiUrl(Context context) {
        return prefs(context).getString("apiUrl", null);
    }

    /** At the start of the app: Firebase with the project the app was given last time (none: no pushes yet). */
    static void startFirebase(Context context) {
        SharedPreferences p = prefs(context);
        FirebaseOptions options = options(p.getString("fcmProjectId", null), p.getString("fcmAppId", null), p.getString("fcmApiKey", null), p.getString("fcmSenderId", null));
        if (options == null || defaultApp(context) != null) return;
        FirebaseApp.initializeApp(context, options);
    }

    /** Starts Firebase with the server's project; a different project than before replaces the old one. */
    static synchronized boolean useFirebase(Context context, String projectId, String appId, String apiKey, String senderId) {
        FirebaseOptions options = options(projectId, appId, apiKey, senderId);
        if (options == null) return false;
        prefs(context)
            .edit()
            .putString("fcmProjectId", projectId)
            .putString("fcmAppId", appId)
            .putString("fcmApiKey", apiKey)
            .putString("fcmSenderId", senderId)
            .commit();
        FirebaseApp app = defaultApp(context);
        if (app != null) {
            FirebaseOptions now = app.getOptions();
            if (appId.equals(now.getApplicationId()) && apiKey.equals(now.getApiKey()) && senderId.equals(now.getGcmSenderId()) && projectId.equals(now.getProjectId())) return true;
            app.delete();
        }
        FirebaseApp.initializeApp(context, options);
        return true;
    }

    private static FirebaseOptions options(String projectId, String appId, String apiKey, String senderId) {
        if (empty(projectId) || empty(appId) || empty(apiKey) || empty(senderId)) return null;
        return new FirebaseOptions.Builder().setProjectId(projectId).setApplicationId(appId).setApiKey(apiKey).setGcmSenderId(senderId).build();
    }

    private static FirebaseApp defaultApp(Context context) {
        for (FirebaseApp app : FirebaseApp.getApps(context)) if (FirebaseApp.DEFAULT_APP_NAME.equals(app.getName())) return app;
        return null;
    }

    /* ───────────── channels ───────────── */

    /** The web app creates the same channels for its notifications; a push may come before it ever ran. */
    static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) return;

        NotificationChannel messages = new NotificationChannel(CHANNEL_MESSAGES, "Nachrichten", NotificationManager.IMPORTANCE_HIGH);
        messages.setDescription("Neue Nachrichten in Chats und Gruppen");
        messages.enableVibration(true);
        messages.enableLights(true);
        messages.setLightColor(0xFF10A36E);
        messages.setLockscreenVisibility(android.app.Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(messages);

        NotificationChannel other = new NotificationChannel(CHANNEL_OTHER, "Reaktionen und Status", NotificationManager.IMPORTANCE_DEFAULT);
        other.setDescription("Reaktionen auf deine Nachrichten und deinen Status");
        other.setLockscreenVisibility(android.app.Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(other);

        // rings like a phone call: the ringtone, not the short notification sound
        NotificationChannel incoming = new NotificationChannel(CHANNEL_INCOMING, "Eingehende Anrufe", NotificationManager.IMPORTANCE_HIGH);
        incoming.setDescription("Klingelt bei Sprach- und Videoanrufen, auch wenn Verda geschlossen ist");
        incoming.setSound(
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        );
        incoming.enableVibration(true);
        incoming.setVibrationPattern(new long[] { 0, 1000, 1000 });
        incoming.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(incoming);

        NotificationChannel missed = new NotificationChannel(CHANNEL_MISSED, "Verpasste Anrufe", NotificationManager.IMPORTANCE_DEFAULT);
        missed.setDescription("Anrufe, die du nicht angenommen hast");
        nm.createNotificationChannel(missed);
    }

    /* ───────────── opening the app ───────────── */

    /** Verda's main screen at a path of the web app (verda://open/<path>, as the home-screen widget opens it). */
    static Intent openApp(Context context, String path) {
        return new Intent(context, MainActivity.class)
            .setAction(Intent.ACTION_VIEW)
            .setData(Uri.parse("verda://open" + path))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    /** The app opens to take a call from the notification: the phone stops ringing at once. */
    static void onAppIntent(Context context, Intent intent) {
        Uri data = intent != null ? intent.getData() : null;
        if (data == null || !"verda".equals(data.getScheme()) || !"/calls".equals(data.getPath())) return;
        String callId = data.getQueryParameter("accept");
        if (callId == null) callId = data.getQueryParameter("decline");
        if (callId != null) cancelCall(context, callId);
    }

    /* ───────────── calls ───────────── */

    /** The call data that the notification, the call screen and the decline button share. */
    static Bundle callBundle(Map<String, String> d) {
        Bundle b = new Bundle();
        for (String key : new String[] { "callId", "title", "body", "media", "group", "chatId", "uid", "declineToken", "apiUrl" }) {
            String v = d.get(key);
            if (v != null) b.putString(key, v);
        }
        return b;
    }

    static boolean validCallId(String callId) {
        return callId != null && callId.matches("[0-9a-fA-F-]{8,64}");
    }

    static boolean isVideo(Bundle call) {
        return "video".equals(call.getString("media"));
    }

    static boolean isGroup(Bundle call) {
        String g = call.getString("group");
        return "1".equals(g) || "true".equals(g);
    }

    /** "Verda-Sprachanruf", or for a group what the server says ("Alex ruft an") */
    static String callText(Bundle call) {
        if (isGroup(call)) return or(call.getString("body"), "Gruppenanruf");
        return isVideo(call) ? "Verda-Videoanruf" : "Verda-Sprachanruf";
    }

    static boolean wasHandled(String callId) {
        Long at = handledCalls.get(callId);
        return at != null && System.currentTimeMillis() - at < 10 * 60_000;
    }

    /**
     * Rings: a notification that opens the call screen over the lock screen (or shows as a banner with Annehmen and
     * Ablehnen while the phone is in use). Showing the same call again (the push and the open app both report it)
     * keeps the ringing as it is.
     */
    static boolean showIncomingCall(Context context, Bundle call) {
        String callId = call.getString("callId");
        if (!validCallId(callId) || wasHandled(callId)) return false;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return false;
        ensureChannels(context);
        long now = System.currentTimeMillis();
        if (call.getLong("expiresAt", 0) == 0) call.putLong("expiresAt", now + RING_MS);
        long left = call.getLong("expiresAt") - now;
        if (left < 2_000) return false;

        int id = notificationId("call-" + callId);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        Intent screenIntent = new Intent(context, IncomingCallActivity.class).putExtras(call).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION);
        PendingIntent screen = PendingIntent.getActivity(context, id, screenIntent, flags);
        PendingIntent accept = PendingIntent.getActivity(context, id, openApp(context, "/calls?accept=" + callId), flags);
        PendingIntent decline = PendingIntent.getBroadcast(
            context,
            id,
            new Intent(context, CallActionReceiver.class).setAction(CallActionReceiver.DECLINE).putExtras(call),
            flags
        );

        try {
            nm.notify(id, callNotification(context, call, screen, accept, decline, left, true));
        } catch (Exception e) {
            // the call style is refused where the full-screen call is not allowed: the same with plain buttons
            Log.w(TAG, "call style refused, plain notification", e);
            nm.notify(id, callNotification(context, call, screen, accept, decline, left, false));
        }
        return true;
    }

    private static android.app.Notification callNotification(
        Context context,
        Bundle call,
        PendingIntent screen,
        PendingIntent accept,
        PendingIntent decline,
        long left,
        boolean callStyle
    ) {
        String title = or(call.getString("title"), "Anruf");
        NotificationCompat.Builder b = new NotificationCompat.Builder(context, CHANNEL_INCOMING)
            .setSmallIcon(R.drawable.ic_stat_verda)
            .setColor(BRAND)
            .setContentTitle(title)
            .setContentText(callText(call))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setTimeoutAfter(left)
            .setContentIntent(screen)
            .setFullScreenIntent(screen, true)
            // before Android 8 the notification itself carries the ringtone (later the channel does)
            .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), AudioManager.STREAM_RING)
            .setVibrate(new long[] { 0, 1000, 1000 });
        if (callStyle) {
            Person caller = new Person.Builder().setName(title).setImportant(true).build();
            b.setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, accept).setIsVideo(isVideo(call)));
            // before Android 12 the call style would say only "Eingehender Anruf"
            b.getExtras().putCharSequence(NotificationCompat.EXTRA_TEXT, callText(call));
        } else {
            b.addAction(new NotificationCompat.Action(R.drawable.verda_call_decline, "Ablehnen", decline));
            b.addAction(new NotificationCompat.Action(isVideo(call) ? R.drawable.verda_call_video : R.drawable.verda_call_accept, "Annehmen", accept));
        }
        android.app.Notification n = b.build();
        // rings on until someone answers, declines or the call ends
        n.flags |= android.app.Notification.FLAG_INSISTENT;
        return n;
    }

    /** The call was answered, declined or has ended: the phone stops ringing and the call screen closes. */
    static void cancelCall(Context context, String callId) {
        if (!validCallId(callId)) return;
        handledCalls.put(callId, System.currentTimeMillis());
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(notificationId("call-" + callId));
        IncomingCallActivity.finishFor(callId);
    }

    /**
     * Declines through the server, with the token from the push (good for this call and person only): the app may
     * have no valid sign-in at that moment. Network: call it off the main thread.
     */
    static void postDecline(Context context, Bundle call) {
        String callId = call.getString("callId");
        String uid = call.getString("uid");
        String token = call.getString("declineToken");
        String api = or(call.getString("apiUrl"), apiUrl(context));
        if (!validCallId(callId) || empty(uid) || empty(token) || empty(api)) {
            Log.w(TAG, "decline: call data incomplete");
            return;
        }
        HttpURLConnection con = null;
        try {
            con = (HttpURLConnection) new URL(api.trim().replaceAll("/+$", "") + "/calls/" + callId + "/push-decline").openConnection();
            con.setConnectTimeout(15_000);
            con.setReadTimeout(15_000);
            con.setRequestMethod("POST");
            con.setDoOutput(true);
            con.setRequestProperty("Content-Type", "application/json");
            JSONObject body = new JSONObject();
            body.put("uid", uid);
            body.put("token", token);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            con.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = con.getOutputStream()) {
                out.write(bytes);
            }
            Log.i(TAG, "decline: " + con.getResponseCode());
        } catch (Throwable e) {
            Log.w(TAG, "decline failed", e);
        } finally {
            if (con != null) con.disconnect();
        }
    }

    static void declineInBackground(Context context, Bundle call) {
        Context app = context.getApplicationContext();
        new Thread(() -> postDecline(app, call), "verda-decline").start();
    }

    /* ───────────── messages and everything else ───────────── */

    /** A push as a notification, like the web app's service worker shows it (sw.js): tag, title, text, where it leads. */
    static void showNotification(Context context, Map<String, String> d) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        ensureChannels(context);
        String type = or(d.get("type"), "system");
        String chatId = d.get("chatId");
        String callId = d.get("callId");
        String url = d.get("url");
        String tag = or(d.get("tag"), or(chatId, type));
        String path = url != null && url.startsWith("/") ? url : !empty(chatId) ? "/chats/" + chatId : !empty(callId) ? "/calls" : "/";
        boolean message = "message".equals(type);
        boolean missed = "missed_call".equals(type);
        String body = or(d.get("body"), "");

        int id = notificationId(tag);
        PendingIntent open = PendingIntent.getActivity(context, id, openApp(context, path), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(context, message ? CHANNEL_MESSAGES : missed ? CHANNEL_MISSED : CHANNEL_OTHER)
            .setSmallIcon(R.drawable.ic_stat_verda)
            .setColor(BRAND)
            .setContentTitle(or(d.get("title"), "Verda"))
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(open)
            .setPriority(message ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(message ? NotificationCompat.CATEGORY_MESSAGE : missed ? NotificationCompat.CATEGORY_MISSED_CALL : NotificationCompat.CATEGORY_SOCIAL);
        try {
            int badge = Integer.parseInt(or(d.get("badge"), "0"));
            if (badge > 0) b.setNumber(badge);
        } catch (NumberFormatException ignored) {}
        nm.notify(id, b.build());
    }
}
