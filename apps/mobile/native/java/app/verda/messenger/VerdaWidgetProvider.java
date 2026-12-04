package app.verda.messenger;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONObject;

/** The Verda widget: unread chats in the header, a switch between chats and calls, and the list. */
public class VerdaWidgetProvider extends AppWidgetProvider {

    static final String ACTION_MODE = "app.verda.messenger.WIDGET_MODE";
    static final String EXTRA_MODE = "mode";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) render(context, manager, id);
        manager.notifyAppWidgetViewDataChanged(ids, R.id.widget_list);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (!ACTION_MODE.equals(intent.getAction())) return;
        int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        String mode = intent.getStringExtra(EXTRA_MODE);
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID || mode == null) return;
        WidgetData.setMode(context, id, "calls".equals(mode) ? "calls" : "chats");
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        render(context, manager, id);
        manager.notifyAppWidgetViewDataChanged(id, R.id.widget_list);
    }

    @Override
    public void onDeleted(Context context, int[] ids) {
        for (int id : ids) WidgetData.forget(context, id);
    }

    /** New data from the app: draw every Verda widget again. */
    static void refreshAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, VerdaWidgetProvider.class));
        if (ids == null || ids.length == 0) return;
        for (int id : ids) render(context, manager, id);
        manager.notifyAppWidgetViewDataChanged(ids, R.id.widget_list);
    }

    static void render(Context context, AppWidgetManager manager, int id) {
        JSONObject data = WidgetData.load(context);
        String state = data != null ? data.optString("state", "signedOut") : "signedOut";
        boolean ready = "ready".equals(state);
        boolean calls = "calls".equals(WidgetData.mode(context, id));
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_verda);

        int unread = ready ? data.optInt("unread") : 0;
        views.setViewVisibility(R.id.widget_unread, unread > 0 ? View.VISIBLE : View.GONE);
        views.setTextViewText(R.id.widget_unread, unread > 99 ? "99+" : String.valueOf(unread));

        views.setTextViewText(R.id.widget_tab_chats, WidgetData.label(data, "chats", "Chats"));
        views.setTextViewText(R.id.widget_tab_calls, WidgetData.label(data, "calls", "Anrufe"));
        views.setInt(R.id.widget_tab_chats, "setBackgroundResource", calls ? R.drawable.widget_tab_off : R.drawable.widget_tab_on);
        views.setInt(R.id.widget_tab_calls, "setBackgroundResource", calls ? R.drawable.widget_tab_on : R.drawable.widget_tab_off);
        views.setTextColor(R.id.widget_tab_chats, calls ? context.getColor(R.color.widget_text_2) : Color.WHITE);
        views.setTextColor(R.id.widget_tab_calls, calls ? Color.WHITE : context.getColor(R.color.widget_text_2));
        views.setOnClickPendingIntent(R.id.widget_tab_chats, modeIntent(context, id, "chats"));
        views.setOnClickPendingIntent(R.id.widget_tab_calls, modeIntent(context, id, "calls"));
        views.setOnClickPendingIntent(R.id.widget_title, open(context, calls ? "/calls" : "/", id * 10 + 1));

        Intent adapter = new Intent(context, VerdaWidgetService.class);
        adapter.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        adapter.setData(Uri.parse(adapter.toUri(Intent.URI_INTENT_SCHEME)));
        views.setRemoteAdapter(R.id.widget_list, adapter);
        views.setEmptyView(R.id.widget_list, R.id.widget_empty);
        String empty;
        if ("locked".equals(state)) empty = WidgetData.label(data, "locked", "Verda ist gesperrt.");
        else if (!ready) empty = WidgetData.label(data, "signedOut", "Tippe hier, um Verda zu öffnen.");
        else if (calls) empty = WidgetData.label(data, "emptyCalls", "Noch keine Anrufe.");
        else empty = WidgetData.label(data, "emptyChats", "Noch keine Chats.");
        views.setTextViewText(R.id.widget_empty, empty);
        views.setOnClickPendingIntent(R.id.widget_empty, open(context, calls ? "/calls" : "/", id * 10 + 2));

        // tapping an entry opens it: each row adds its address to this intent
        Intent template = new Intent(context, MainActivity.class).setAction(Intent.ACTION_VIEW);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
        views.setPendingIntentTemplate(R.id.widget_list, PendingIntent.getActivity(context, id * 10 + 3, template, flags));

        manager.updateAppWidget(id, views);
    }

    private static PendingIntent open(Context context, String path, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse("verda://open" + path));
        return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent modeIntent(Context context, int id, String mode) {
        Intent intent = new Intent(context, VerdaWidgetProvider.class)
            .setAction(ACTION_MODE)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
            .putExtra(EXTRA_MODE, mode);
        int requestCode = id * 10 + ("calls".equals(mode) ? 5 : 4);
        return PendingIntent.getBroadcast(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
