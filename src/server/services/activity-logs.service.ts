import {
  countActivityLogs,
  listActivityLogs as listLogs,
} from "@/server/repositories/activity-logs.repository";
import { scoped } from "@/server/repositories/scope";
import { badRequest } from "@/server/errors";
import type { ActivityLogFilters, ListActivityLogsQuery } from "@/server/validation/activity-logs";
import type { AuthUser } from "./auth.service";
import { recordActivity } from "./audit.service";
import { toActivityDto } from "./mappers";

// Enterprise: rows about its data or by its users; DCA manager: its org's
// rows; DCA agent: its own rows. total: rows matching the filters.
export async function listActivityLogs(
  user: AuthUser,
  filters: ListActivityLogsQuery
) {
  const scope = scoped(user);
  const [logs, total] = await Promise.all([listLogs(scope, filters), countActivityLogs(scope, filters)]);
  return { logs: logs.map(toActivityDto), total };
}

// ============================================
// CSV export (admin, the audit log viewer)
// ============================================
export const EXPORT_MAX_ROWS = 10_000;

const COLUMNS = [
  "created_at",
  "user_email",
  "user_role",
  "action",
  "entity_type",
  "entity_id",
  "entity_name",
  "description",
  "old_values",
  "new_values",
] as const;

// RFC 4180 quoting; a leading = + - @ (or tab/CR) is prefixed with ' so a
// spreadsheet does not run the cell as a formula.
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = typeof value === "string" ? value : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export async function exportActivityLogs(admin: AuthUser, filters: ActivityLogFilters) {
  const scope = scoped(admin);
  const total = await countActivityLogs(scope, filters);
  if (total > EXPORT_MAX_ROWS) {
    throw badRequest(
      `${total} rows match; the export is limited to ${EXPORT_MAX_ROWS}. Narrow the date range or filters.`
    );
  }
  const rows = await listLogs(scope, { ...filters, limit: EXPORT_MAX_ROWS });
  const lines = [COLUMNS.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.createdAt?.toISOString(),
        r.userEmail,
        r.userRole,
        r.action,
        r.entityType,
        r.entityId,
        r.entityName,
        r.description,
        r.oldValues,
        r.newValues,
      ]
        .map(csvCell)
        .join(",")
    );
  }

  await recordActivity({
    user: admin,
    action: "export",
    entityType: "activity_log",
    description: `Exported ${rows.length} audit log row(s) as CSV`,
    newValues: {
      rows: rows.length,
      filters: Object.fromEntries(
        Object.entries(filters).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v])
      ),
    },
  });

  const stamp = new Date().toISOString().slice(0, 10);
  return { csv: `${lines.join("\r\n")}\r\n`, filename: `audit-log-${stamp}.csv`, rows: rows.length };
}
