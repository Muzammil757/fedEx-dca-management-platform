import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody, parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { createPaymentBodySchema } from "@/server/validation/case-activity";
import { listCasePayments, recordPayment } from "@/server/services/payments.service";

type Params = { id: string };

// A case's payments
export const GET = withAuth<Params>("any", async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const payments = await listCasePayments(user, id);
  return NextResponse.json({ success: true, payments });
});

// Record a payment (the case's agency or the admin; open, allocated cases).
// 409 when it exceeds the outstanding amount; a full payment resolves the case.
export const POST = withAuth<Params>("any", async ({ request, params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const input = await parseBody(request, createPaymentBodySchema);
  const result = await recordPayment(user, id, input);
  return NextResponse.json({ success: true, ...result }, { status: 201 });
});
