package app.verda.messenger;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.text.format.DateFormat;
import java.util.Calendar;
import org.json.JSONObject;

/** What the app last gave the widget (kept in the app's private storage), and helpers to show it. */
final class WidgetData {

    private static final String PREFS = "verda_widget";

    private WidgetData() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void save(Context context, String json) {
        SharedPreferences.Editor editor = prefs(context).edit();
        if (json == null) editor.remove("data");
        else editor.putString("data", json);
        editor.apply();
    }

    static JSONObject load(Context context) {
        String json = prefs(context).getString("data", null);
        if (json == null) return null;
        try {
            return new JSONObject(json);
        } catch (Exception e) {
            return null;
        }
    }

    /** "chats" or "calls", for each widget on the home screen */
    static String mode(Context context, int widgetId) {
        return prefs(context).getString("mode_" + widgetId, "chats");
    }

    static void setMode(Context context, int widgetId, String mode) {
        prefs(context).edit().putString("mode_" + widgetId, mode).apply();
    }

    static void forget(Context context, int widgetId) {
        prefs(context).edit().remove("mode_" + widgetId).apply();
    }

    static String label(JSONObject data, String key, String fallback) {
        JSONObject labels = data != null ? data.optJSONObject("labels") : null;
        return labels != null ? labels.optString(key, fallback) : fallback;
    }

    /** Today the time, yesterday "Gestern", this week the weekday, else the date. */
    static String time(Context context, long ts, String yesterday) {
        if (ts <= 0) return "";
        Calendar now = Calendar.getInstance();
        Calendar then = Calendar.getInstance();
        then.setTimeInMillis(ts);
        if (sameDay(now, then)) return DateFormat.getTimeFormat(context).format(then.getTime());
        Calendar before = (Calendar) now.clone();
        before.add(Calendar.DAY_OF_YEAR, -1);
        if (sameDay(before, then)) return yesterday;
        if (now.getTimeInMillis() - ts < 6L * 86_400_000L) return DateFormat.format("EEE", then).toString();
        return DateFormat.getDateFormat(context).format(then.getTime());
    }

    private static boolean sameDay(Calendar a, Calendar b) {
        return a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR);
    }

    static int color(String hex, int fallback) {
        try {
            return Color.parseColor(hex);
        } catch (Exception e) {
            return fallback;
        }
    }

    /** A round avatar with initials, in the colour the app uses for this chat. */
    static Bitmap avatar(Context context, String initials, int color) {
        int size = Math.round(42 * context.getResources().getDisplayMetrics().density);
        Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(color);
        canvas.drawCircle(size / 2f, size / 2f, size / 2f, paint);
        String text = initials == null || initials.isEmpty() ? "?" : initials;
        paint.setColor(Color.WHITE);
        paint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        paint.setTextSize(size * 0.38f);
        paint.setTextAlign(Paint.Align.CENTER);
        Rect bounds = new Rect();
        paint.getTextBounds(text, 0, text.length(), bounds);
        canvas.drawText(text, size / 2f, size / 2f - bounds.exactCenterY(), paint);
        return bitmap;
    }
}
