import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { getPredictionAccuracy } from "@/server/services/accuracy.service";

// Predicted vs actual recovery by probability band (admin only), with a
// note on how the predictions were made.
export const GET = withAuth(["enterprise_admin"], async ({ user }) => {
  const accuracy = await getPredictionAccuracy(user);
  return NextResponse.json({ success: true, accuracy });
});
