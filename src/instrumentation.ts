// Runs once when a Next.js server starts (dev, start, Vercel): stop at
// startup with a clear message instead of failing on the first page view.
import { getAuthSecret } from "@/server/http/role-cookie";

export function register() {
  getAuthSecret();
}
