// The sign-in tabs (src/app/login/page.tsx) and the role each one is for.
// The login API refuses an account whose role is not the selected tab's,
// with a message naming the right tab (docs/PLAN.md, "Login role tab").
export const LOGIN_ROLES = ["enterprise_admin", "dca_manager", "dca_agent"] as const;
export type LoginRole = (typeof LOGIN_ROLES)[number];

export const LOGIN_TAB_LABELS: Record<LoginRole, string> = {
  enterprise_admin: "Admin",
  dca_manager: "DCA Manager",
  dca_agent: "DCA Agent",
};

// How a role is shown to people (header, menus).
export const ROLE_LABELS: Record<LoginRole, string> = {
  enterprise_admin: "Enterprise Admin",
  dca_manager: "DCA Manager",
  dca_agent: "DCA Agent",
};

export function roleMismatchMessage(accountRole: LoginRole): string {
  const label = LOGIN_TAB_LABELS[accountRole];
  const article = /^[AEIOU]/.test(label) ? "an" : "a";
  return `This is ${article} ${label} account. Switch to the ${label} tab to sign in.`;
}
