package app.verda.messenger;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The web app hands the home-screen widget its latest chats and calls through this plugin. */
@CapacitorPlugin(name = "VerdaWidget")
public class VerdaWidgetPlugin extends Plugin {

    @PluginMethod
    public void update(PluginCall call) {
        String data = call.getString("data");
        if (data == null || data.length() > 512_000) {
            call.reject("invalid widget data");
            return;
        }
        WidgetData.save(getContext(), data);
        VerdaWidgetProvider.refreshAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        WidgetData.save(getContext(), null);
        VerdaWidgetProvider.refreshAll(getContext());
        call.resolve();
    }

    /** Asks the launcher to put the widget on the home screen (Android 8+, where the launcher supports it). */
    @PluginMethod
    public void pin(PluginCall call) {
        AppWidgetManager manager = AppWidgetManager.getInstance(getContext());
        boolean supported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.isRequestPinAppWidgetSupported();
        boolean requested = false;
        if (supported) {
            requested = manager.requestPinAppWidget(new ComponentName(getContext(), VerdaWidgetProvider.class), null, null);
        }
        JSObject result = new JSObject();
        result.put("supported", supported);
        result.put("requested", requested);
        call.resolve(result);
    }
}
