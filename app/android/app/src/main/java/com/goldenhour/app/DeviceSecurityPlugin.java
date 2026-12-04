package com.goldenhour.app;

import android.app.KeyguardManager;
import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Whether this phone has a screen lock (PIN, pattern, password, or a
 * fingerprint/face unlock backed by one). Reported to the GoldenHour
 * administrator with the phone's other details; the app warns the crew
 * when there is none. It adds no step before an alert: the crew unlocks
 * the phone anyway.
 */
@CapacitorPlugin(name = "DeviceSecurity")
public class DeviceSecurityPlugin extends Plugin {
    @PluginMethod
    public void isSecure(PluginCall call) {
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        JSObject ret = new JSObject();
        ret.put("secure", km != null && km.isDeviceSecure());
        call.resolve(ret);
    }
}
