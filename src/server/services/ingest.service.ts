import { db } from "@/lib/db";
import type { Case, NewCase } from "@/lib/db/schema";
import { isOpenStatus } from "@/lib/workflow/case-workflow";
import {
  findCasesByExternalIdsForUpdate,
  insertCases,
  lockEnterpriseIngestion,
  updateCaseById,
} from "@/server/repositories/cases.repository";
import { insertImportBatch } from "@/server/repositories/import-batches.repository";
import { scoped } from "@/server/repositories/scope";
import {
  ingestAccountSchema,
  normaliseAccount,
  type IngestAccount,
} from "@/server/validation/ingest";
import type { ApiKeyActor } from "./api-keys.service";
import { recordActivity } from "./audit.service";
import { newCaseValues, resolveCustomers, type ImportRowError } from "./import.service";
import { rerankAfterCommit, scoreCasesInTx } from "./scoring.service";

export type IngestStatus = "created" | "updated" | "unchanged" | "rejected";

export type IngestResult = {
  // 0-based position in the request's accounts array.
  index: number;
  externalAccountId: string | null;
  status: IngestStatus;
  caseId?: string;
  caseNumber?: string;
  errors?: string[];
};

// The case fields an account may change once its case exists.
type UpdatableFields = Pick<Case, "originalAmount" | "overdueAmount" | "dueDate" | "notes">;
const UPDATABLE: (keyof UpdatableFields)[] = ["originalAmount", "overdueAmount", "dueDate", "notes"];

function wanted(account: IngestAccount): UpdatableFields {
  return {
    originalAmount: account.original_amount,
    overdueAmount: account.overdue_amount,
    dueDate: account.due_date ?? null,
    notes: account.notes ?? null,
  };
}

// Decimal columns read back as "1200.00"; compare amounts as numbers.
function sameValue(field: keyof UpdatableFields, a: string | null, b: string | null) {
  if (field === "originalAmount" || field === "overdueAmount") return Number(a) === Number(b);
  return (a ?? null) === (b ?? null);
}

// ============================================
// INGEST (POST /api/v1/ingest/cases): accounts pushed by an enterprise
// system with an API key. Idempotent on external_account_id: an unknown ID
// creates an unassigned case (customer matched by email, as in the CSV
// import); a known ID updates its open case, or reports it unchanged.
// Invalid accounts, duplicate IDs in the request and final cases are
// rejected with reasons; the rest go through together, in one transaction
// with the import batch (source api) and the audit rows. New and changed
// cases are scored in the transaction and re-ranked after commit, as in the
// CSV import.
// ============================================
export async function ingestCases({ key, actor }: ApiKeyActor, accounts: readonly unknown[]) {
  const results: IngestResult[] = [];
  const valid: { index: number; account: IngestAccount }[] = [];
  const seen = new Set<string>();

  accounts.forEach((raw, index) => {
    const normalised = normaliseAccount(raw);
    const rawId = (normalised as { external_account_id?: unknown } | null)?.external_account_id;
    const externalAccountId = typeof rawId === "string" ? rawId : null;
    const parsed = ingestAccountSchema.safeParse(normalised);
    if (!parsed.success) {
      results.push({
        index,
        externalAccountId,
        status: "rejected",
        errors: parsed.error.issues.map((issue) =>
          issue.path.length > 0 ? `${issue.path.join(".")} ${issue.message}` : issue.message
        ),
      });
      return;
    }
    const id = parsed.data.external_account_id;
    if (seen.has(id)) {
      results.push({ index, externalAccountId: id, status: "rejected", errors: ["external_account_id appears more than once in this request"] });
      return;
    }
    seen.add(id);
    valid.push({ index, account: parsed.data });
  });

  const scope = scoped(actor);
  const via = `via API key "${key.name}" (${key.prefix}…)`;

  const batch = await db.transaction(async (tx) => {
    await lockEnterpriseIngestion(actor.orgId, tx);
    const existing = await findCasesByExternalIdsForUpdate(scope, valid.map((v) => v.account.external_account_id), tx);
    const byExternalId = new Map(existing.map((c) => [c.externalAccountId!, c]));

    const toCreate: { index: number; account: IngestAccount }[] = [];
    const touched: string[] = [];
    for (const { index, account } of valid) {
      const externalAccountId = account.external_account_id;
      const current = byExternalId.get(externalAccountId);
      if (!current) {
        toCreate.push({ index, account });
        continue;
      }
      const ref = { index, externalAccountId, caseId: current.id, caseNumber: current.caseNumber };
      if (!isOpenStatus(current.status)) {
        results.push({ ...ref, status: "rejected", errors: [`case ${current.caseNumber} is ${current.status}; final cases are not updated`] });
        continue;
      }
      const next = wanted(account);
      if (Number(next.overdueAmount) < Number(current.paidAmount ?? 0)) {
        results.push({ ...ref, status: "rejected", errors: [`overdue_amount is below the ${current.paidAmount} already paid on case ${current.caseNumber}`] });
        continue;
      }
      const changed = UPDATABLE.filter((field) => !sameValue(field, current[field], next[field]));
      if (changed.length === 0) {
        results.push({ ...ref, status: "unchanged" });
        continue;
      }
      const set: Partial<NewCase> = { updatedAt: new Date() };
      const oldValues: Record<string, unknown> = {};
      const newValues: Record<string, unknown> = {};
      for (const field of changed) {
        Object.assign(set, { [field]: next[field] });
        oldValues[field] = current[field];
        newValues[field] = next[field];
      }
      await updateCaseById(scope, current.id, set, tx);
      await recordActivity(
        {
          user: actor,
          action: "update",
          entityType: "case",
          entityId: current.id,
          entityName: current.caseNumber,
          description: `Updated case ${current.caseNumber} (${externalAccountId}) ${via}: ${changed.join(", ")}`,
          oldValues,
          newValues: { ...newValues, externalAccountId, apiKeyId: key.id },
        },
        tx
      );
      touched.push(current.id);
      results.push({ ...ref, status: "updated" });
    }

    const now = new Date();
    const { customerIds, created: customersCreated } = await resolveCustomers(actor, toCreate.map((c) => c.account), tx);
    const inserted = await insertCases(
      toCreate.map(({ account }, i) => ({
        ...newCaseValues(actor, account, customerIds[i], now),
        externalAccountId: account.external_account_id,
      })),
      tx
    );
    toCreate.forEach(({ index, account }, i) => {
      results.push({
        index,
        externalAccountId: account.external_account_id,
        status: "created",
        caseId: inserted[i].id,
        caseNumber: inserted[i].caseNumber,
      });
    });
    touched.push(...inserted.map((c) => c.id));
    await scoreCasesInTx(actor.orgId, touched, tx);

    results.sort((a, b) => a.index - b.index);
    const count = (status: IngestStatus) => results.filter((r) => r.status === status).length;
    const summary = {
      received: accounts.length,
      created: count("created"),
      updated: count("updated"),
      unchanged: count("unchanged"),
      rejected: count("rejected"),
    };
    // Import history lists rejected accounts by their 1-based position.
    const rejected: ImportRowError[] = results
      .filter((r) => r.status === "rejected")
      .map((r) => ({
        line: r.index + 1,
        errors: r.errors!.map((e) => (r.externalAccountId ? `${r.externalAccountId}: ${e}` : e)),
      }));
    const fileName = `API key "${key.name}" (${key.prefix}…)`.slice(0, 255);
    const row = await insertImportBatch(
      {
        enterpriseOrgId: actor.orgId,
        source: "api",
        fileName,
        rowsOk: summary.created + summary.updated + summary.unchanged,
        rowsFailed: summary.rejected,
        errors: rejected,
        createdBy: actor.id,
      },
      tx
    );
    await recordActivity(
      {
        user: actor,
        action: "ingest",
        entityType: "import_batch",
        entityId: row.id,
        entityName: fileName,
        description:
          `Ingested ${summary.received} account(s) ${via}: ${summary.created} created, ` +
          `${summary.updated} updated, ${summary.unchanged} unchanged, ${summary.rejected} rejected`,
        newValues: { ...summary, customersCreated, apiKeyId: key.id },
      },
      tx
    );
    return { id: row.id, summary };
  });

  await rerankAfterCommit(actor.orgId);
  return { batchId: batch.id, summary: batch.summary, results };
}
