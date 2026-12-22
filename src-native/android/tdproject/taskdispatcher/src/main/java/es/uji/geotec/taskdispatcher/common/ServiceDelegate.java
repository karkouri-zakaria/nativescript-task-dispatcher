package es.uji.geotec.taskdispatcher.common;

import android.app.Service;
import android.content.Intent;

public interface ServiceDelegate {
    void onCreate(Service nativeService);
    int onStartCommand(Intent intent, int flags, int startId);
    void onDestroy();
    default void onTimeout(int startId, int fgsType) {
        // Optional override for Android 14+ (API 34+) foreground service timeouts
    }
}
