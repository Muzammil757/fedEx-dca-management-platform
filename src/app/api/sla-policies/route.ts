import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { listPolicies } from "@/server/services/sla.service";

// SLA policies that apply to the caller's cases (the admin: its own four).
export const GET = withAuth("any", async ({ user }) => {
  const policies = await listPolicies(user);
  return NextResponse.json({ success: true, policies });
});
