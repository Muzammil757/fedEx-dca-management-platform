// The sign-in tabs (src/app/login/page.tsx) and the role each one is for.
// The login API refuses an account whose role is not the selected tab's,
// with a message naming the right tab (docs/PLAN.md, "Login role tab").
export const LOGIN_ROLES = ["enterprise_admin", "dca_manager", "dca_agent"] as const;
export type LoginRole = (typeof LOGIN_ROLES)[number];

// The tab names, in sentence case as on the page.
export const LOGIN_TAB_LABELS: Record<LoginRole, string> = {
  enterprise_admin: "Admin",
  dca_manager: "DCA manager",
  dca_agent: "DCA agent",
};

// The account type named in the role-mismatch message.
const ACCOUNT_LABELS: Record<LoginRole, string> = {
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
  const account = ACCOUNT_LABELS[accountRole];
  const article = /^[AEIOU]/.test(account) ? "an" : "a";
  return `This is ${article} ${account} account. Switch to the ${LOGIN_TAB_LABELS[accountRole]} tab to sign in.`;
}
