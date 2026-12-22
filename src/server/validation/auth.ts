import { z } from "zod";
import { LOGIN_ROLES } from "@/lib/auth/login-roles";

export const loginBodySchema = z.object({
  email: z.string().trim().min(1, "Email is required"),
  password: z.string().min(1, "Password is required"),
  // The selected sign-in tab; a mismatch is refused without a session.
  role: z.enum(LOGIN_ROLES, { message: "Choose Admin, DCA Manager or DCA Agent" }),
});
