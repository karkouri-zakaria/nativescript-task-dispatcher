import { Utils } from "@nativescript/core";
import { unpackAlarmRunnerServiceIntent } from "../../intents.android";
import {
  AndroidNotification,
  createNotification,
  setupNotificationChannels,
} from "../../notification-manager.android";
import {
  plannedTasksDB,
  PlannedTasksStore,
} from "../../../../../../persistence/planned-tasks-store";
import { BatchTaskRunner } from "../../../../../runners/batch-task-runner";
import {
  DispatchableEvent,
  TaskDispatcherEvent,
  emit,
  createEvent,
} from "../../../../../../events";
import { TaskManager } from "../../../../../manager";
import { PlanningType } from "../../../../../planner/planned-task";
import { Logger, getLogger } from "../../../../../../utils/logger";
import { now } from "../../../../../../utils/time";
import { ForegroundChecker } from "../../../../../foreground-checker";
import { ForegroundServiceType } from "../../../../../task";

const MIN_TIMEOUT = 60000;
const MAX_TIMEOUT = 180000;
const TIMEOUT_EVENT_OFFSET = 5000;

export class AlarmRunnerService
  implements es.uji.geotec.taskdispatcher.alarms.AlarmRunnerServiceDelegate {
  private nativeService: android.app.Service;

  private runsInForeground: boolean;
  private foregroundServiceTypes: Array<ForegroundServiceType>;
  private timeOffset: number;
  private currentTime: number;
  private currentExecutionId: string;

  private started: boolean;
  private inForeground: boolean;

  private wakeLock: android.os.PowerManager.WakeLock;
  private timeoutId: NodeJS.Timeout;
  private taskStore: PlannedTasksStore;
  private foregroundChecker: ForegroundChecker;

  private logger: Logger;

  onCreate(nativeService: android.app.Service) {
    this.nativeService = nativeService;

    this.runsInForeground = false;
    this.foregroundServiceTypes = [];
    this.timeOffset = 0;
    this.currentTime = now();
    this.currentExecutionId = null;

    this.started = false;
    this.inForeground = false;

    this.wakeLock = alarmRunnerWakeLock(nativeService);
    this.wakeLock.acquire();
    this.wakeLock.setReferenceCounted(false);

    this.taskStore = plannedTasksDB;
    this.foregroundChecker = new ForegroundChecker();

    this.logger = getLogger("AlarmRunnerService");
    this.logger.debug("onCreate called");
  }

  onStartCommand(
    intent: android.content.Intent,
    flags: number,
    startId: number
  ): number {
    this.logger.info(`Service called {flags=${flags}, startId=${startId}}`);
    const startFlag = android.app.Service.START_REDELIVER_INTENT;

    if (this.alreadyRunning(startId)) {
      return startFlag;
    }

    this.extractInvocationArguments(intent);
    if (this.runsInForeground) {
      this.runInForeground();
    }

    this.runTasks()
      .then(() => {
        this.logger.debug("Tasks finished running");
        this.gracefullyStop();
      })
      .catch((err) => {
        this.logger.error(`Error while running tasks ${err}`);
        this.gracefullyStop();
      });

    return startFlag;
  }

  onTimeout(startId: number, fgsType: number) {
    this.logger.warn(
      `OS foreground service timeout received (startId=${startId}, fgsType=${fgsType}). Stopping gracefully.`
    );
    if (this.currentExecutionId) {
      emit(
        createEvent(TaskDispatcherEvent.TaskExecutionTimedOut, {
          id: this.currentExecutionId,
        })
      );
    }
    this.gracefullyStop();
  }

  onDestroy() {
    this.logger.debug("onDestroy called");
    this.gracefullyStop();
    this.nativeService = null;
  }

  private alreadyRunning(startId: number) {
    if (startId === 1) {
      this.started = true;
      this.logger.debug("Service started");

      return false;
    }
    this.logger.warn(
      `Service already running! Dismissing call -> startId: ${startId}!`
    );
    this.nativeService.stopSelf(startId);

    return true;
  }

  private extractInvocationArguments(intent: android.content.Intent) {
    const args = unpackAlarmRunnerServiceIntent(intent);
    if (!args) {
      this.logger.warn(
        "AlarmRunnerService started with null intent; using default parameters."
      );
      this.runsInForeground = false;
      this.foregroundServiceTypes = [];
      this.timeOffset = 0;
      this.currentTime = now();
      return;
    }
    this.logger.info(
      `InvocationParams {runsInForeground=${args.runInForeground}, fgsTypes=${JSON.stringify(
        args.foregroundServiceTypes
      )}, offset=${args.timeOffset}, invocationTime=${args.invocationTime}}`
    );
    this.runsInForeground = args.runInForeground;
    this.foregroundServiceTypes = args.foregroundServiceTypes || [];
    this.timeOffset = args.timeOffset;
    this.currentTime = args.invocationTime;
  }

  private runInForeground() {
    if (this.inForeground) {
      return;
    }
    const notification = createNotification(
      this.nativeService,
      AndroidNotification.LocationUsage
    );
    const fgsTypeBitmask = resolveForegroundServiceTypeBitmask(
      this.foregroundServiceTypes
    );
    es.uji.geotec.taskdispatcher.common.ForegroundServiceCompat.startForeground(
      this.nativeService,
      AndroidNotification.LocationUsage,
      notification,
      fgsTypeBitmask
    );
    this.inForeground = true;
    this.logger.debug(
      `Running in foreground (fgsTypeBitmask=${fgsTypeBitmask})`
    );
  }

  private async runTasks() {
    const taskManager = this.createTaskManager();

    const tasksToRun = await taskManager.tasksToRun();
    const taskCount = tasksToRun.length;
    if (taskCount > 0) {
      const timeout = await this.calculateTimeout(taskManager);
      const executionStartedEvt = this.initializeExecutionWindow(timeout);

      const taskRunner = new BatchTaskRunner(this.taskStore);
      this.logger.info(`Running ${taskCount} tasks`);
      await taskRunner.run(tasksToRun, executionStartedEvt);
    } else {
      this.logger.warn("Service was called but no tasks were run!");
    }
  }

  private createTaskManager() {
    return new TaskManager(
      PlanningType.Scheduled,
      this.taskStore,
      this.foregroundChecker,
      this.timeOffset,
      this.currentTime
    );
  }

  private initializeExecutionWindow(timeout: number): DispatchableEvent {
    this.wakeLock.acquire(timeout);
    const executionTimeout = timeout - TIMEOUT_EVENT_OFFSET;
    const startEvent = createEvent(TaskDispatcherEvent.TaskExecutionStarted, {
      expirationTimestamp: this.getExpirationTimestamp(executionTimeout),
    });
    const { id } = startEvent;
    this.currentExecutionId = id;
    const timeoutEvent = createEvent(
      TaskDispatcherEvent.TaskExecutionTimedOut,
      {
        id,
      }
    );
    this.logger.info(
      `Execution will timeout in ${executionTimeout}, for tasks running with execution id: ${id}`
    );
    this.timeoutId = setTimeout(() => {
      emit(timeoutEvent);
      this.logger.warn(
        `Execution timed out for tasks running with execution id: ${id}`
      );
    }, executionTimeout);

    return startEvent;
  }

  private async calculateTimeout(taskPlanner: TaskManager) {
    const nextExecutionTime = await taskPlanner.nextInterval();

    return Math.min(Math.max(nextExecutionTime, MIN_TIMEOUT), MAX_TIMEOUT);
  }

  private getExpirationTimestamp(timeout: number): number {
    return now() + timeout;
  }

  private gracefullyStop() {
    this.moveToBackground();
    if (this.started && this.nativeService) {
      this.logger.debug("Stopping service");
      this.killWithFire();
      this.started = false;
    }
    this.currentExecutionId = null;
    if (this.timeoutId) {
      clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
    if (this.wakeLock && this.wakeLock.isHeld()) {
      this.wakeLock.release();
      this.logger.debug("Lock released");
    }
  }

  private moveToBackground() {
    if (!this.inForeground || !this.nativeService) {
      return;
    }
    es.uji.geotec.taskdispatcher.common.ForegroundServiceCompat.stopForeground(
      this.nativeService,
      true
    );
    this.inForeground = false;
    this.logger.debug("Running in background");
  }

  /**
   * WHY? Sometimes onStartCommand is not called with new startIds
   * (different from 1) when the service gets destroyed and restarted
   * this ensures the service is killed when the work is done
   */
  private killWithFire() {
    let startId = 1;
    let last = false;
    while (!last) {
      last = this.nativeService.stopSelfResult(startId);
      if (!last) {
        startId++;
      }
    }
    this.logger.info(`Done running (startId=${startId})`);
  }
}

function resolveForegroundServiceTypeBitmask(
  types: Array<ForegroundServiceType>
): number {
  if (android.os.Build.VERSION.SDK_INT < 29) {
    return 0;
  }

  const ServiceInfo = android.content.pm.ServiceInfo;
  let bitmask = 0;
  for (const type of types) {
    switch (type) {
      case "location":
        bitmask |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
        break;
      case "connectedDevice":
        bitmask |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
        break;
      case "dataSync":
        bitmask |= ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
        break;
    }
  }

  return bitmask !== 0
    ? bitmask
    : ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
}

function alarmRunnerWakeLock(
  context: android.content.Context
): android.os.PowerManager.WakeLock {
  const wakeLockName = "TaskDispatcher::AlarmRunnerWakeLock";
  const powerManager = context.getSystemService(
    android.content.Context.POWER_SERVICE
  ) as android.os.PowerManager;

  return powerManager.newWakeLock(
    android.os.PowerManager.PARTIAL_WAKE_LOCK,
    wakeLockName
  );
}

let _alarmRunnerService: AlarmRunnerService;
export function getAlarmRunnerService(): AlarmRunnerService {
  if (!_alarmRunnerService) {
    setupNotificationChannels(Utils.android.getApplicationContext());
    _alarmRunnerService = new AlarmRunnerService();
  }
  return _alarmRunnerService;
}
