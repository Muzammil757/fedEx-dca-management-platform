import { db } from "@/lib/db";
import type { ImportBatch, NewCase, NewCustomer } from "@/lib/db/schema";
import { badRequest } from "@/server/errors";
import { CsvSyntaxError, parseCsv } from "@/server/import/csv";
import { insertCases } from "@/server/repositories/cases.repository";
import {
  findCustomersByEmails,
  insertCustomers,
} from "@/server/repositories/customers.repository";
import {
  insertImportBatch,
  listImportBatches,
} from "@/server/repositories/import-batches.repository";
import { scoped } from "@/server/repositories/scope";
import {
  IMPORT_COLUMNS,
  IMPORT_IGNORED_COLUMNS,
  IMPORT_MAX_ROWS,
  IMPORT_REQUIRED_COLUMNS,
  importRowSchema,
  type ImportColumn,
  type ImportRow,
} from "@/server/validation/import";
import type { Tx } from "@/server/repositories/types";
import type { AuthUser } from "./auth.service";
import { recordActivity } from "./audit.service";
import { generateCaseNumber } from "./cases.service";
import { rerankAfterCommit, scoreCasesInTx } from "./scoring.service";
import { toPersonRef } from "./mappers";

export type ImportRowError = { line: number; errors: string[] };

const normaliseHeader = (name: string) =>
  name.trim().toLowerCase().replace(/[\s-]+/g, "_");

// Header problems reject the whole file (400); row problems reject the row.
function readHeader(fields: string[]): ImportColumn[] {
  const header = fields.map(normaliseHeader);
  const unknown = header.filter((name) => !(IMPORT_COLUMNS as readonly string[]).includes(name));
  if (unknown.length > 0) {
    throw badRequest(`Unknown column(s): ${unknown.join(", ")}`, { allowed: IMPORT_COLUMNS });
  }
  const duplicate = header.filter((name, i) => header.indexOf(name) !== i);
  if (duplicate.length > 0) {
    throw badRequest(`Duplicate column(s): ${[...new Set(duplicate)].join(", ")}`);
  }
  const missing = IMPORT_REQUIRED_COLUMNS.filter((name) => !header.includes(name));
  if (missing.length > 0) {
    throw badRequest(`Missing required column(s): ${missing.join(", ")}`);
  }
  return header as ImportColumn[];
}

function validateRow(header: ImportColumn[], fields: string[]):
  | { ok: true; row: ImportRow }
  | { ok: false; errors: string[] } {
  if (fields.length !== header.length) {
    return { ok: false, errors: [`has ${fields.length} fields, expected ${header.length}`] };
  }
  const raw: Record<string, string | undefined> = {};
  header.forEach((column, i) => {
    if (column in IMPORT_IGNORED_COLUMNS) return;
    const value = fields[i].trim();
    raw[column] = value === "" ? undefined : value;
  });
  const parsed = importRowSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`),
    };
  }
  return { ok: true, row: parsed.data };
}

// ============================================
// CUSTOMERS FOR IMPORTED ROWS (CSV import and the ingestion API): each
// row's customer is matched by email within the enterprise
// (case-insensitive), otherwise created once per email, or once per row
// without an email. Returns the customer id for each row, in order.
// ============================================
export async function resolveCustomers(admin: AuthUser, rows: readonly ImportRow[], tx: Tx) {
  const emails = [...new Set(rows.map((r) => r.customer_email?.toLowerCase()).filter((e): e is string => !!e))];
  const existing = await findCustomersByEmails(scoped(admin), emails);
  const idByEmail = new Map(existing.map((c) => [c.email!.toLowerCase(), c.id]));

  const toCreate: { key: string; values: NewCustomer }[] = [];
  const seen = new Set<string>();
  const keyOf = (row: ImportRow, i: number) => row.customer_email?.toLowerCase() ?? `row:${i}`;
  rows.forEach((row, i) => {
    const key = keyOf(row, i);
    if (idByEmail.has(key) || seen.has(key)) return;
    seen.add(key);
    toCreate.push({
      key,
      values: {
        enterpriseOrgId: admin.orgId,
        name: row.customer_name,
        email: row.customer_email ?? null,
        phone: row.customer_phone ?? null,
        city: row.city ?? null,
        state: row.state ?? null,
        riskLevel: row.risk_level ?? null,
        segment: row.segment ?? "consumer",
        createdBy: admin.id,
      },
    });
  });
  const created = await insertCustomers(toCreate.map((c) => c.values), tx);
  toCreate.forEach((c, i) => idByEmail.set(c.key, created[i].id));
  return { customerIds: rows.map((row, i) => idByEmail.get(keyOf(row, i))!), created: created.length };
}

// A new, unassigned case from an imported row. Ageing and SLA are computed
// from the due date and allocation.
export function newCaseValues(admin: AuthUser, row: ImportRow, customerId: string, now: Date): NewCase {
  return {
    caseNumber: generateCaseNumber(),
    enterpriseOrgId: admin.orgId,
    customerId,
    originalAmount: row.original_amount,
    overdueAmount: row.overdue_amount,
    paidAmount: "0",
    status: "unassigned",
    statusChangedAt: now,
    dueDate: row.due_date ?? null,
    stage: "initial_contact",
    notes: row.notes ?? null,
    tags: [],
  };
}

// ============================================
// IMPORT CASES FROM CSV (admin). Valid rows are imported together in one
// transaction with the import batch and its audit row; invalid rows are
// listed in the report with their line number and reasons. Customers are
// matched by email within the enterprise (case-insensitive), otherwise
// created once per email. Imported cases start unassigned; the engine
// scores them in the same transaction and re-ranks after commit.
// ============================================
export async function importCasesFromCsv(admin: AuthUser, fileName: string, text: string) {
  let records;
  try {
    records = parseCsv(text);
  } catch (error) {
    if (error instanceof CsvSyntaxError) {
      throw badRequest(`The file is not valid CSV. ${error.message}`);
    }
    throw error;
  }
  if (records.length === 0) throw badRequest("The file is empty");

  const header = readHeader(records[0].fields);
  const dataRows = records.slice(1);
  if (dataRows.length === 0) throw badRequest("The file has a header but no rows");
  if (dataRows.length > IMPORT_MAX_ROWS) {
    throw badRequest(`The file has ${dataRows.length} rows; at most ${IMPORT_MAX_ROWS} can be imported at once`);
  }

  const valid: { line: number; row: ImportRow }[] = [];
  const rejected: ImportRowError[] = [];
  for (const record of dataRows) {
    const result = validateRow(header, record.fields);
    if (result.ok) valid.push({ line: record.line, row: result.row });
    else rejected.push({ line: record.line, errors: result.errors });
  }

  // Header columns the import accepts but does not read, with why.
  const notes = header
    .filter((column): column is keyof typeof IMPORT_IGNORED_COLUMNS => column in IMPORT_IGNORED_COLUMNS)
    .map((column) => IMPORT_IGNORED_COLUMNS[column]);

  const result = await db.transaction(async (tx) => {
    const rows = valid.map((v) => v.row);
    const { customerIds, created } = await resolveCustomers(admin, rows, tx);
    const now = new Date();
    const cases = await insertCases(
      rows.map((row, i) => newCaseValues(admin, row, customerIds[i], now)),
      tx
    );
    await scoreCasesInTx(admin.orgId, cases.map((c) => c.id), tx);

    const batch = await insertImportBatch(
      {
        enterpriseOrgId: admin.orgId,
        source: "csv",
        fileName,
        rowsOk: cases.length,
        rowsFailed: rejected.length,
        errors: rejected,
        createdBy: admin.id,
      },
      tx
    );

    await recordActivity(
      {
        user: admin,
        action: "import",
        entityType: "import_batch",
        entityId: batch.id,
        entityName: fileName,
        description: `Imported ${cases.length} case(s) from ${fileName}; ${rejected.length} row(s) rejected`,
        newValues: {
          rowsOk: cases.length,
          rowsFailed: rejected.length,
          customersCreated: created,
        },
      },
      tx
    );

    return {
      batch: toImportBatchDto({ ...batch, createdByUser: admin }),
      caseIds: cases.map((c) => c.id),
      customersCreated: created,
      notes,
    };
  });

  await rerankAfterCommit(admin.orgId);
  return result;
}

export async function listImports(admin: AuthUser) {
  return (await listImportBatches(scoped(admin))).map(toImportBatchDto);
}

function toImportBatchDto(
  b: ImportBatch & { createdByUser?: Parameters<typeof toPersonRef>[0] }
) {
  return {
    id: b.id,
    source: b.source,
    fileName: b.fileName,
    rowsOk: b.rowsOk,
    rowsFailed: b.rowsFailed,
    errors: b.errors as ImportRowError[],
    createdBy: toPersonRef(b.createdByUser),
    createdAt: (b.createdAt ?? new Date()).toISOString(),
  };
}
