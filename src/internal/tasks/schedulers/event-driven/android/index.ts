import { Utils } from "@nativescript/core";

import { TaskChainLauncher } from "..";
import { EventData } from "../../../../events";
import { getLogger } from "../../../../utils/logger";
import { createTaskChainRunnerServiceIntent } from "./intents.android";

export class AndroidTaskChainLauncher implements TaskChainLauncher {
  launch(launchEvent: string, eventData?: EventData, eventId?: string): void {
    const context = Utils.android.getApplicationContext();
    const startTaskChainRunnerService = createTaskChainRunnerServiceIntent(
      context,
      {
        launchEvent,
        eventData,
        eventId,
      }
    );

    try {
      context.startService(startTaskChainRunnerService);
    } catch (err) {
      getLogger("AndroidTaskChainLauncher").error(
        `Failed to start TaskChainRunnerService for event "${launchEvent}" (background start may be restricted on Android 12+): ${err}`
      );
    }
  }
}

let _androidTaskChainLauncher: AndroidTaskChainLauncher;
export function getAndroidTaskChainLauncher(): AndroidTaskChainLauncher {
  if (!_androidTaskChainLauncher) {
    _androidTaskChainLauncher = new AndroidTaskChainLauncher();
  }
  return _androidTaskChainLauncher;
}
