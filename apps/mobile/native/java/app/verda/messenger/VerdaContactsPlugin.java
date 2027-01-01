package app.verda.messenger;

import android.Manifest;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

/**
 * The phone's address book, to show which contacts use Verda. Asks for reading only: Verda never changes contacts.
 * (A permission named here must also be in the manifest, see scripts/android.mjs: otherwise Android never grants it,
 * and the whole alias counts as blocked although the person allowed it.)
 */
@CapacitorPlugin(name = "VerdaContacts", permissions = { @Permission(strings = { Manifest.permission.READ_CONTACTS }, alias = "contacts") })
public class VerdaContactsPlugin extends Plugin {

    /** Every phone number in the address book: { contacts: [{ name, phone }] } */
    @PluginMethod
    public void read(PluginCall call) {
        if (getPermissionState("contacts") != PermissionState.GRANTED) {
            call.reject("Der Zugriff auf Kontakte ist nicht erlaubt.");
            return;
        }
        // a large address book takes a moment: not on the thread the other plugins answer on
        new Thread(
            () -> {
                JSArray contacts = new JSArray();
                String[] columns = { Phone.DISPLAY_NAME_PRIMARY, Phone.NUMBER };
                try (Cursor c = getContext().getContentResolver().query(Phone.CONTENT_URI, columns, null, null, null)) {
                    while (c != null && c.moveToNext()) {
                        String phone = c.getString(1);
                        if (phone == null || phone.trim().isEmpty()) continue;
                        String name = c.getString(0);
                        JSObject contact = new JSObject();
                        contact.put("name", name == null ? "" : name);
                        contact.put("phone", phone);
                        contacts.put(contact);
                    }
                } catch (RuntimeException e) {
                    call.reject("Die Kontakte konnten nicht gelesen werden.", e);
                    return;
                }
                JSObject result = new JSObject();
                result.put("contacts", contacts);
                call.resolve(result);
            },
            "verda-contacts"
        ).start();
    }

    /** Verda's page in the Android settings, where a blocked permission can be allowed again. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        try {
            Uri app = Uri.parse("package:" + getContext().getPackageName());
            getContext().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("Einstellungen nicht gefunden", e);
        }
    }
}
