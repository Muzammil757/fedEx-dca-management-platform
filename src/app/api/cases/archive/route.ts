import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { listArchive } from "@/server/services/archive.service";

// Closed (archived) cases the caller may see, newest first
export const GET = withAuth("any", async ({ user }) => {
  const archived = await listArchive(user);
  return NextResponse.json({ success: true, archived, total: archived.length });
});
