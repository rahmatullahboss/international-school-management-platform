package com.ozzyl.school.staff;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(KioskLockPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
