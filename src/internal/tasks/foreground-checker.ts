import { ForegroundServiceType, Task } from "./task";
import { getTask } from "./provider";
import { GraphTask, taskGraphBrowser, TaskGraphBrowser } from "./graph/browser";

type TaskProvider = (taskName: string) => Task;

export class ForegroundChecker {
  constructor(
    private taskProvider: TaskProvider = getTask,
    private graphBrowser: TaskGraphBrowser = taskGraphBrowser
  ) {}

  requiresForegroundThroughChain(taskName: string): boolean {
    const task = this.taskProvider(taskName);
    if (!task.runsInBackground()) {
      return true;
    }
    for (const outputEvent of task.outputEventNames) {
      const requiresForeground = this.graphBrowser.anyFrom(
        outputEvent,
        (childTask) => !childTask.instance.runsInBackground()
      );
      if (requiresForeground) {
        return true;
      }
    }
    return false;
  }

  foregroundServiceTypesThroughChain(
    taskName: string
  ): Set<ForegroundServiceType> {
    const types = new Set<ForegroundServiceType>();
    const task = this.taskProvider(taskName);
    this.collectTypes(task, types);

    for (const outputEvent of task.outputEventNames) {
      const children = this.graphBrowser.walkFrom(outputEvent);
      this.collectFromGraphTasks(children, types);
    }

    return types;
  }

  private collectFromGraphTasks(
    graphTasks: Array<GraphTask>,
    types: Set<ForegroundServiceType>
  ): void {
    for (const graphTask of graphTasks) {
      const task = this.taskProvider(graphTask.name);
      this.collectTypes(task, types);
      for (const output of graphTask.outputs) {
        this.collectFromGraphTasks(output.tasks, types);
      }
    }
  }

  private collectTypes(task: Task, types: Set<ForegroundServiceType>): void {
    if (!task || !task.foregroundServiceTypes) {
      return;
    }
    for (const fgsType of task.foregroundServiceTypes) {
      types.add(fgsType);
    }
  }
}
