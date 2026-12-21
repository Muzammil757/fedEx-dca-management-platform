import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { listAgents } from "@/server/services/agents.service";

// The DCA manager's own agents (for assigning cases)
export const GET = withAuth(["dca_manager"], async ({ user }) => {
  const agents = await listAgents(user);
  return NextResponse.json({ success: true, agents });
});
