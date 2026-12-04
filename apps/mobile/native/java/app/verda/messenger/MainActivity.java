package app.verda.messenger;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Verda's own plugin: keeps the home-screen widget up to date
        registerPlugin(VerdaWidgetPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
