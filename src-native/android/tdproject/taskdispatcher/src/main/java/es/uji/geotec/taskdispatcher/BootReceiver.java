package es.uji.geotec.taskdispatcher;

import android.annotation.SuppressLint;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

import es.uji.geotec.taskdispatcher.common.ReceiverActivationCache;

public class BootReceiver extends BroadcastReceiver {

    private static final String TAG = "BootReceiver";
    private static final String ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED =
            "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED";

    @SuppressLint("StaticFieldLeak")
    private static ReceiverActivationCache activationCache;
    private static BootReceiverDelegate delegate;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) {
            return;
        }

        String action = intent.getAction();
        boolean isSupportedAction =
                Intent.ACTION_BOOT_COMPLETED.equalsIgnoreCase(action)
                        || ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED.equalsIgnoreCase(action);
        if (!isSupportedAction) {
            return;
        }

        Log.d(TAG, "Native boot/permission event received (" + action + ")! Wait for it...");
        if (delegate != null) {
            delegate.onReceive(context, intent);
        } else {
            Log.w(TAG, "Receiver delegate was not set! Caching method call...");
            activationCache = new ReceiverActivationCache(context, intent);
        }
    }

    public static void setBootReceiverDelegate(BootReceiverDelegate bootReceiverDelegate) {
        delegate = bootReceiverDelegate;
        if (delegate != null && activationCache != null) {
            delegate.onReceive(activationCache.getContext(), activationCache.getIntent());
            activationCache = null;
        }
    }

}
