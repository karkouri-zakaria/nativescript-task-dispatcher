import { PlannedTask, PlanningType } from "../tasks/planner/planned-task";
import { RunnableTask } from "../tasks/runnable-task";
import {
  Collection,
  CouchBase,
  MutableDocument,
  QueryBuilder,
  QueryLogicalOperator,
  QueryMeta,
  QueryWhereItem,
} from "@triniwiz/nativescript-couchbase";
import { now } from "../utils/time";

const DB_NAME = "task-dispatcher";
const DOC_TYPE = "planned-task";

export interface PlannedTasksStore {
  insert(plannedTask: PlannedTask): Promise<void>;
  delete(taskId: string): Promise<void>;
  get(task: RunnableTask | string): Promise<PlannedTask>;
  getAllSortedByNextRun(
    planningType: PlanningType
  ): Promise<Array<PlannedTask>>;
  getAllCancelEvents(): Promise<Array<string>>;
  getAllFilteredByCancelEvent(cancelEvent: string): Promise<Array<PlannedTask>>;
  increaseErrorCount(taskId: string): Promise<void>;
  increaseTimeoutCount(taskId: string): Promise<void>;
  updateLastRun(taskId: string, timestamp: number): Promise<void>;
}

class PlannedTaskDBStore implements PlannedTasksStore {
  private readonly database: CouchBase;
  private readonly collection: Collection;

  constructor() {
    this.database = new CouchBase(DB_NAME);
    this.collection = this.database.defaultCollection;
  }

  async insert(plannedTask: PlannedTask): Promise<void> {
    const runnableTask = runnableTaskFrom(plannedTask);

    const possibleTask = await this.get(runnableTask);
    if (possibleTask) {
      throw new PlannedTaskAlreadyExistsError(plannedTask);
    }

    const doc = documentFrom(plannedTask);
    this.collection.save(new MutableDocument(plannedTask.id, doc));
  }

  async delete(taskId: string): Promise<void> {
    const doc = this.collection.getDocument(taskId);
    if (doc) {
      this.collection.delete(doc);
    }
  }

  async get(task: string | RunnableTask): Promise<PlannedTask> {
    if (typeof task === "string") {
      const doc = this.collection.getDocument(task);
      return doc ? plannedTaskFrom({ ...doc.toJSON(), id: doc.id }) : null;
    }

    const { name, startAt, interval, recurrent } = task;
    const docs = this.runQuery([QueryMeta.ALL, QueryMeta.ID], [
      { property: "name", comparison: "equalTo", value: name },
      {
        logical: QueryLogicalOperator.AND,
        property: "startAt",
        comparison: "equalTo",
        value: startAt,
      },
      {
        logical: QueryLogicalOperator.AND,
        property: "interval",
        comparison: "equalTo",
        value: interval,
      },
      {
        logical: QueryLogicalOperator.AND,
        property: "recurrent",
        comparison: "equalTo",
        value: recurrent,
      },
    ]);

    if (docs.length === 0) {
      return null;
    }

    const params = JSON.stringify(task.params);
    for (const doc of docs) {
      if (params === JSON.stringify(doc.params)) {
        return plannedTaskFrom(doc);
      }
    }
    return null;
  }

  async getAllSortedByNextRun(
    planningType?: PlanningType
  ): Promise<Array<PlannedTask>> {
    const where: Array<QueryWhereItem> | undefined = planningType
      ? [
          {
            property: "planningType",
            comparison: "equalTo",
            value: planningType,
          },
        ]
      : undefined;

    const docs = this.runQuery([QueryMeta.ALL, QueryMeta.ID], where);
    const plannedTasks = docs.map((doc) => plannedTaskFrom(doc));
    const currentMillis = now();

    return plannedTasks.sort(
      (t1, t2) => t1.nextRun(currentMillis) - t2.nextRun(currentMillis)
    );
  }

  async getAllCancelEvents(): Promise<Array<string>> {
    const docs = this.runQuery(["cancelEvent"]);

    const cancelEvents = docs.map((doc) => doc.cancelEvent);
    const cancelEventSet = new Set<string>(cancelEvents);
    return [...cancelEventSet];
  }

  async getAllFilteredByCancelEvent(
    cancelEvent: string
  ): Promise<Array<PlannedTask>> {
    const docs = this.runQuery([QueryMeta.ALL, QueryMeta.ID], [
      { property: "cancelEvent", comparison: "equalTo", value: cancelEvent },
    ]);

    return docs.map((doc) => plannedTaskFrom(doc));
  }

  async increaseErrorCount(taskId: string): Promise<void> {
    const doc = this.collection.getDocument(taskId);
    if (!doc) {
      throw new Error(`Task not found: ${taskId}`);
    }
    const currentCount = doc.toJSON().errorCount ?? 0;
    const mutable = doc.toMutable();
    mutable.setLong("errorCount", currentCount + 1);
    this.collection.save(mutable);
  }

  async increaseTimeoutCount(taskId: string): Promise<void> {
    const doc = this.collection.getDocument(taskId);
    if (!doc) {
      throw new Error(`Task not found: ${taskId}`);
    }
    const currentCount = doc.toJSON().timeoutCount ?? 0;
    const mutable = doc.toMutable();
    mutable.setLong("timeoutCount", currentCount + 1);
    this.collection.save(mutable);
  }

  async updateLastRun(taskId: string, timestamp: number): Promise<void> {
    const doc = this.collection.getDocument(taskId);
    if (!doc) {
      throw new Error(`Task not found: ${taskId}`);
    }
    const mutable = doc.toMutable();
    mutable.setLong("lastRun", timestamp);
    this.collection.save(mutable);
  }

  deleteAll(): Promise<void> {
    return new Promise((resolve) => {
      const docs = this.runQuery([QueryMeta.ID]);
      this.database.inBatch(() => {
        for (const doc of docs) {
          if (doc && doc.id) {
            const existing = this.collection.getDocument(doc.id);
            if (existing) {
              this.collection.delete(existing);
            }
          }
        }
      });
      resolve();
    });
  }

  private runQuery(
    select: Array<string>,
    where?: Array<QueryWhereItem>
  ): Array<any> {
    const builder = new QueryBuilder()
      .setSelect(select)
      .setFrom(this.collection);
    if (where && where.length > 0) {
      builder.setWhere(where);
    }
    const rows = builder.build().execute().toJSON();
    const collectionName = this.collection.name;
    return rows.map((row) => normalizeQueryDoc(row, collectionName));
  }
}

function normalizeQueryDoc(row: any, collectionName: string): any {
  if (
    row &&
    collectionName &&
    typeof row[collectionName] === "object" &&
    row[collectionName] !== null
  ) {
    return {
      ...row[collectionName],
      id: row.id ?? row[collectionName].id,
    };
  }
  return row;
}

function runnableTaskFrom(plannedTask: PlannedTask): RunnableTask {
  const { name, startAt, interval, recurrent, params, cancelEvent } =
    plannedTask;

  return {
    name,
    startAt,
    interval,
    recurrent,
    params,
    cancelEvent,
  };
}

function documentFrom(plannedTask: PlannedTask): any {
  const runnableTask = runnableTaskFrom(plannedTask);
  const {
    planningType,
    schedulerType,
    createdAt,
    lastRun,
    errorCount,
    timeoutCount,
  } = plannedTask;

  return {
    docType: DOC_TYPE,
    ...runnableTask,
    planningType,
    schedulerType,
    createdAt,
    lastRun,
    errorCount,
    timeoutCount,
  };
}

function plannedTaskFrom(doc: any) {
  return new PlannedTask(
    doc.planningType,
    doc.schedulerType,
    {
      name: doc.name,
      startAt: doc.startAt,
      interval: doc.interval,
      recurrent: doc.recurrent,
      params: doc.params,
      cancelEvent: doc.cancelEvent,
    },
    doc.id,
    doc.createdAt,
    doc.lastRun,
    doc.errorCount,
    doc.timeoutCount
  );
}

export const plannedTasksDB = new PlannedTaskDBStore();

export class PlannedTaskAlreadyExistsError extends Error {
  constructor({ name, startAt, interval, recurrent }: PlannedTask) {
    super(
      `Already stored: {name=${name}, startAt=${startAt}, interval=${interval}, recurrent=${recurrent}}`
    );
  }
}
