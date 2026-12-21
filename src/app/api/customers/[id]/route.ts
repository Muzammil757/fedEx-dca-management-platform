import { NextResponse } from "next/server";
import { withAuth } from "@/server/http/with-auth";
import { parseBody, parseParams } from "@/server/http/validate";
import { idParamsSchema } from "@/server/validation/common";
import { updateCustomerBodySchema } from "@/server/validation/customers";
import {
  deleteCustomer,
  getCustomer,
  updateCustomer,
} from "@/server/services/customers.service";

type Params = { id: string };

// GET single customer
export const GET = withAuth<Params>("any", async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  const customer = await getCustomer(user, id);

  return NextResponse.json({
    success: true,
    customer,
  });
});

// UPDATE customer (Admin only)
export const PATCH = withAuth<Params>(
  ["enterprise_admin"],
  async ({ request, params, user }) => {
    const { id } = parseParams(params, idParamsSchema);
    const input = await parseBody(request, updateCustomerBodySchema);
    const customer = await updateCustomer(user, id, input);

    return NextResponse.json({
      success: true,
      customer,
      message: "Customer updated successfully",
    });
  }
);

// DELETE customer (Admin only)
export const DELETE = withAuth<Params>(["enterprise_admin"], async ({ params, user }) => {
  const { id } = parseParams(params, idParamsSchema);
  await deleteCustomer(user, id);

  return NextResponse.json({
    success: true,
    message: "Customer deleted successfully",
  });
});
