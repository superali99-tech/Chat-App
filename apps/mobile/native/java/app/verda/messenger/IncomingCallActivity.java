package app.verda.messenger;

import android.animation.Animator;
import android.animation.AnimatorSet;
import android.animation.ObjectAnimator;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.lang.ref.WeakReference;
import java.util.Locale;

/**
 * The incoming call screen: "Anruf von Alex" with Ablehnen and Annehmen. Android opens it over the lock screen (and
 * turns the screen on) through the ringing notification's full-screen intent; while the phone is in use the same
 * notification shows as a banner instead, and a tap on it opens this screen.
 * Annehmen opens Verda, which answers the call (after unlocking); Ablehnen declines it through the server.
 */
public class IncomingCallActivity extends Activity {

    private static WeakReference<IncomingCallActivity> shown = new WeakReference<>(null);

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable expire = this::finish;
    private Bundle call;
    private String callId;
    private boolean acting;
    private Animator pulse;

    /** Closes the screen when its call was answered elsewhere, declined or has ended. */
    static void finishFor(String callId) {
        new Handler(Looper.getMainLooper()).post(() -> {
            IncomingCallActivity a = shown.get();
            if (a != null && callId.equals(a.callId) && !a.isFinishing()) a.finish();
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            showOverLockScreen();
            show(getIntent());
        } catch (Throwable e) {
            Log.e(VerdaPush.TAG, "call screen", e);
            finish();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        try {
            show(intent);
        } catch (Throwable e) {
            Log.e(VerdaPush.TAG, "call screen", e);
            finish();
        }
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (pulse != null) pulse.cancel();
        if (shown.get() == this) shown = new WeakReference<>(null);
        super.onDestroy();
    }

    private void showOverLockScreen() {
        Window w = getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            w.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.TRANSPARENT);
        w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    private void show(Intent intent) {
        Bundle data = intent != null ? intent.getExtras() : null;
        String id = data != null ? data.getString("callId") : null;
        // the call ended before the screen came up
        if (!VerdaPush.validCallId(id) || VerdaPush.wasHandled(id)) {
            finish();
            return;
        }
        call = data;
        callId = id;
        acting = false;
        shown = new WeakReference<>(this);
        if (pulse != null) pulse.cancel();
        setContentView(screen());
        handler.removeCallbacks(expire);
        long left = data.getLong("expiresAt", 0) - System.currentTimeMillis();
        handler.postDelayed(expire, left > 0 ? left : VerdaPush.RING_MS);
    }

    /* ───────────── answering ───────────── */

    private void accept() {
        if (acting) return;
        acting = true;
        VerdaPush.cancelCall(this, callId);
        Intent open = VerdaPush.openApp(this, "/calls?accept=" + callId);
        KeyguardManager keyguard = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
        // over the lock screen: unlock first (fingerprint, PIN), then Verda opens and answers
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && keyguard != null && keyguard.isKeyguardLocked()) {
            keyguard.requestDismissKeyguard(
                this,
                new KeyguardManager.KeyguardDismissCallback() {
                    @Override
                    public void onDismissSucceeded() {
                        openApp(open);
                    }

                    @Override
                    public void onDismissCancelled() {
                        acting = false;
                    }

                    @Override
                    public void onDismissError() {
                        acting = false;
                    }
                }
            );
        } else {
            openApp(open);
        }
    }

    private void openApp(Intent open) {
        try {
            startActivity(open);
        } catch (Exception e) {
            Log.e(VerdaPush.TAG, "open app", e);
        }
        finish();
    }

    private void decline() {
        if (acting) return;
        acting = true;
        VerdaPush.cancelCall(this, callId);
        VerdaPush.declineInBackground(this, call);
        finish();
    }

    /* ───────────── the screen ───────────── */

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private TextView text(String s, float sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        if (bold) t.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        return t;
    }

    private static GradientDrawable oval(int color) {
        GradientDrawable d = new GradientDrawable();
        d.setShape(GradientDrawable.OVAL);
        d.setColor(color);
        return d;
    }

    /** First letters of the first two words: "Alex Weber" → "AW" (emoji and other scripts as they are). */
    static String initials(String name) {
        StringBuilder out = new StringBuilder();
        int letters = 0;
        for (String word : name.trim().split("\\s+")) {
            if (word.isEmpty()) continue;
            out.appendCodePoint(Character.toUpperCase(word.codePointAt(0)));
            if (++letters == 2) break;
        }
        return letters == 0 ? "?" : out.toString();
    }

    private LinearLayout.LayoutParams params(int width, int height, int top) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(width, height);
        p.gravity = Gravity.CENTER_HORIZONTAL;
        p.topMargin = top;
        return p;
    }

    private View screen() {
        String name = VerdaPush.or(call.getString("title"), "Unbekannt");
        boolean video = VerdaPush.isVideo(call);
        boolean group = VerdaPush.isGroup(call);

        FrameLayout root = new FrameLayout(this);
        root.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[] { 0xFF0F6E4A, 0xFF0A3D2B, 0xFF061A12 }));

        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER_HORIZONTAL);
        root.addView(column, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        // clear of the status bar, the camera cut-out and the navigation bar
        column.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });

        TextView kind = text((group ? "Verda · Gruppenanruf" : video ? "Verda · Videoanruf" : "Verda · Sprachanruf").toUpperCase(Locale.GERMAN), 13, 0xB3FFFFFF, true);
        kind.setLetterSpacing(0.16f);
        column.addView(kind, params(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT, dp(48)));

        // the caller's initials, with a ring that pulses like a ringing phone
        FrameLayout avatarBox = new FrameLayout(this);
        View ring = new View(this);
        ring.setBackground(oval(0x3322C55E));
        avatarBox.addView(ring, new FrameLayout.LayoutParams(dp(128), dp(128), Gravity.CENTER));
        TextView avatar = text(initials(name), 46, Color.WHITE, true);
        GradientDrawable avatarBg = oval(VerdaPush.BRAND);
        avatarBg.setStroke(dp(3), 0x4DFFFFFF);
        avatar.setBackground(avatarBg);
        avatarBox.addView(avatar, new FrameLayout.LayoutParams(dp(128), dp(128), Gravity.CENTER));
        column.addView(avatarBox, params(dp(208), dp(208), dp(28)));
        pulse = pulse(ring);

        TextView from = text(group ? VerdaPush.callText(call) : "Anruf von", 19, 0xD9FFFFFF, false);
        column.addView(from, params(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT, dp(20)));

        TextView title = text(name, 38, Color.WHITE, true);
        title.setMaxLines(2);
        title.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams titleParams = params(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, dp(4));
        titleParams.leftMargin = dp(28);
        titleParams.rightMargin = dp(28);
        column.addView(title, titleParams);

        column.addView(new View(this), new LinearLayout.LayoutParams(1, 0, 1f));

        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        buttons.setGravity(Gravity.CENTER);
        buttons.addView(button("Ablehnen", "Anruf ablehnen", R.drawable.verda_call_decline, 0xFFE5484D, v -> decline()), new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        buttons.addView(
            button("Annehmen", "Anruf annehmen", video ? R.drawable.verda_call_video : R.drawable.verda_call_accept, 0xFF22C55E, v -> accept()),
            new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        );
        LinearLayout.LayoutParams buttonsParams = params(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0);
        buttonsParams.bottomMargin = dp(56);
        column.addView(buttons, buttonsParams);
        return root;
    }

    private View button(String label, String description, int icon, int color, View.OnClickListener onClick) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);

        FrameLayout circle = new FrameLayout(this);
        circle.setBackground(new RippleDrawable(ColorStateList.valueOf(0x55FFFFFF), oval(color), null));
        circle.setClickable(true);
        circle.setFocusable(true);
        circle.setContentDescription(description);
        circle.setOnClickListener(v -> {
            try {
                onClick.onClick(v);
            } catch (Throwable e) {
                Log.e(VerdaPush.TAG, "call button", e);
                finish();
            }
        });
        circle.setElevation(dp(6));
        ImageView image = new ImageView(this);
        image.setImageResource(icon);
        circle.addView(image, new FrameLayout.LayoutParams(dp(34), dp(34), Gravity.CENTER));
        box.addView(circle, new LinearLayout.LayoutParams(dp(76), dp(76)));

        TextView caption = text(label, 15, Color.WHITE, false);
        LinearLayout.LayoutParams captionParams = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        captionParams.topMargin = dp(12);
        box.addView(caption, captionParams);
        return box;
    }

    private Animator pulse(View ring) {
        AnimatorSet set = new AnimatorSet();
        ObjectAnimator x = ObjectAnimator.ofFloat(ring, View.SCALE_X, 1f, 1.62f);
        ObjectAnimator y = ObjectAnimator.ofFloat(ring, View.SCALE_Y, 1f, 1.62f);
        ObjectAnimator fade = ObjectAnimator.ofFloat(ring, View.ALPHA, 1f, 0f);
        for (ObjectAnimator a : new ObjectAnimator[] { x, y, fade }) {
            a.setRepeatCount(ValueAnimator.INFINITE);
            a.setDuration(1600);
        }
        set.playTogether(x, y, fade);
        set.start();
        return set;
    }
}
