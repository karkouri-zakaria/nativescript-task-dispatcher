import { createLibComponentIntent } from "../../intent-tools.android";
import { now } from "../../../../utils/time";
import { ForegroundServiceType } from "../../../task";

export function createAppLaunchIntent(appContext: android.content.Context) {
  const packageManager = appContext.getPackageManager();
  const launchIntent = packageManager
    ? packageManager.getLaunchIntentForPackage(appContext.getPackageName())
    : null;
  if (launchIntent) {
    return launchIntent;
  }

  return createLibComponentIntent(appContext, {
    pathPrefix: "com.tns",
    relativeClassPath: ".NativeScriptActivity",
  });
}

export function createAlarmReceiverIntent(appContext: android.content.Context) {
  return createLibComponentIntent(appContext, {
    relativeClassPath: ".alarms.AlarmReceiver",
  });
}

export function createWatchdogReceiverIntent(
  appContext: android.content.Context
) {
  return createLibComponentIntent(appContext, {
    relativeClassPath: ".alarms.WatchdogReceiver",
  });
}

export function createSavingsDeactivationIntent(appPackage: string) {
  return new android.content.Intent(
    android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
    android.net.Uri.parse(`package:${appPackage}`)
  );
}

export function createScheduleExactAlarmPermRequestIntent(appPackage: string) {
  return new android.content.Intent(
    android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
    android.net.Uri.parse(`package:${appPackage}`)
  );
}

const ARS_RUN_IN_FOREGROUND = "foreground";
const ARS_TIME_OFFSET = "time-offset";
const ARS_INVOCATION_TIME = "invocation-time";
const ARS_FGS_TYPES = "fgs-types";

export interface AlarmRunnerParams {
  runInForeground: boolean;
  timeOffset: number;
  invocationTime: number;
  foregroundServiceTypes?: Array<ForegroundServiceType>;
}

export function createAlarmRunnerServiceIntent(
  appContext: android.content.Context,
  params: AlarmRunnerParams
) {
  const intent = createLibComponentIntent(appContext, {
    relativeClassPath: ".alarms.AlarmRunnerService",
  });
  intent.putExtra(ARS_RUN_IN_FOREGROUND, params.runInForeground);
  intent.putExtra(ARS_TIME_OFFSET, params.timeOffset);
  intent.putExtra(ARS_INVOCATION_TIME, params.invocationTime);
  if (params.foregroundServiceTypes && params.foregroundServiceTypes.length > 0) {
    intent.putExtra(ARS_FGS_TYPES, params.foregroundServiceTypes.join(","));
  }

  return intent;
}

export function unpackAlarmRunnerServiceIntent(
  intent: android.content.Intent
): AlarmRunnerParams {
  if (!intent) {
    return null;
  }

  const rawTypes = intent.getStringExtra(ARS_FGS_TYPES);
  const foregroundServiceTypes = rawTypes
    ? (rawTypes
        .split(",")
        .filter((t) => t.length > 0) as Array<ForegroundServiceType>)
    : [];

  return {
    runInForeground: intent.getBooleanExtra(ARS_RUN_IN_FOREGROUND, false),
    timeOffset: intent.getIntExtra(ARS_TIME_OFFSET, 0),
    invocationTime: intent.getLongExtra(ARS_INVOCATION_TIME, now()),
    foregroundServiceTypes,
  };
}
