import { db } from "@/lib/db";
import type { NewCustomer } from "@/lib/db/schema";
import { notFound } from "@/server/errors";
import {
  deleteCustomerById,
  findCustomerById,
  findCustomerWithCases,
  insertCustomer,
  listCustomers as listAllCustomers,
  updateCustomerById,
} from "@/server/repositories/customers.repository";
import { scoped } from "@/server/repositories/scope";
import type {
  CreateCustomerInput,
  UpdateCustomerInput,
} from "@/server/validation/customers";
import type { AuthUser } from "./auth.service";
import { recordActivity } from "./audit.service";
import { toCustomerDto } from "./mappers";

// Enterprise users see their enterprise's customers; DCA users only the
// customers of cases they can see. Others' customers are not found (404).
export async function listCustomers(user: AuthUser) {
  const customers = await listAllCustomers(scoped(user));
  return customers.map(toCustomerDto);
}

export async function getCustomer(user: AuthUser, id: string) {
  const customer = await findCustomerWithCases(scoped(user), id);
  if (!customer) {
    throw notFound("Customer not found");
  }
  return customer;
}

// ============================================
// CREATE (admin)
// ============================================
export async function createCustomer(
  admin: AuthUser,
  input: CreateCustomerInput
) {
  return db.transaction(async (tx) => {
    const newCustomer = await insertCustomer(
      {
        enterpriseOrgId: admin.orgId,
        name: input.name,
        email: input.email || null,
        phone: input.phone || null,
        alternatePhone: input.alternatePhone || null,
        address: input.address || null,
        city: input.city || null,
        state: input.state || null,
        pincode: input.pincode || null,
        creditScore: input.creditScore ?? null,
        riskLevel: input.riskLevel || null,
        segment: input.segment ?? "consumer",
        notes: input.notes || null,
        createdBy: admin.id,
      },
      tx
    );

    await recordActivity(
      {
        user: admin,
        action: "create",
        entityType: "customer",
        entityId: newCustomer.id,
        entityName: newCustomer.name,
        description: `Created customer: ${newCustomer.name}`,
        newValues: {
          name: newCustomer.name,
          email: newCustomer.email,
          phone: newCustomer.phone,
          riskLevel: newCustomer.riskLevel,
          segment: newCustomer.segment,
        },
      },
      tx
    );

    return newCustomer;
  });
}

// ============================================
// UPDATE (admin)
// ============================================
export async function updateCustomer(
  admin: AuthUser,
  id: string,
  input: UpdateCustomerInput
) {
  const scope = scoped(admin);
  const existingCustomer = await findCustomerById(scope, id);
  if (!existingCustomer) {
    throw notFound("Customer not found");
  }

  const updateData: Partial<NewCustomer> = { updatedAt: new Date() };
  for (const [field, value] of Object.entries(input)) {
    if (value !== undefined) {
      (updateData as Record<string, unknown>)[field] = value;
    }
  }

  return db.transaction(async (tx) => {
    const updatedCustomer = await updateCustomerById(scope, id, updateData, tx);

    await recordActivity(
      {
        user: admin,
        action: "update",
        entityType: "customer",
        entityId: id,
        entityName: updatedCustomer.name,
        description: `Updated customer: ${updatedCustomer.name}`,
        oldValues: {
          name: existingCustomer.name,
          email: existingCustomer.email,
          phone: existingCustomer.phone,
          riskLevel: existingCustomer.riskLevel,
          segment: existingCustomer.segment,
        },
        newValues: updateData,
      },
      tx
    );

    return updatedCustomer;
  });
}

// ============================================
// DELETE (admin)
// ============================================
export async function deleteCustomer(admin: AuthUser, id: string) {
  const scope = scoped(admin);
  const existingCustomer = await findCustomerById(scope, id);
  if (!existingCustomer) {
    throw notFound("Customer not found");
  }

  await db.transaction(async (tx) => {
    // Cascades to the customer's cases
    await deleteCustomerById(scope, id, tx);

    await recordActivity(
      {
        user: admin,
        action: "delete",
        entityType: "customer",
        entityId: id,
        entityName: existingCustomer.name,
        description: `Deleted customer: ${existingCustomer.name}`,
        oldValues: {
          name: existingCustomer.name,
          email: existingCustomer.email,
          phone: existingCustomer.phone,
        },
      },
      tx
    );
  });
}
