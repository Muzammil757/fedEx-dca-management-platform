import { NextResponse } from "next/server";
import { badRequest } from "@/server/errors";
import { withAuth } from "@/server/http/with-auth";
import { importCasesFromCsv } from "@/server/services/import.service";
import { IMPORT_MAX_BYTES } from "@/server/validation/import";

// Import cases from a CSV file (multipart/form-data, field "file"). Admin
// only. Returns the import report: rows imported, rows rejected and why.
export const POST = withAuth(["enterprise_admin"], async ({ request, user }) => {
  // Refuse an oversized body before reading it.
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > IMPORT_MAX_BYTES + 64 * 1024) {
    throw badRequest("The file is larger than 1 MB");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw badRequest("Send the CSV as multipart/form-data with a field named file");
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    throw badRequest("Send the CSV as multipart/form-data with a field named file");
  }
  if (file.size > IMPORT_MAX_BYTES) {
    throw badRequest("The file is larger than 1 MB");
  }

  const fileName = (file.name || "upload.csv").slice(0, 255);
  const result = await importCasesFromCsv(user, fileName, await file.text());
  return NextResponse.json({ success: true, ...result }, { status: 201 });
});
