import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { markAlertRead } from "@/server/services/sla.service";

type Params = { id: string };

// Mark an SLA alert on a visible case as read (audited).
export const POST = withAuth<Params>("any", async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const result = await markAlertRead(user, id);
  return NextResponse.json({ success: true, ...result });
});
