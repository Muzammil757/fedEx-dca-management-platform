import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { paymentRecords, type NewPaymentRecord } from "@/lib/db/schema";
import type { Scope } from "./scope";
import type { Executor } from "./types";

export async function listPayments(scope: Scope, caseId: string) {
  return db.query.paymentRecords.findMany({
    where: and(eq(paymentRecords.caseId, caseId), scope.payments()),
    with: {
      recordedByUser: { columns: { id: true, name: true, role: true } },
    },
    orderBy: [desc(paymentRecords.paymentDate)],
  });
}

// The service locks the parent case through the scope before inserting.
export async function insertPayment(values: NewPaymentRecord, executor: Executor = db) {
  const [created] = await executor.insert(paymentRecords).values(values).returning();
  return created;
}
