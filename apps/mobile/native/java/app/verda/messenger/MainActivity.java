package app.verda.messenger;

import android.content.Intent;
import android.os.Bundle;
import android.util.Log;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Verda's own plugins: the home-screen widget, pushes with the incoming call screen, and the address book
        registerPlugin(VerdaWidgetPlugin.class);
        registerPlugin(VerdaPushPlugin.class);
        registerPlugin(VerdaContactsPlugin.class);
        super.onCreate(savedInstanceState);
        onAppIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        onAppIntent(intent);
        super.onNewIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        VerdaPush.appInFront = true;
    }

    @Override
    public void onPause() {
        VerdaPush.appInFront = false;
        super.onPause();
    }

    private void onAppIntent(Intent intent) {
        try {
            VerdaPush.onAppIntent(this, intent);
        } catch (Throwable e) {
            Log.w(VerdaPush.TAG, "intent", e);
        }
    }
}
