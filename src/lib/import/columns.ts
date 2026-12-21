// CSV import columns, shared by the server validation
// (src/server/validation/import.ts) and the import dialog's template.
// Header names are matched case-insensitively; spaces and dashes count as
// underscores. Column order does not matter.
export const IMPORT_COLUMNS = [
  "customer_name",
  "customer_email",
  "customer_phone",
  "city",
  "state",
  "risk_level",
  "original_amount",
  "overdue_amount",
  "due_date",
  "priority",
  "notes",
] as const;

export const IMPORT_REQUIRED_COLUMNS = ["customer_name", "original_amount", "overdue_amount"] as const;

export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

export const IMPORT_MAX_BYTES = 1024 * 1024;
export const IMPORT_MAX_ROWS = 500;
