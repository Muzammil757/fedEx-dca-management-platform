// npm run sla:run: the daily SLA and rules job for every enterprise, without
// an admin session (the same job Vercel Cron runs). See
// src/server/run-sla-job.ts.
import { config } from "dotenv";
import { runSlaJobFromScript } from "@/server/run-sla-job";

config({ path: ".env.local", quiet: true });

async function main() {
  const { summaries, lines } = await runSlaJobFromScript();
  if (summaries.length === 0) console.log("sla:run: no enterprise found");
  for (const line of lines) console.log(`sla:run: ${line}`);
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error("sla:run failed:", error);
    process.exit(1);
  }
);
