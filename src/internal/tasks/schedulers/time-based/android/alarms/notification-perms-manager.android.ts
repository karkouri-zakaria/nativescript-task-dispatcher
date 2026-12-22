import {
  AndroidActivityRequestPermissionsEventData,
  AndroidApplication,
  Application,
  Utils,
} from "@nativescript/core";
import { getLogger, Logger } from "../../../../../utils/logger";

const POST_NOTIFICATIONS_PERMISSION = "android.permission.POST_NOTIFICATIONS";
const REQUEST_CODE_POST_NOTIFICATIONS = 9471;

export class NotificationPermsManager {
  private logger: Logger;
  private askedOnce = false;

  constructor(
    private contextGetter: () => android.content.Context = () =>
      Utils.android.getApplicationContext(),
    private sdkVersion = android.os.Build.VERSION.SDK_INT,
    private activityGetter: () => android.app.Activity = () =>
      Application.android.foregroundActivity
  ) {
    this.logger = getLogger("NotificationPermsManager");
  }

  isGranted(): boolean {
    if (this.sdkVersion < 33) {
      return true;
    }

    const context = this.contextGetter();
    const status = androidx.core.content.ContextCompat.checkSelfPermission(
      context,
      POST_NOTIFICATIONS_PERMISSION
    );
    return status === android.content.pm.PackageManager.PERMISSION_GRANTED;
  }

  async request(): Promise<void> {
    if (this.askedOnce || this.isGranted()) {
      return;
    }

    const visibleActivity = this.activityGetter();
    if (!visibleActivity) {
      this.logger.warn(
        "POST_NOTIFICATIONS permission can not be asked in background"
      );
      return;
    }
    this.askedOnce = true;

    const permissionResult = waitForPermissionResult(
      REQUEST_CODE_POST_NOTIFICATIONS
    );

    const permissions = Array.create(java.lang.String, 1);
    permissions[0] = POST_NOTIFICATIONS_PERMISSION;
    androidx.core.app.ActivityCompat.requestPermissions(
      visibleActivity,
      permissions,
      REQUEST_CODE_POST_NOTIFICATIONS
    );

    await permissionResult;

    if (!this.isGranted()) {
      this.logger.warn(
        "POST_NOTIFICATIONS permission was not granted; foreground service notifications may not be visible on Android 13+."
      );
    }
  }
}

function waitForPermissionResult(requestCode: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const handler = (args: AndroidActivityRequestPermissionsEventData) => {
      if (args.requestCode !== requestCode) {
        return;
      }
      Application.android.off(
        AndroidApplication.activityRequestPermissionsEvent,
        handler
      );
      resolve();
    };

    Application.android.on(
      AndroidApplication.activityRequestPermissionsEvent,
      handler
    );
  });
}

let notificationPermsManager: NotificationPermsManager;
export function getNotificationPermsManager(): NotificationPermsManager {
  if (!notificationPermsManager) {
    notificationPermsManager = new NotificationPermsManager();
  }
  return notificationPermsManager;
}
