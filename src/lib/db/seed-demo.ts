/**
 * Demo business data. Run with: npm run db:seed-demo (after npm run db:seed).
 * The data itself is in demo-data.ts (shared with "Reset demo data"); this
 * script connects, seeds, then runs a full engine recompute.
 */
import { config } from "dotenv";
config({ path: ".env.local" });

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import { seedDemoBusinessData } from "./demo-data";
import { describeSummary, runRecomputeFromScript } from "@/server/run-recompute";

async function seedDemoData() {
  console.log("🌱 Seeding demo business data...");

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("❌ DATABASE_URL not found!");
    process.exit(1);
  }
  if (!process.env.DCA_EMAIL) {
    console.error("❌ DCA_EMAIL not found! Run npm run db:seed first.");
    process.exit(1);
  }

  const client = postgres(connectionString, { max: 1, prepare: false });
  const db = drizzle(client, { schema });

  try {
    for (const line of await seedDemoBusinessData(db, process.env.DCA_EMAIL)) {
      console.log(line);
    }
    await client.end();

    // Full recompute: every open case's probability and priority.
    for (const summary of await runRecomputeFromScript()) {
      console.log(`✅ Engine recompute: ${describeSummary(summary)}`);
    }
  } catch (error) {
    console.error("❌ Demo seed failed:", error);
    await client.end();
    process.exit(1);
  }

  process.exit(0);
}

seedDemoData();
