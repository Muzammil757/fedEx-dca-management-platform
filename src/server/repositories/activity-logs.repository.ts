import { db } from "@/lib/db";
import { activityLogs, type NewActivityLog } from "@/lib/db/schema";
import type { Executor } from "./types";

export async function insertActivityLog(
  values: NewActivityLog,
  executor: Executor = db
) {
  await executor.insert(activityLogs).values(values);
}
