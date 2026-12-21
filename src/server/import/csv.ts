// A small RFC 4180 CSV parser (no library: docs/PLAN.md keeps the
// dependency list fixed). Handles quoted fields with commas, line breaks and
// escaped quotes (""), CRLF, LF or CR line endings, a UTF-8 byte order mark,
// and blank lines (skipped, including trailing ones). A stray quote inside an
// unquoted field, text after a closing quote, or an unterminated quoted field
// is an error for the whole file.

export class CsvSyntaxError extends Error {
  constructor(
    message: string,
    readonly line: number
  ) {
    super(`Line ${line}: ${message}`);
    this.name = "CsvSyntaxError";
  }
}

export type CsvRecord = {
  // Physical line where the record starts (1-based, header included), as a
  // spreadsheet would number it.
  line: number;
  fields: string[];
};

export function parseCsv(input: string): CsvRecord[] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: CsvRecord[] = [];

  let fields: string[] = [];
  let field = "";
  let inQuotes = false;
  let afterQuote = false; // the current field was quoted and has closed
  let line = 1;
  let recordLine = 1;

  const endField = () => {
    fields.push(field);
    field = "";
    afterQuote = false;
  };
  const endRecord = () => {
    endField();
    // A blank line is one empty, unquoted field: skip it.
    if (!(fields.length === 1 && fields[0] === "")) {
      records.push({ line: recordLine, fields });
    }
    fields = [];
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];

    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        if (c === "\n" || (c === "\r" && text[i + 1] !== "\n")) line++;
        field += c;
      }
      continue;
    }

    if (c === ",") {
      endField();
    } else if (c === "\r" || c === "\n") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      endRecord();
      line++;
      recordLine = line;
    } else if (c === '"') {
      if (field !== "" || afterQuote) {
        throw new CsvSyntaxError("a quote inside an unquoted field must be escaped by quoting the field", line);
      }
      inQuotes = true;
    } else {
      if (afterQuote) {
        throw new CsvSyntaxError("unexpected text after a closing quote", line);
      }
      field += c;
    }
  }

  if (inQuotes) {
    throw new CsvSyntaxError("a quoted field is never closed", recordLine);
  }
  // Last record without a trailing line break.
  if (field !== "" || fields.length > 0 || afterQuote) endRecord();

  return records;
}
