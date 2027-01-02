package com.ozzyl.school.staff;

import android.app.Activity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Lightweight Android Screen Pinning (Lock Task) plugin for dedicated school gate scanner phones.
 */
@CapacitorPlugin(name = "KioskLock")
public class KioskLockPlugin extends Plugin {

    @PluginMethod
    public void startLockTask(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                activity.startLockTask();
                JSObject result = new JSObject();
                result.put("locked", true);
                call.resolve(result);
            } catch (Exception ex) {
                call.reject("Unable to start kiosk lock task", ex);
            }
        });
    }

    @PluginMethod
    public void stopLockTask(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                activity.stopLockTask();
                JSObject result = new JSObject();
                result.put("locked", false);
                call.resolve(result);
            } catch (Exception ex) {
                call.reject("Unable to stop kiosk lock task", ex);
            }
        });
    }
}
