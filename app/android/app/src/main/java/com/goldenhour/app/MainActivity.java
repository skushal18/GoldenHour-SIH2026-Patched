package com.goldenhour.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // GoldenHour's own native check: is there a screen lock on this phone?
        registerPlugin(DeviceSecurityPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
