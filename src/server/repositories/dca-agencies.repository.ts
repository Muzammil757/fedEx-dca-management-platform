import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { dcaAgencies } from "@/lib/db/schema";

export async function findAgencyById(id: string) {
  return db.query.dcaAgencies.findFirst({
    where: eq(dcaAgencies.id, id),
  });
}

// The agency a DCA user belongs to.
export async function findAgencyByUserId(userId: string) {
  return db.query.dcaAgencies.findFirst({
    where: eq(dcaAgencies.userId, userId),
  });
}
