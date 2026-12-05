package app.verda.messenger;

import android.app.Application;
import android.util.Log;

/** Starts Firebase with the server's project before a push arrives while the app is closed (see VerdaPush). */
public class VerdaApplication extends Application {

    @Override
    public void onCreate() {
        super.onCreate();
        try {
            VerdaPush.startFirebase(this);
        } catch (Throwable e) {
            // without Firebase the app works as before, only without pushes while it is closed
            Log.w(VerdaPush.TAG, "Firebase", e);
        }
    }
}
