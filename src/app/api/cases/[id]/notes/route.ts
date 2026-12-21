import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody, parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { createNoteBodySchema } from "@/server/validation/case-activity";
import { addNote, listNotes } from "@/server/services/case-activity.service";

type Params = { id: string };

// A case's notes (private notes only for the enterprise)
export const GET = withAuth<Params>("any", async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const notes = await listNotes(user, id);
  return NextResponse.json({ success: true, notes });
});

// Add a note: anyone who can see the case; isPrivate is admin-only
export const POST = withAuth<Params>("any", async ({ request, params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const input = await parseBody(request, createNoteBodySchema);
  const note = await addNote(user, id, input);
  return NextResponse.json({ success: true, note }, { status: 201 });
});
