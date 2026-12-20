import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody, parseQuery } from "@/server/http/validate";
import {
  createCaseBodySchema,
  listCasesQuerySchema,
} from "@/server/validation/cases";
import { createCase, listCases } from "@/server/services/cases.service";

// GET cases (Admin sees all, DCA sees only assigned)
export const GET = withAuth("any", async ({ request, user }) => {
  const filters = parseQuery(request, listCasesQuerySchema);
  const cases = await listCases(user, filters);

  return NextResponse.json({
    success: true,
    cases,
    total: cases.length,
  });
});

// CREATE new case (Admin only)
export const POST = withAuth(["enterprise_admin"], async ({ request, user }) => {
  const input = await parseBody(request, createCaseBodySchema);
  const newCase = await createCase(user, input);

  return NextResponse.json(
    {
      success: true,
      case: newCase,
      message: "Case created successfully",
    },
    { status: 201 }
  );
});
