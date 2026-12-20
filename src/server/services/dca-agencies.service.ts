import { db } from "@/lib/db";
import type { NewDcaAgency } from "@/lib/db/schema";
import { badRequest, notFound } from "@/server/errors";
import {
  deleteAgencyById,
  findAgencyById,
  findAgencyWithDetails,
  insertAgency,
  listAgencies as listAllAgencies,
  updateAgencyById,
} from "@/server/repositories/dca-agencies.repository";
import {
  deleteOrganizationIfEmpty,
  insertOrganization,
  renameOrganization,
} from "@/server/repositories/organizations.repository";
import { scoped } from "@/server/repositories/scope";
import { findUserById } from "@/server/repositories/users.repository";
import type {
  CreateAgencyInput,
  UpdateAgencyInput,
} from "@/server/validation/dca-agencies";
import type { AuthUser } from "./auth.service";
import { recordActivity } from "./audit.service";
import { toAgencyDto } from "./mappers";

// Enterprise users see every agency; DCA users only their own (404 otherwise).
export async function listAgencies(user: AuthUser) {
  const agencies = await listAllAgencies(scoped(user));
  return agencies.map(toAgencyDto);
}

export async function getAgency(user: AuthUser, id: string) {
  const agency = await findAgencyWithDetails(scoped(user), id);
  if (!agency) {
    throw notFound("DCA agency not found");
  }
  return agency;
}

// ============================================
// CREATE (admin)
// ============================================
export async function createAgency(admin: AuthUser, input: CreateAgencyInput) {
  if (input.userId && !(await findUserById(input.userId))) {
    throw badRequest("User not found");
  }

  return db.transaction(async (tx) => {
    // Every agency is the profile of its own DCA organization (tenant).
    const org = await insertOrganization(
      { name: input.agencyName, type: "dca" },
      tx
    );
    const newAgency = await insertAgency(
      {
        orgId: org.id,
        userId: input.userId || null,
        agencyName: input.agencyName,
        contactEmail: input.contactEmail || null,
        contactPhone: input.contactPhone || null,
        address: input.address || null,
        status: input.status || "active",
        specialization: input.specialization || null,
        performanceTarget: input.performanceTarget || "75.00",
        commissionRate: input.commissionRate || "10.00",
        notes: input.notes || null,
      },
      tx
    );

    await recordActivity(
      {
        user: admin,
        action: "create",
        entityType: "dca_agency",
        entityId: newAgency.id,
        entityName: newAgency.agencyName,
        description: `Created DCA agency: ${newAgency.agencyName}`,
        newValues: {
          agencyName: newAgency.agencyName,
          status: newAgency.status,
          specialization: newAgency.specialization,
        },
      },
      tx
    );

    return newAgency;
  });
}

// ============================================
// UPDATE (admin)
// ============================================
export async function updateAgency(
  admin: AuthUser,
  id: string,
  input: UpdateAgencyInput
) {
  const scope = scoped(admin);
  const existingAgency = await findAgencyById(scope, id);
  if (!existingAgency) {
    throw notFound("DCA agency not found");
  }

  const updateData: Partial<NewDcaAgency> = { updatedAt: new Date() };
  for (const [field, value] of Object.entries(input)) {
    if (value !== undefined) {
      (updateData as Record<string, unknown>)[field] = value;
    }
  }

  return db.transaction(async (tx) => {
    const updatedAgency = await updateAgencyById(scope, id, updateData, tx);
    if (input.agencyName && input.agencyName !== existingAgency.agencyName) {
      await renameOrganization(existingAgency.orgId, input.agencyName, tx);
    }

    await recordActivity(
      {
        user: admin,
        action: "update",
        entityType: "dca_agency",
        entityId: id,
        entityName: updatedAgency.agencyName,
        description: `Updated DCA agency: ${updatedAgency.agencyName}`,
        oldValues: {
          agencyName: existingAgency.agencyName,
          status: existingAgency.status,
        },
        newValues: updateData,
      },
      tx
    );

    return updatedAgency;
  });
}

// ============================================
// DELETE (admin)
// ============================================
export async function deleteAgency(admin: AuthUser, id: string) {
  const scope = scoped(admin);
  const existingAgency = await findAgencyById(scope, id);
  if (!existingAgency) {
    throw notFound("DCA agency not found");
  }

  await db.transaction(async (tx) => {
    await deleteAgencyById(scope, id, tx);
    await deleteOrganizationIfEmpty(existingAgency.orgId, tx);

    await recordActivity(
      {
        user: admin,
        action: "delete",
        entityType: "dca_agency",
        entityId: id,
        entityName: existingAgency.agencyName,
        description: `Deleted DCA agency: ${existingAgency.agencyName}`,
        oldValues: {
          agencyName: existingAgency.agencyName,
          status: existingAgency.status,
        },
      },
      tx
    );
  });
}
