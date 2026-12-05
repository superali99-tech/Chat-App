package app.verda.messenger;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.util.Log;

/** "Ablehnen" on the ringing notification: stops the ringing and declines the call through the server. */
public class CallActionReceiver extends BroadcastReceiver {

    static final String DECLINE = "app.verda.messenger.DECLINE_CALL";

    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            Bundle call = intent.getExtras();
            if (!DECLINE.equals(intent.getAction()) || call == null) return;
            VerdaPush.cancelCall(context, call.getString("callId"));
            Context app = context.getApplicationContext();
            PendingResult pending = goAsync();
            new Thread(
                () -> {
                    try {
                        VerdaPush.postDecline(app, call);
                    } finally {
                        if (pending != null) pending.finish();
                    }
                },
                "verda-decline"
            ).start();
        } catch (Throwable e) {
            Log.e(VerdaPush.TAG, "decline", e);
        }
    }
}
