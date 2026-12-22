package es.uji.geotec.taskdispatcher.common;

import android.app.Notification;
import android.app.Service;

import androidx.core.app.ServiceCompat;

public final class ForegroundServiceCompat {

    private ForegroundServiceCompat() {
    }

    public static void startForeground(
            Service service,
            int notificationId,
            Notification notification,
            int foregroundServiceType
    ) {
        ServiceCompat.startForeground(service, notificationId, notification, foregroundServiceType);
    }

    public static void stopForeground(Service service, boolean removeNotification) {
        int flags = removeNotification
                ? ServiceCompat.STOP_FOREGROUND_REMOVE
                : ServiceCompat.STOP_FOREGROUND_DETACH;
        ServiceCompat.stopForeground(service, flags);
    }
}
