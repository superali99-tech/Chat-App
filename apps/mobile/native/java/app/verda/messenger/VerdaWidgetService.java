package app.verda.messenger;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
import org.json.JSONArray;
import org.json.JSONObject;

/** The rows of the widget's list: the latest chats, or the latest calls. */
public class VerdaWidgetService extends RemoteViewsService {

    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Rows(getApplicationContext(), intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID));
    }

    static final class Rows implements RemoteViewsFactory {

        private final Context context;
        private final int widgetId;
        private JSONArray items = new JSONArray();
        private boolean calls;
        private String yesterday = "Gestern";

        Rows(Context context, int widgetId) {
            this.context = context;
            this.widgetId = widgetId;
        }

        @Override
        public void onCreate() {}

        @Override
        public void onDestroy() {}

        @Override
        public void onDataSetChanged() {
            JSONObject data = WidgetData.load(context);
            calls = "calls".equals(WidgetData.mode(context, widgetId));
            yesterday = WidgetData.label(data, "yesterday", "Gestern");
            JSONArray list = data != null && "ready".equals(data.optString("state")) ? data.optJSONArray(calls ? "calls" : "chats") : null;
            items = list != null ? list : new JSONArray();
        }

        @Override
        public int getCount() {
            return Math.min(items.length(), 20);
        }

        @Override
        public RemoteViews getViewAt(int position) {
            RemoteViews row = new RemoteViews(context.getPackageName(), calls ? R.layout.widget_item_call : R.layout.widget_item_chat);
            JSONObject item = items.optJSONObject(position);
            if (item == null) return row;
            int brand = context.getColor(R.color.widget_brand);
            row.setImageViewBitmap(R.id.item_avatar, WidgetData.avatar(context, item.optString("initials"), WidgetData.color(item.optString("color"), brand)));
            row.setTextViewText(R.id.item_name, item.optString("name"));
            row.setTextViewText(R.id.item_text, item.optString("text"));
            row.setTextViewText(R.id.item_time, WidgetData.time(context, item.optLong("ts"), yesterday));
            if (calls) {
                String dir = item.optString("dir");
                boolean missed = "missed".equals(dir);
                row.setImageViewResource(R.id.item_dir, missed ? R.drawable.widget_call_missed : "out".equals(dir) ? R.drawable.widget_call_out : R.drawable.widget_call_in);
                row.setTextColor(R.id.item_name, context.getColor(missed ? R.color.widget_missed : R.color.widget_text));
            } else {
                int unread = item.optInt("unread");
                boolean muted = item.optBoolean("muted");
                row.setViewVisibility(R.id.item_badge, unread > 0 ? View.VISIBLE : View.GONE);
                row.setTextViewText(R.id.item_badge, unread > 99 ? "99+" : String.valueOf(unread));
                row.setInt(R.id.item_badge, "setBackgroundResource", muted ? R.drawable.widget_badge_muted : R.drawable.widget_badge);
                row.setTextColor(R.id.item_time, unread > 0 && !muted ? brand : context.getColor(R.color.widget_text_3));
                row.setTextColor(R.id.item_text, context.getColor(unread > 0 ? R.color.widget_text : R.color.widget_text_2));
            }
            row.setOnClickFillInIntent(R.id.item_root, new Intent().setData(Uri.parse("verda://open" + item.optString("path", "/"))));
            return row;
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 2;
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public boolean hasStableIds() {
            return false;
        }
    }
}
