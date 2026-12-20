import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody } from "@/server/http/validate";
import { createCustomerBodySchema } from "@/server/validation/customers";
import {
  createCustomer,
  listCustomers,
} from "@/server/services/customers.service";

// GET all customers
export const GET = withAuth("any", async ({ user }) => {
  const customers = await listCustomers(user);

  return NextResponse.json({
    success: true,
    customers,
  });
});

// CREATE new customer (Admin only)
export const POST = withAuth(["enterprise_admin"], async ({ request, user }) => {
  const input = await parseBody(request, createCustomerBodySchema);
  const customer = await createCustomer(user, input);

  return NextResponse.json(
    {
      success: true,
      customer,
      message: "Customer created successfully",
    },
    { status: 201 }
  );
});
