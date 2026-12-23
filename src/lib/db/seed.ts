/**
 * Database Seed Script
 * Run with: npm run db:seed
 *
 * Creates the organizations and users, and only what is missing, so it is
 * safe to run again:
 *   - FedEx (enterprise): the admin from ADMIN_EMAIL / ADMIN_PASSWORD
 *   - first DCA (DCA_AGENCY_NAME): manager DCA_EMAIL / DCA_PASSWORD, two agents
 *   - second DCA: a manager and an agent
 *   - third DCA (Northstar Collections): a manager, consumer accounts,
 *     a case cap of 25
 * The extra demo users are listed in demo-accounts.json; their password is
 * DEMO_PASSWORD. Existing users are left unchanged.
 */

// Load environment variables FIRST before any other imports
import { config } from "dotenv";
config({ path: ".env.local" });

import { drizzle } from "drizzle-orm/postgres-js";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import bcrypt from "bcryptjs";
import * as schema from "./schema";
import demo from "./demo-accounts.json";

type Db = ReturnType<typeof drizzle<typeof schema>>;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`❌ ${name} is not set in .env.local`);
    process.exit(1);
  }
  return value;
}

async function ensureOrg(db: Db, name: string, type: schema.OrgType) {
  const existing = await db.query.organizations.findFirst({
    where: eq(schema.organizations.name, name),
  });
  if (existing) {
    if (existing.type !== type) {
      throw new Error(`Organization "${name}" exists with type ${existing.type}, expected ${type}`);
    }
    return existing;
  }
  const [created] = await db
    .insert(schema.organizations)
    .values({ name, type })
    .returning();
  console.log(`✅ Organization created: ${name} (${type})`);
  return created;
}

// Creates the user, or brings an existing seeded user's display name in
// line with the seed (audited as "demo seed"). Role, organization and
// password of an existing user are never changed.
async function ensureUser(
  db: Db,
  enterpriseId: string,
  user: { email: string; name: string; role: schema.UserRole; orgId: string; password: string }
) {
  const email = user.email.toLowerCase();
  const existing = await db.query.users.findFirst({
    where: eq(schema.users.email, email),
  });
  if (existing) {
    if (existing.orgId !== user.orgId || existing.role !== user.role) {
      console.warn(`⚠️  ${email} exists with a different role or organization; left unchanged`);
      return existing;
    }
    if (existing.name !== user.name) {
      const renamed = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(schema.users)
          .set({ name: user.name, updatedAt: new Date() })
          .where(eq(schema.users.id, existing.id))
          .returning();
        // A seed action, so it belongs to the enterprise (as in seed-audit).
        await tx.insert(schema.activityLogs).values({
          orgId: enterpriseId,
          enterpriseOrgId: enterpriseId,
          userEmail: "demo seed",
          userRole: "system",
          action: "update",
          entityType: "user",
          entityId: existing.id,
          entityName: email,
          description: `Seeded display name changed from "${existing.name}" to "${user.name}"`,
          oldValues: { name: existing.name },
          newValues: { name: user.name, seeded: true },
        });
        return row!;
      });
      console.log(`✅ User renamed: ${email} → ${user.name}`);
      return renamed;
    }
    return existing;
  }
  const [created] = await db
    .insert(schema.users)
    .values({
      email,
      name: user.name,
      role: user.role,
      orgId: user.orgId,
      passwordHash: await bcrypt.hash(user.password, 12),
    })
    .returning();
  console.log(`✅ User created: ${email} (${user.role})`);
  return created;
}

// Legacy specialization -> the segments the engine reads.
const SEGMENTS: Record<string, schema.CustomerSegment[]> = {
  consumer: ["consumer"],
  commercial: ["commercial"],
  both: ["consumer", "commercial"],
};

async function ensureAgency(
  db: Db,
  values: {
    orgId: string;
    agencyName: string;
    manager: schema.User;
    specialization: string;
    maxActiveCases?: number;
  }
) {
  const existing = await db.query.dcaAgencies.findFirst({
    where: eq(schema.dcaAgencies.orgId, values.orgId),
  });
  if (existing) return existing;
  const [created] = await db
    .insert(schema.dcaAgencies)
    .values({
      orgId: values.orgId,
      userId: values.manager.id,
      agencyName: values.agencyName,
      contactEmail: values.manager.email,
      status: "active",
      specialization: values.specialization,
      specializations: SEGMENTS[values.specialization] ?? [],
      ...(values.maxActiveCases !== undefined && { maxActiveCases: values.maxActiveCases }),
      performanceTarget: "75.00",
      commissionRate: "10.00",
    })
    .returning();
  console.log(`✅ DCA agency created: ${values.agencyName}`);
  return created;
}

async function seed() {
  console.log("🌱 Starting database seed...\n");

  const connectionString = requireEnv("DATABASE_URL");
  const adminEmail = requireEnv("ADMIN_EMAIL");
  const adminPassword = requireEnv("ADMIN_PASSWORD");
  const dcaEmail = requireEnv("DCA_EMAIL");
  const dcaPassword = requireEnv("DCA_PASSWORD");
  const demoPassword = requireEnv("DEMO_PASSWORD");
  const firstAgencyName = process.env.DCA_AGENCY_NAME || "Partner Collection Agency";

  const client = postgres(connectionString, { max: 1, prepare: false });
  const db = drizzle(client, { schema });

  try {
    // Enterprise
    const enterprise = await ensureOrg(db, demo.enterpriseOrgName, "enterprise");
    await ensureUser(db, enterprise.id, {
      email: adminEmail,
      name: process.env.ADMIN_NAME || "Admin User",
      role: "enterprise_admin",
      orgId: enterprise.id,
      password: adminPassword,
    });

    // First DCA: manager from .env.local, agents from demo-accounts.json
    const firstOrg = await ensureOrg(db, firstAgencyName, "dca");
    const firstManager = await ensureUser(db, enterprise.id, {
      email: dcaEmail,
      name: process.env.DCA_NAME || "Partner Manager",
      role: "dca_manager",
      orgId: firstOrg.id,
      password: dcaPassword,
    });
    await ensureAgency(db, {
      orgId: firstOrg.id,
      agencyName: firstAgencyName,
      manager: firstManager,
      specialization: "both",
    });
    for (const agent of demo.firstAgency.agents) {
      await ensureUser(db, enterprise.id, { ...agent, role: "dca_agent", orgId: firstOrg.id, password: demoPassword });
    }

    // Second DCA
    const second = demo.secondAgency;
    const secondOrg = await ensureOrg(db, second.name, "dca");
    const secondManager = await ensureUser(db, enterprise.id, {
      ...second.manager,
      role: "dca_manager",
      orgId: secondOrg.id,
      password: demoPassword,
    });
    await ensureAgency(db, {
      orgId: secondOrg.id,
      agencyName: second.name,
      manager: secondManager,
      specialization: second.specialization,
    });
    for (const agent of second.agents) {
      await ensureUser(db, enterprise.id, { ...agent, role: "dca_agent", orgId: secondOrg.id, password: demoPassword });
    }

    // Third DCA
    const third = demo.thirdAgency;
    const thirdOrg = await ensureOrg(db, third.name, "dca");
    const thirdManager = await ensureUser(db, enterprise.id, {
      ...third.manager,
      role: "dca_manager",
      orgId: thirdOrg.id,
      password: demoPassword,
    });
    await ensureAgency(db, {
      orgId: thirdOrg.id,
      agencyName: third.name,
      manager: thirdManager,
      specialization: third.specialization,
      maxActiveCases: third.maxActiveCases,
    });

    console.log("\n🎉 Seed completed. Logins:");
    console.log(`  Enterprise admin:  ${adminEmail} (ADMIN_PASSWORD)`);
    console.log(`  ${firstAgencyName}: manager ${dcaEmail} (DCA_PASSWORD), agents ${demo.firstAgency.agents.map((a) => a.email).join(", ")} (DEMO_PASSWORD)`);
    console.log(`  ${second.name}: manager ${second.manager.email}, agent ${second.agents.map((a) => a.email).join(", ")} (DEMO_PASSWORD)`);
    console.log(`  ${third.name}: manager ${third.manager.email} (DEMO_PASSWORD)\n`);

    await client.end();
  } catch (error) {
    console.error("❌ Seed failed:", error);
    await client.end();
    process.exit(1);
  }

  process.exit(0);
}

seed();
