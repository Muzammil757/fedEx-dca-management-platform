// npm run engine:recompute: recompute every open case's recovery probability
// and priority, for every enterprise, without an admin session (e.g. after a
// release). See src/server/run-recompute.ts.
import { config } from "dotenv";
import { describeSummary, runRecomputeFromScript } from "@/server/run-recompute";

config({ path: ".env.local", quiet: true });

async function main() {
  const summaries = await runRecomputeFromScript();
  if (summaries.length === 0) console.log("engine:recompute: no enterprise found");
  for (const summary of summaries) console.log(`engine:recompute: ${describeSummary(summary)}`);
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error("engine:recompute failed:", error);
    process.exit(1);
  }
);
