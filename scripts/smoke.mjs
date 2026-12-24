// HTTP smoke test against a running server, using the same calls the UI makes.
// Usage: start the app (npm run dev), then: npm run smoke [-- baseUrl]
// Credentials come from .env.local (ADMIN_EMAIL, ADMIN_PASSWORD, DCA_EMAIL,
// DCA_PASSWORD, DEMO_PASSWORD), the same users db:seed creates; the demo
// users' emails come from src/lib/db/demo-accounts.json. It creates one case
// and deletes it again at the end. The isolation section logs in as all five
// DCA users and checks that each sees exactly its tenant's cases, customers,
// agencies and activity, and gets 404 for everything else. Of the 250
// historical cases (HIST-*) only a sample is probed per user. The engine
// section checks scoring, allocation, batch allocation and recompute. The
// ingestion section creates an API key, pushes accounts and revokes it. The
// last section resets the demo data, so the run ends on the seeded state.
import { readFileSync } from "node:fs";
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
const demo = JSON.parse(readFileSync("src/lib/db/demo-accounts.json", "utf8"));

const REQUIRED_ENV = ["ADMIN_EMAIL", "ADMIN_PASSWORD", "DCA_EMAIL", "DCA_PASSWORD", "DEMO_PASSWORD"];
const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(`smoke: missing ${missing.join(", ")} in .env.local`);
  process.exit(1);
}

const BASE = process.argv[2] || "http://localhost:3000";
const PAGES = ["/", "/cases", "/ai-insights", "/sla-monitoring", "/dca-performance", "/collaboration", "/automation", "/audit-log"];
let failures = 0;

function check(label, ok, extra = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "  " + extra : ""}`);
}

async function req(method, url, { cookie, body, redirect = "manual" } = {}) {
  const res = await fetch(BASE + url, {
    method,
    redirect,
    headers: {
      ...(cookie && { cookie }),
      ...(body !== undefined && { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, json, text, headers: res.headers };
}

// Both cookies: the session (auth_token) and the signed role (auth_role).
function cookiesFrom(headers) {
  return Object.fromEntries(headers.getSetCookie().map((c) => c.split(";")[0].split("=")));
}

// role: the sign-in tab; the API refuses an account of another role.
async function login(email, password, role) {
  const r = await req("POST", "/api/auth/login", { body: { email, password, role } });
  const jar = cookiesFrom(r.headers);
  const cookie = jar.auth_token && jar.auth_role ? `auth_token=${jar.auth_token}; auth_role=${jar.auth_role}` : null;
  return { r, cookie, jar };
}

// Pages a role may not open redirect to /cases (middleware.ts).
async function pages(role, cookie, blocked = []) {
  for (const p of PAGES) {
    const r = await req("GET", p, { cookie });
    if (blocked.includes(p)) {
      check(`[${role}] page ${p} redirects to /cases`, r.status === 307 && new URL(r.headers.get("location"), BASE).pathname === "/cases",
        `status=${r.status} location=${r.headers.get("location")}`);
    } else {
      check(`[${role}] page ${p} loads`, r.status === 200, `status=${r.status}`);
    }
  }
}

// ---------- unauthenticated ----------
console.log("== unauthenticated");
check("login page loads", (await req("GET", "/login")).status === 200);
const meAnon = await req("GET", "/api/auth/me");
check("GET /api/auth/me -> 401", meAnon.status === 401, `status=${meAnon.status} body=${meAnon.text.slice(0, 120)}`);
const badLogin = await req("POST", "/api/auth/login", { body: { email: process.env.ADMIN_EMAIL, password: "wrong", role: "enterprise_admin" } });
check("wrong password -> 401", badLogin.status === 401, `body=${badLogin.text.slice(0, 120)}`);
check("login without a role -> 400",
  (await req("POST", "/api/auth/login", { body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD } })).status === 400);
check("login with an unknown role -> 400",
  (await req("POST", "/api/auth/login", { body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD, role: "root" } })).status === 400);

// ---------- login tabs: every account on every tab ----------
console.log("== login tabs");
const TAB_LABEL = { enterprise_admin: "Admin", dca_manager: "DCA Manager", dca_agent: "DCA Agent" };
// Tab names as the page shows them (sentence case).
const TAB_NAME = { enterprise_admin: "Admin", dca_manager: "DCA manager", dca_agent: "DCA agent" };
const ACCOUNTS = [
  { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD, role: "enterprise_admin" },
  { email: process.env.DCA_EMAIL, password: process.env.DCA_PASSWORD, role: "dca_manager" },
  { email: demo.secondAgency.manager.email, password: process.env.DEMO_PASSWORD, role: "dca_manager" },
  { email: demo.firstAgency.agents[0].email, password: process.env.DEMO_PASSWORD, role: "dca_agent" },
];
const tabSessions = [];
for (const account of ACCOUNTS) {
  for (const tab of Object.keys(TAB_LABEL)) {
    const r = await req("POST", "/api/auth/login", { body: { email: account.email, password: account.password, role: tab } });
    const setCookies = r.headers.getSetCookie();
    if (tab === account.role) {
      check(`[tabs] ${account.email} on the ${TAB_LABEL[tab]} tab -> 200`, r.status === 200 && r.json?.user?.role === account.role,
        `status=${r.status}`);
      tabSessions.push(cookiesFrom(r.headers));
    } else {
      const label = TAB_LABEL[account.role];
      const expected = `This is ${/^[AEIOU]/.test(label) ? "an" : "a"} ${label} account. Switch to the ${TAB_NAME[account.role]} tab to sign in.`;
      check(`[tabs] ${account.email} on the ${TAB_LABEL[tab]} tab -> 403 role_mismatch, no cookies`,
        r.status === 403 && r.json?.code === "role_mismatch" && r.json?.error === expected && setCookies.length === 0,
        `status=${r.status} error=${r.json?.error} cookies=${setCookies.length}`);
    }
    const wrong = await req("POST", "/api/auth/login", { body: { email: account.email, password: "wrong-password", role: tab } });
    check(`[tabs] ${account.email}, wrong password, ${TAB_LABEL[tab]} tab -> 401 Invalid email or password`,
      wrong.status === 401 && wrong.json?.error === "Invalid email or password" && wrong.headers.getSetCookie().length === 0,
      `status=${wrong.status} error=${wrong.json?.error}`);
  }
}
for (const jar of tabSessions) {
  await req("POST", "/api/auth/logout", { cookie: `auth_token=${jar.auth_token}; auth_role=${jar.auth_role}` });
}
const emptyLogin = await req("POST", "/api/auth/login", { body: {} });
check("empty login body -> 400", emptyLogin.status === 400, `body=${emptyLogin.text.slice(0, 160)}`);
const notJson = await req("POST", "/api/auth/login", { body: "not json" });
check("non-JSON login body -> 400", notJson.status === 400, `body=${notJson.text.slice(0, 120)}`);

// ---------- admin ----------
console.log("== admin");
const admin = await login(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD, "enterprise_admin");
check("admin login", admin.r.status === 200 && !!admin.cookie, `status=${admin.r.status} role=${admin.r.json?.user?.role}`);
const ac = admin.cookie;
const me = await req("GET", "/api/auth/me", { cookie: ac });
check("admin /api/auth/me", me.status === 200 && me.json?.user?.role === "enterprise_admin");
await pages("admin", ac);
for (const api of ["/api/dashboard", "/api/cases", "/api/customers", "/api/dca-agencies", "/api/activity-logs"]) {
  const r = await req("GET", api, { cookie: ac });
  check(`[admin] GET ${api}`, r.status === 200, `status=${r.status}`);
}

check("/api/app-data is gone (split into scoped endpoints)", (await req("GET", "/api/app-data", { cookie: ac })).status === 404);
const adminCustomers = (await req("GET", "/api/customers", { cookie: ac })).json?.customers ?? [];
const adminCases = (await req("GET", "/api/cases", { cookie: ac })).json?.cases ?? [];
const adminActive = (await req("GET", "/api/cases?active=true", { cookie: ac })).json?.cases ?? [];
check("[admin] active=true leaves out closed and written-off cases, keeps the rest",
  adminActive.length > 0 && adminActive.every((c) => !["closed", "written_off"].includes(c.status))
  && adminActive.length === adminCases.filter((c) => !["closed", "written_off"].includes(c.status)).length,
  `active=${adminActive.length} all=${adminCases.length}`);
check("GET /api/cases?active=maybe -> 400", (await req("GET", "/api/cases?active=maybe", { cookie: ac })).status === 400);
const adminDashboard = (await req("GET", "/api/dashboard", { cookie: ac })).json?.dashboard;
console.log("      casesByStatus:", JSON.stringify(adminDashboard?.casesByStatus));
const customerId = adminCustomers[0]?.id;
// The DCA manager's own agency (the login response carries it).
const dca = await login(process.env.DCA_EMAIL, process.env.DCA_PASSWORD, "dca_manager");
const agencyId = dca.r.json?.user?.agencyId;

const created = await req("POST", "/api/cases", {
  cookie: ac,
  body: { customerId, originalAmount: 50000, overdueAmount: 42000, notes: "smoke test" },
});
const newCase = created.json?.case;
check("create case -> 201, unassigned", created.status === 201 && newCase?.status === "unassigned",
  `status=${created.status} caseStatus=${newCase?.status} stage=${newCase?.stage}`);
check("new case is scored on creation (probability, priority score and label)",
  newCase?.recoveryProbability !== null && Number(newCase?.recoveryProbability) > 0 && Number.isInteger(newCase?.priorityScore)
  && ["critical", "high", "medium", "low"].includes(newCase?.priority),
  `p=${newCase?.recoveryProbability} score=${newCase?.priorityScore} label=${newCase?.priority}`);

// Allocation is POST /api/cases/:id/allocate; a chosen agency is an override with a reason.
const allocate = (cookie, id, body) => req("POST", `/api/cases/${id}/allocate`, { cookie, body });
const override = (id, toAgency, reason = "smoke test") => allocate(ac, id, { mode: "override", agencyId: toAgency, reason });
// Cases for later sections: created unassigned, then allocated by override.
const createAllocated = async (body, toAgency) => {
  const c = (await req("POST", "/api/cases", { cookie: ac, body })).json?.case;
  return (await override(c?.id, toAgency)).json?.case ?? c;
};
const allocated = await override(newCase?.id, agencyId);
check("allocate case (override with reason) -> 200, allocated", allocated.status === 200 && allocated.json?.case?.status === "allocated"
  && allocated.json?.decision?.method === "override" && allocated.json?.decision?.reason === "smoke test",
  `status=${allocated.status} caseStatus=${allocated.json?.case?.status} agency=${allocated.json?.case?.dcaAgencyId === agencyId}`);

// Status changes go through POST /api/cases/:id/status (src/lib/workflow/case-workflow.ts).
const setStatus = (cookie, id, status, reason) =>
  req("POST", `/api/cases/${id}/status`, { cookie, body: reason ? { status, reason } : { status } });
const viaPatch = await req("PATCH", `/api/cases/${newCase?.id}`, { cookie: ac, body: { status: "negotiating" } });
check("PATCH with status -> 400 (status has its own endpoint)", viaPatch.status === 400 && viaPatch.json?.code === "bad_request", `status=${viaPatch.status}`);
for (const [label, body] of [["agency", { dcaAgencyId: agencyId }], ["agency removal", { dcaAgencyId: null }], ["priority", { priority: "low" }]]) {
  const r = await req("PATCH", `/api/cases/${newCase?.id}`, { cookie: ac, body });
  check(`PATCH with ${label} -> 400 (engine / allocate endpoint)`, r.status === 400 && r.json?.code === "bad_request", `status=${r.status}`);
}

const logs = (await req("GET", "/api/activity-logs?limit=10", { cookie: ac })).json?.logs || [];
const forCase = logs.filter((l) => l.entityId === newCase?.id).map((l) => l.action);
check("audit rows for create + assign",
  ["create", "assign"].every((a) => forCase.includes(a)), `actions=${forCase.join(",")}`);

// response shapes the pages read
check("[admin] case detail page /cases/:id loads", (await req("GET", `/cases/${newCase?.id}`, { cookie: ac })).status === 200);
const one = await req("GET", `/api/cases/${newCase?.id}`, { cookie: ac });
check("GET /api/cases/:id shape", one.status === 200 && one.json?.success === true && Array.isArray(one.json?.case?.caseNotes)
  && Array.isArray(one.json?.case?.payments) && one.json?.case?.customer?.id === customerId && one.json?.case?.dcaAgency?.id === agencyId);
const list = (await req("GET", "/api/cases", { cookie: ac })).json;
check("GET /api/cases shape", list?.success === true && typeof list?.total === "number" && list?.cases?.[0]?.customer && "assignedByUser" in (list?.cases?.[0] ?? {}));
check("GET /api/cases?status=allocated filters in SQL",
  (await req("GET", "/api/cases?status=allocated", { cookie: ac })).json?.cases?.every((c) => c.status === "allocated") === true);
const dashboardKeys = ["casesByPriority", "casesByStatus", "dashboardMetrics", "dcaPerformance", "kpis", "slaMetrics"];
check("GET /api/dashboard shape", JSON.stringify(Object.keys(adminDashboard ?? {}).sort()) === JSON.stringify(dashboardKeys),
  `keys=${Object.keys(adminDashboard ?? {})}`);
const kpiKeys = ["ageingBuckets", "auditCoverage", "avgAgeingOpenDays", "costOfCollection", "escalationRate", "medianFirstContactHours",
  "recoveryRate12m", "slaCasesDue", "slaCompliance", "trend", "windowDays"];
const kpis = adminDashboard?.kpis;
check("GET /api/dashboard kpis: the section 8 KPIs and a 12-month trend",
  JSON.stringify(Object.keys(kpis ?? {}).sort()) === JSON.stringify(kpiKeys) && kpis?.trend?.length === 12
  && kpis?.ageingBuckets?.length === 5 && kpis?.costOfCollection?.length >= 1,
  `keys=${Object.keys(kpis ?? {})} trend=${kpis?.trend?.length}`);
console.log("      kpis:", JSON.stringify({ ...kpis, trend: undefined, costOfCollection: kpis?.costOfCollection?.length }));
{
  // Outstanding and expected recovery count open cases only (no closed history).
  const OPEN = ["unassigned", "allocated", "contacted", "negotiating", "payment_plan", "escalated", "legal_review"];
  const [dashNow, casesNow] = await Promise.all([
    req("GET", "/api/dashboard", { cookie: ac }),
    req("GET", "/api/cases", { cookie: ac }),
  ]);
  const m = dashNow.json?.dashboard?.dashboardMetrics;
  const sla = dashNow.json?.dashboard?.slaMetrics;
  const cents = (v) => Math.round(Number(v ?? 0) * 100);
  const open = (casesNow.json?.cases ?? []).filter((c) => OPEN.includes(c.status));
  const owed = (c) => Math.max(cents(c.overdueAmount) - cents(c.paidAmount), 0);
  const expectedOutstanding = open.reduce((t, c) => t + owed(c), 0) / 100;
  check("GET /api/dashboard: outstanding is open cases only (overdue - paid)",
    m?.openCases === open.length && Math.abs(m?.outstandingOpen - expectedOutstanding) < 0.01,
    `open=${m?.openCases}/${open.length} outstanding=${m?.outstandingOpen}/${expectedOutstanding}`);
  check("GET /api/dashboard: expected recovery <= outstanding, over scored open cases",
    m?.expectedRecoveryOpen >= 0 && m?.expectedRecoveryOpen <= m?.outstandingOpen
    && m?.scoredOpenCases === open.filter((c) => c.recoveryProbability !== null).length,
    `expected=${m?.expectedRecoveryOpen} scored=${m?.scoredOpenCases}`);
  check("GET /api/dashboard: breached outstanding present, percentages to 1 decimal",
    typeof sla?.breachedOutstanding === "number" && sla.breachedOutstanding >= 0
    && [m?.recoveryRate, sla?.breachRate, ...(dashNow.json?.dashboard?.dcaPerformance ?? []).map((d) => d.recoveryRate)]
      .every((v) => Math.round(v * 10) === v * 10 || Math.abs(Math.round(v * 10) - v * 10) < 1e-9),
    `breachedOutstanding=${sla?.breachedOutstanding} breaches=${sla?.breached}`);
}

// invalid input -> 400
const unassignedCase = adminCases.find((c) => c.status === "unassigned" && !c.dcaAgencyId);
const bad = [
  ["POST", "/api/cases", { customerId, originalAmount: -5, overdueAmount: 10 }, "negative amount"],
  ["POST", "/api/cases", { originalAmount: 10, overdueAmount: 10 }, "missing customerId"],
  ["POST", "/api/cases", { customerId: "not-a-uuid", originalAmount: 10, overdueAmount: 10 }, "malformed customerId"],
  ["POST", "/api/cases", "{oops", "non-JSON body"],
  ["PATCH", `/api/cases/${newCase?.id}`, { paidAmount: 5 }, "paidAmount via PATCH"],
  ["PATCH", `/api/cases/${newCase?.id}`, { contactAttempts: 1 }, "contactAttempts via PATCH"],
  ["POST", `/api/cases/${newCase?.id}/status`, { status: "active" }, "old status spelling"],
  ["POST", `/api/cases/${newCase?.id}/status`, {}, "status missing"],
  ["PATCH", `/api/cases/${newCase?.id}`, { priority: "urgent" }, "priority via PATCH"],
  ["POST", "/api/cases", { customerId, originalAmount: 10, overdueAmount: 10, priority: "high" }, "priority on create"],
  ["POST", "/api/cases", { customerId, originalAmount: 10, overdueAmount: 10, dcaAgencyId: agencyId }, "agency on create"],
  ["POST", `/api/cases/${newCase?.id}/allocate`, {}, "allocate without mode"],
  ["POST", `/api/cases/${newCase?.id}/allocate`, { mode: "magic" }, "unknown allocation mode"],
  ["POST", `/api/cases/${newCase?.id}/allocate`, { mode: "override", agencyId }, "override without reason"],
  ["POST", `/api/cases/${newCase?.id}/allocate`, { mode: "override", agencyId, reason: "  " }, "override with blank reason"],
  ["POST", `/api/cases/${newCase?.id}/allocate`, { mode: "unassign" }, "unassign without reason"],
  ["POST", "/api/allocations/batch", { caseIds: [] }, "batch with empty caseIds"],
  ["POST", "/api/allocations/batch", { caseIds: ["not-a-uuid"] }, "batch with a malformed case id"],
  ["GET", "/api/cases/not-a-uuid/score", undefined, "score of a malformed case id"],
  ["GET", "/api/cases/not-a-uuid", undefined, "malformed case id"],
  ["GET", "/api/cases?status=bogus", undefined, "bad status filter"],
  ["GET", "/api/activity-logs?limit=abc", undefined, "bad limit"],
  ["POST", "/api/customers", { email: "x@y.z" }, "customer without name"],
  ["PATCH", `/api/dca-agencies/${agencyId}`, { status: "suspended" }, "old agency status"],
];
for (const [method, url, body, label] of bad) {
  const r = await req(method, url, { cookie: ac, body });
  check(`400: ${label}`, r.status === 400 && r.json?.code === "bad_request", `status=${r.status} body=${r.text.slice(0, 100)}`);
}

// unknown id -> 404
const ghost = "00000000-0000-4000-8000-000000000000";
for (const [method, url, body] of [
  ["GET", `/api/cases/${ghost}`], ["PATCH", `/api/cases/${ghost}`, { notes: "x" }], ["DELETE", `/api/cases/${ghost}`],
  ["POST", `/api/cases/${ghost}/status`, { status: "contacted" }],
  ["GET", `/api/customers/${ghost}`], ["PATCH", `/api/customers/${ghost}`, { name: "x" }],
  ["GET", `/api/dca-agencies/${ghost}`], ["DELETE", `/api/dca-agencies/${ghost}`],
  ["POST", `/api/cases/${ghost}/allocate`, { mode: "auto" }], ["GET", `/api/cases/${ghost}/allocation`], ["GET", `/api/cases/${ghost}/score`],
]) {
  const r = await req(method, url, { cookie: ac, body });
  check(`404: ${method} ${url.replace(ghost, ":unknown")}`, r.status === 404 && r.json?.code === "not_found", `status=${r.status} error=${r.json?.error}`);
}
const ghostAgency = await override(newCase?.id, ghost);
check("allocate to unknown agency -> 400", ghostAgency.status === 400, `status=${ghostAgency.status} error=${ghostAgency.json?.error}`);

// ---------- dca ----------
console.log("== dca");
check("dca login", dca.r.status === 200 && !!dca.cookie, `status=${dca.r.status} role=${dca.r.json?.user?.role}`);
const dc = dca.cookie;
await pages("dca", dc, ["/automation", "/audit-log"]);
const dcaCases = await req("GET", "/api/cases", { cookie: dc });
const ids = (dcaCases.json?.cases || []).map((c) => c.id);
check("[dca] GET /api/cases includes newly allocated case", dcaCases.status === 200 && ids.includes(newCase?.id), `count=${ids.length}`);
check("[dca] list excludes other cases", !ids.includes(unassignedCase?.id), `unassigned=${unassignedCase?.caseNumber}`);
check("[dca] cases: only its own agency's", ids.length > 0 && dcaCases.json.cases.every((c) => c.dcaAgencyId === agencyId), `count=${ids.length}`);
const dcaDashboard = await req("GET", "/api/dashboard", { cookie: dc });
const dcaPerformance = dcaDashboard.json?.dashboard?.dcaPerformance ?? [];
check("[dca] dashboard: only its own agency", dcaDashboard.status === 200 && dcaPerformance.length === 1 && dcaPerformance[0].agency.id === agencyId,
  `agencies=${dcaPerformance.length}`);
const dcaAgencyList = await req("GET", "/api/dca-agencies", { cookie: dc });
check("[dca] agencies: only its own", dcaAgencyList.status === 200 && dcaAgencyList.json?.agencies?.length === 1 && dcaAgencyList.json.agencies[0].id === agencyId,
  `count=${dcaAgencyList.json?.agencies?.length}`);
check("[dca] read own agency", (await req("GET", `/api/dca-agencies/${agencyId}`, { cookie: dc })).status === 200);
const dcaLogs = await req("GET", "/api/activity-logs", { cookie: dc });
check("[dca] activity: only its own org's rows", dcaLogs.status === 200 && dcaLogs.json.logs.length > 0 && dcaLogs.json.logs.every((l) => l.userRole?.startsWith("dca")),
  `roles=${[...new Set((dcaLogs.json?.logs ?? []).map((l) => l.userRole))]}`);

// DCA: allowed updates on own case
const dcaStatus = await setStatus(dc, newCase?.id, "contacted");
check("[dca] status change on own case", dcaStatus.status === 200 && dcaStatus.json?.case?.status === "contacted",
  `status=${dcaStatus.status} caseStatus=${dcaStatus.json?.case?.status}`);
const dcaNotes = await req("PATCH", `/api/cases/${newCase?.id}`, { cookie: dc, body: { notes: "smoke test" } });
check("[dca] PATCH notes on own case", dcaNotes.status === 200, `status=${dcaNotes.status}`);

// DCA: restrictions
const forbiddenChecks = [
  ["PATCH", `/api/cases/${newCase?.id}`, { tags: ["smoke"] }, "update disallowed field"],
  ["POST", `/api/cases/${newCase?.id}/allocate`, { mode: "unassign", reason: "x" }, "unassign own case"],
  ["POST", `/api/cases/${newCase?.id}/allocate`, { mode: "auto" }, "auto-allocate"],
  ["GET", `/api/cases/${newCase?.id}/allocation`, undefined, "read allocation decisions (Why this DCA?)"],
  ["POST", "/api/allocations/batch", {}, "batch allocation"],
  ["POST", "/api/engine/recompute", undefined, "full recompute"],
  ["POST", "/api/cases", { customerId, originalAmount: 1, overdueAmount: 1 }, "create case"],
  ["DELETE", `/api/cases/${newCase?.id}`, undefined, "delete case"],
  ["POST", "/api/customers", { name: "x" }, "create customer"],
  ["PATCH", `/api/customers/${customerId}`, { name: "x" }, "update customer"],
  ["DELETE", `/api/customers/${customerId}`, undefined, "delete customer"],
  ["PATCH", `/api/dca-agencies/${agencyId}`, { status: "active" }, "update agency"],
];
// Another tenant's or another agency's case is never found: 404, not 403.
for (const [method, url, body, label] of [
  ["GET", `/api/cases/${unassignedCase?.id}`, undefined, "read other case"],
  ["PATCH", `/api/cases/${unassignedCase?.id}`, { notes: "x" }, "update other case"],
  ["POST", `/api/cases/${unassignedCase?.id}/status`, { status: "escalated" }, "status change on other case"],
]) {
  const r = await req(method, url, { cookie: dc, body });
  check(`[dca] 404: ${label}`, r.status === 404 && r.json?.code === "not_found", `status=${r.status} error=${r.json?.error}`);
}
for (const [method, url, body, label] of forbiddenChecks) {
  const r = await req(method, url, { cookie: dc, body });
  check(`[dca] 403: ${label}`, r.status === 403 && r.json?.code === "forbidden", `status=${r.status} error=${r.json?.error}`);
}
const stillThere = await req("GET", `/api/cases/${newCase?.id}`, { cookie: ac });
check("case unchanged by forbidden DCA calls", !(stillThere.json?.case?.tags ?? []).includes("smoke") && stillThere.json?.case?.dcaAgencyId === agencyId
  && stillThere.json?.case?.status === "contacted");
const dcaScore = await req("GET", `/api/cases/${newCase?.id}/score`, { cookie: dc });
check("[dca] GET score explanation of own case -> 200", dcaScore.status === 200 && dcaScore.json?.score?.caseId === newCase?.id, `status=${dcaScore.status}`);

// ---------- middleware (pages) ----------
console.log("== middleware");
const agent = await login(demo.firstAgency.agents[0].email, process.env.DEMO_PASSWORD, "dca_agent");
check("agent login", agent.r.status === 200 && !!agent.cookie && agent.r.json?.user?.role === "dca_agent", `status=${agent.r.status}`);
await pages("agent", agent.cookie, ["/dca-performance", "/automation", "/audit-log"]);

const toLogin = (r) => r.status === 307 && new URL(r.headers.get("location"), BASE).pathname === "/login";
const clearsBoth = (r) => {
  const jar = cookiesFrom(r.headers);
  return jar.auth_token === "" && jar.auth_role === "";
};
const anon = await req("GET", "/cases");
check("signed out: /cases -> /login?next=/cases", toLogin(anon) && new URL(anon.headers.get("location"), BASE).searchParams.get("next") === "/cases",
  `location=${anon.headers.get("location")}`);
const sessionOnly = await req("GET", "/cases", { cookie: `auth_token=${agent.jar.auth_token}` });
check("session without role cookie -> /login, cookies cleared", toLogin(sessionOnly) && clearsBoth(sessionOnly), `status=${sessionOnly.status}`);
const [userId, , expires, signature] = agent.jar.auth_role.split(".");
for (const [label, value] of [
  ["role changed to enterprise_admin", `${userId}.enterprise_admin.${expires}.${signature}`],
  ["expiry changed", `${userId}.dca_agent.${Number(expires) + 86400}.${signature}`],
  ["signature changed", `${userId}.dca_agent.${expires}.${signature.slice(0, -2)}AA`],
  ["garbage", "not-a-cookie"],
]) {
  const r = await req("GET", "/dca-performance", { cookie: `auth_token=${agent.jar.auth_token}; auth_role=${value}` });
  check(`tampered role cookie (${label}) -> /login, cookies cleared`, toLogin(r) && clearsBoth(r), `status=${r.status} location=${r.headers.get("location")}`);
}
const signedInLogin = await req("GET", "/login", { cookie: dc });
check("signed in: /login -> /", signedInLogin.status === 307 && new URL(signedInLogin.headers.get("location"), BASE).pathname === "/",
  `status=${signedInLogin.status}`);

// ---------- tenant isolation ----------
// Ground truth is the admin's view (the enterprise sees every case). Each DCA
// user must see exactly its share: a manager the whole agency, an agent only
// the cases assigned to it. Everything else is 404, never 403.
console.log("== isolation");
const agent2 = await login(demo.firstAgency.agents[1].email, process.env.DEMO_PASSWORD, "dca_agent");
const managerB = await login(demo.secondAgency.manager.email, process.env.DEMO_PASSWORD, "dca_manager");
const agentB = await login(demo.secondAgency.agents[0].email, process.env.DEMO_PASSWORD, "dca_agent");
const managerC = await login(demo.thirdAgency.manager.email, process.env.DEMO_PASSWORD, "dca_manager");
const tenants = [
  ["manager A", dca], ["agent A1", agent], ["agent A2", agent2], ["manager B", managerB], ["agent B", agentB], ["manager C", managerC],
].map(([name, session]) => ({ name, cookie: session.cookie, user: session.r.json?.user }));
for (const t of tenants) check(`[${t.name}] login`, !!t.cookie && !!t.user?.agencyId, `role=${t.user?.role}`);
check("managers A and B are in different agencies", tenants[0].user?.agencyId !== tenants[3].user?.agencyId);

const allCases = (await req("GET", "/api/cases", { cookie: ac })).json?.cases ?? [];
const allAgencies = (await req("GET", "/api/dca-agencies", { cookie: ac })).json?.agencies ?? [];
const sameIds = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
// Every non-historical case, plus the first few historical ones (HIST-*).
const isHistory = (c) => c.caseNumber.startsWith("HIST-");
const sample = (list, n = 3) => [...list.filter((c) => !isHistory(c)), ...list.filter(isHistory).slice(0, n)];
check("historical cases are seeded (npm run db:seed-demo)", allCases.filter(isHistory).length >= 250, `count=${allCases.filter(isHistory).length}`);
const logIds = {};

for (const t of tenants) {
  const { name, cookie, user } = t;
  const isAgent = user?.role === "dca_agent";
  const mine = allCases.filter((c) => c.dcaAgencyId === user?.agencyId && (!isAgent || c.assignedAgentId === user?.id));
  const others = allCases.filter((c) => !mine.includes(c));
  const mineIds = mine.map((c) => c.id);
  const myCustomerIds = [...new Set(mine.map((c) => c.customerId))];
  const mineSample = sample(mine);
  const othersSample = sample(others);

  // cases
  const list = (await req("GET", "/api/cases", { cookie })).json?.cases ?? [];
  check(`[${name}] cases list = ${isAgent ? "own assigned cases" : "whole agency"}`, mine.length > 0 && sameIds(list.map((c) => c.id), mineIds),
    `got=${list.map((c) => c.caseNumber)} expected=${mine.map((c) => c.caseNumber)}`);
  for (const c of mineSample) {
    const reads = await Promise.all(["", "/notes", "/contacts", "/timeline", "/payments", "/score"].map((p) => req("GET", `/api/cases/${c.id}${p}`, { cookie })));
    check(`[${name}] GET own case ${c.caseNumber} + notes, contacts, timeline, payments, score`, reads.every((r) => r.status === 200), `statuses=${reads.map((r) => r.status)}`);
    const allocation = await req("GET", `/api/cases/${c.id}/allocation`, { cookie });
    check(`[${name}] 403: Why this DCA? on own case ${c.caseNumber} (admin only)`, allocation.status === 403, `status=${allocation.status}`);
  }
  for (const c of othersSample) {
    const read = await req("GET", `/api/cases/${c.id}`, { cookie });
    // notes is a field DCA users may write; sending the current value changes nothing even on a leak.
    const write = await req("PATCH", `/api/cases/${c.id}`, { cookie, body: { notes: c.notes } });
    // A status the workflow allows nowhere from an open case, so a leak would still change nothing.
    const status = await setStatus(cookie, c.id, "closed");
    check(`[${name}] 404: GET + PATCH + status on case ${c.caseNumber}`, read.status === 404 && write.status === 404 && status.status === 404,
      `get=${read.status} patch=${write.status} status=${status.status}`);
    const children = await Promise.all([
      req("GET", `/api/cases/${c.id}/notes`, { cookie }),
      req("GET", `/api/cases/${c.id}/contacts`, { cookie }),
      req("GET", `/api/cases/${c.id}/timeline`, { cookie }),
      req("POST", `/api/cases/${c.id}/notes`, { cookie, body: { content: "smoke isolation" } }),
      req("POST", `/api/cases/${c.id}/contacts`, { cookie, body: { channel: "call", outcome: "no_answer" } }),
      req("GET", `/api/cases/${c.id}/payments`, { cookie }),
      req("POST", `/api/cases/${c.id}/payments`, { cookie, body: { amount: "0.01", paymentMethod: "cash" } }),
      req("GET", `/api/cases/${c.id}/score`, { cookie }),
    ]);
    if (!isAgent) {
      const assign = await req("POST", `/api/cases/${c.id}/assignee`, { cookie, body: { agentId: null } });
      check(`[${name}] 404: assign an agent on case ${c.caseNumber}`, assign.status === 404, `status=${assign.status}`);
    }
    check(`[${name}] 404: notes, contacts, timeline, payments (read + write), score on case ${c.caseNumber}`, children.every((r) => r.status === 404),
      `statuses=${children.map((r) => r.status)}`);
  }
  const dash = (await req("GET", "/api/dashboard", { cookie })).json?.dashboard;
  check(`[${name}] dashboard counts only its cases`, dash?.dashboardMetrics?.totalCases === mine.length
    && dash?.dcaPerformance?.every((p) => p.agency.id === user?.agencyId), `total=${dash?.dashboardMetrics?.totalCases}`);

  // customers: only those with a visible case; nested cases scoped too
  const customers = (await req("GET", "/api/customers", { cookie })).json?.customers ?? [];
  check(`[${name}] customers list = customers of its cases`, sameIds(customers.map((c) => c.id), myCustomerIds),
    `got=${customers.length} expected=${myCustomerIds.length}`);
  for (const id of [...new Set(mineSample.map((c) => c.customerId))]) {
    const r = await req("GET", `/api/customers/${id}`, { cookie });
    const nested = r.json?.customer?.cases ?? [];
    check(`[${name}] GET own customer, nested cases scoped`, r.status === 200 && nested.every((c) => mineIds.includes(c.id)),
      `status=${r.status} nested=${nested.length}`);
  }
  for (const id of [...new Set(othersSample.map((c) => c.customerId))].filter((id) => !myCustomerIds.includes(id))) {
    const r = await req("GET", `/api/customers/${id}`, { cookie });
    check(`[${name}] 404: GET other customer`, r.status === 404, `status=${r.status}`);
  }

  // agencies: only its own; nested cases scoped
  const agencies = (await req("GET", "/api/dca-agencies", { cookie })).json?.agencies ?? [];
  check(`[${name}] agencies list = own agency`, sameIds(agencies.map((a) => a.id), [user?.agencyId]), `count=${agencies.length}`);
  const own = await req("GET", `/api/dca-agencies/${user?.agencyId}`, { cookie });
  const ownNested = own.json?.agency?.cases ?? [];
  check(`[${name}] GET own agency, nested cases scoped`, own.status === 200 && ownNested.every((c) => mineIds.includes(c.id)),
    `status=${own.status} nested=${ownNested.length}`);
  for (const a of allAgencies.filter((a) => a.id !== user?.agencyId)) {
    const r = await req("GET", `/api/dca-agencies/${a.id}`, { cookie });
    check(`[${name}] 404: GET agency ${a.agencyName}`, r.status === 404, `status=${r.status}`);
  }

  // activity: an agent sees only its own rows
  const logs = (await req("GET", "/api/activity-logs?limit=500", { cookie })).json?.logs ?? [];
  logIds[name] = logs;
  check(`[${name}] activity list not empty`, logs.length > 0);
  if (isAgent) check(`[${name}] activity: only its own rows`, logs.every((l) => l.userId === user?.id));
  const asOther = await req("GET", `/api/activity-logs?userId=${tenants.find((o) => o.user?.agencyId !== user?.agencyId)?.user?.id}`, { cookie });
  check(`[${name}] activity filtered by another agency's user is empty`, asOther.status === 200 && asOther.json?.logs?.length === 0,
    `count=${asOther.json?.logs?.length}`);
}
const overlap = (a, b) => logIds[a].filter((l) => logIds[b].some((m) => m.id === l.id)).length;
check("activity: managers A and B share no rows", overlap("manager A", "manager B") === 0);
check("activity: agents A1 and A2 share no rows", overlap("agent A1", "agent A2") === 0);
// The manager's list is capped at 500 rows, so compare only the period it covers.
const managerSince = logIds["manager A"].at(-1)?.createdAt ?? "";
const recentA1 = logIds["agent A1"].filter((l) => l.createdAt > managerSince);
check("activity: agent A1's rows are within manager A's", recentA1.length > 0
  && recentA1.every((l) => logIds["manager A"].some((m) => m.id === l.id)), `recent=${recentA1.length}`);
const unchanged = (await req("GET", "/api/cases", { cookie: ac })).json?.cases ?? [];
check("no case changed by the isolation checks", allCases.every((c) => unchanged.find((u) => u.id === c.id)?.updatedAt === c.updatedAt));

// ---------- workflow (docs/PLAN.md section 6) ----------
// A fresh case allocated to agency A walks the transition table. 409 for a
// step that does not exist, 403 for a step the role may not make, 400 for a
// missing reason, 404 for another tenant.
console.log("== workflow");
const [mgrA, , , mgrB] = tenants;
const wf = await createAllocated({ customerId, originalAmount: 1000, overdueAmount: 1000, notes: "smoke test workflow" }, agencyId);
check("workflow case created allocated", wf?.status === "allocated", `status=${wf?.status}`);
const smokeCases = [newCase?.id, wf?.id];
const step = async (label, who, status, reason, expected, expectedStatus) => {
  const r = await setStatus(who, wf?.id, status, reason);
  const code = expected === 409 ? "invalid_transition" : expected === 403 ? "forbidden" : expected === 400 ? "bad_request" : expected === 404 ? "not_found" : undefined;
  check(`${label} -> ${expected}`, r.status === expected && (!code || r.json?.code === code)
    && (!expectedStatus || r.json?.case?.status === expectedStatus), `status=${r.status} code=${r.json?.code} caseStatus=${r.json?.case?.status} error=${r.json?.error}`);
};
const step2 = async (label, who, id, status, expected, expectedStatus, reason) => {
  const r = await setStatus(who, id, status, reason);
  check(`${label} -> ${expected}`, r.status === expected && (!expectedStatus || r.json?.case?.status === expectedStatus),
    `status=${r.status} code=${r.json?.code} caseStatus=${r.json?.case?.status} error=${r.json?.error}`);
};
await step("[manager B] allocated -> contacted (other agency)", mgrB.cookie, "contacted", undefined, 404);
await step("[admin] allocated -> contacted (agency only)", ac, "contacted", undefined, 403);
await step("[manager A] allocated -> negotiating (skips contacted)", mgrA.cookie, "negotiating", undefined, 409);
await step("[manager A] allocated -> allocated (same status)", mgrA.cookie, "allocated", undefined, 409);
await step("[manager A] allocated -> contacted", mgrA.cookie, "contacted", undefined, 200, "contacted");
await step("[manager A] contacted -> resolved (no such step)", mgrA.cookie, "resolved", "x", 409);
await step("[manager A] contacted -> negotiating", mgrA.cookie, "negotiating", undefined, 200, "negotiating");
await step("[manager A] negotiating -> resolved (admin only)", mgrA.cookie, "resolved", "settled", 403);
await step("[admin] negotiating -> resolved without reason", ac, "resolved", undefined, 400);
await step("[manager A] negotiating -> payment_plan", mgrA.cookie, "payment_plan", undefined, 200, "payment_plan");
await step("[manager A] payment_plan -> escalated", mgrA.cookie, "escalated", undefined, 200, "escalated");
const escalatedNow = (await req("GET", `/api/cases/${wf?.id}`, { cookie: ac })).json?.case;
check("escalated case: isEscalated and stage follow the status", escalatedNow?.isEscalated === true && escalatedNow?.stage === "escalated",
  `isEscalated=${escalatedNow?.isEscalated} stage=${escalatedNow?.stage}`);
await step("[manager A] escalated -> legal_review (admin only)", mgrA.cookie, "legal_review", undefined, 403);
await step("[admin] escalated -> legal_review", ac, "legal_review", undefined, 200, "legal_review");
await step("[manager A] legal_review -> negotiating (no such step)", mgrA.cookie, "negotiating", undefined, 409);
await step("[admin] legal_review -> written_off without reason", ac, "written_off", undefined, 400);
await step("[admin] legal_review -> written_off", ac, "written_off", "smoke test write-off", 200, "written_off");
const realloc = await override(wf?.id, mgrB.user?.agencyId);
check("allocate a written-off case -> 409", realloc.status === 409 && realloc.json?.code === "invalid_transition", `status=${realloc.status}`);
await step("[manager A] reopen (admin only)", mgrA.cookie, "allocated", "x", 403);
await step("[admin] reopen to unassigned while it has an agency", ac, "unassigned", "x", 409);
await step("[admin] reopen without reason", ac, "allocated", undefined, 400);
await step("[admin] reopen -> allocated", ac, "allocated", "smoke test reopen", 200, "allocated");
const reopened = (await req("GET", `/api/cases/${wf?.id}`, { cookie: ac })).json?.case;
check("reopened case is no longer escalated", reopened?.isEscalated === false && reopened?.stage === "initial_contact", `stage=${reopened?.stage}`);
const wfLogs = (await req("GET", "/api/activity-logs?limit=50", { cookie: ac })).json?.logs ?? [];
const writeOff = wfLogs.find((l) => l.entityId === wf?.id && l.action === "write_off");
check("write-off audit row keeps the reason", writeOff?.newValues?.reason === "smoke test write-off", `action=${writeOff?.action}`);
check("reopen audit row", wfLogs.some((l) => l.entityId === wf?.id && l.action === "reopen"));
await step("[manager A] allocated -> contacted after reopen", mgrA.cookie, "contacted", undefined, 200, "contacted");
const unassignContacted = await allocate(ac, wf?.id, { mode: "unassign", reason: "smoke test" });
check("unassign after contact -> 409", unassignContacted.status === 409 && unassignContacted.json?.code === "invalid_transition", `status=${unassignContacted.status}`);
const moved = await override(wf?.id, mgrB.user?.agencyId);
check("re-allocate to agency B resets to allocated", moved.status === 200 && moved.json?.case?.status === "allocated" && moved.json?.case?.assignedAgentId === null,
  `status=${moved.status} caseStatus=${moved.json?.case?.status}`);
check("[manager A] loses the re-allocated case", (await req("GET", `/api/cases/${wf?.id}`, { cookie: mgrA.cookie })).status === 404);
await step("[manager B] allocated -> contacted on the re-allocated case", mgrB.cookie, "contacted", undefined, 200, "contacted");

// ---------- notes, contact attempts, timeline ----------
console.log("== case activity");
const act = await createAllocated({ customerId, originalAmount: 2000, overdueAmount: 2000, notes: "smoke test activity" }, agencyId);
smokeCases.push(act?.id);
const caseUrl = `/api/cases/${act?.id}`;
const contact = (cookie, body) => req("POST", `${caseUrl}/contacts`, { cookie, body });
const noAnswer = await contact(mgrA.cookie, { channel: "call", outcome: "no_answer", notes: "smoke" });
const afterNoAnswer = (await req("GET", caseUrl, { cookie: ac })).json?.case;
check("[manager A] log no_answer -> 201, case stays allocated", noAnswer.status === 201 && noAnswer.json?.caseStatus === "allocated"
  && afterNoAnswer?.contactAttempts === 1 && !!afterNoAnswer?.lastContact, `status=${noAnswer.status} caseStatus=${noAnswer.json?.caseStatus} attempts=${afterNoAnswer?.contactAttempts}`);
const reached = await contact(mgrA.cookie, { channel: "visit", outcome: "promise_to_pay" });
check("[manager A] first reached contact moves allocated -> contacted", reached.status === 201 && reached.json?.caseStatus === "contacted",
  `status=${reached.status} caseStatus=${reached.json?.caseStatus}`);
const pNoAnswer = Number(noAnswer.json?.scores?.recoveryProbability);
const pPromise = Number(reached.json?.scores?.recoveryProbability);
check("contact responses carry the case's new probability and priority", pNoAnswer > 0 && Number.isInteger(reached.json?.scores?.priorityScore),
  `scores=${JSON.stringify(reached.json?.scores)}`);
check("a promise to pay raises the probability after a failed contact", pPromise > pNoAnswer, `no_answer=${pNoAnswer} promise=${pPromise}`);
const actScore = (await req("GET", `${caseUrl}/score`, { cookie: mgrA.cookie })).json?.score;
const adj = Object.fromEntries((actScore?.probability?.adjustments ?? []).map((a) => [a.factor, a]));
check("score explanation: base segment and the three adjustments in order", actScore?.open === true && typeof actScore?.probability?.base?.segment?.label === "string"
  && (actScore?.probability?.adjustments ?? []).map((a) => a.factor).join() === "credit,promises,failed_streak",
  `factors=${(actScore?.probability?.adjustments ?? []).map((a) => a.factor)}`);
check("score explanation counts the promise and no failed streak", adj.promises?.value === 1 && adj.failed_streak?.value === 0 && adj.promises?.points > 0
  && /pts$/.test(adj.promises?.text ?? ""), JSON.stringify(adj.promises));
check("score explanation matches the stored probability", Math.abs(Number(actScore?.recoveryProbability) - actScore?.probability?.probability) < 0.00005,
  `stored=${actScore?.recoveryProbability} explained=${actScore?.probability?.probability}`);
const contactLogs = (await req("GET", "/api/activity-logs?limit=20&action=contact", { cookie: ac })).json?.logs ?? [];
check("contact audit rows include the new probability", contactLogs.filter((l) => l.newValues?.caseId === act?.id).every((l) => typeof l.newValues?.recoveryProbability === "string")
  && contactLogs.some((l) => l.newValues?.caseId === act?.id));
const adminContact = await contact(ac, { channel: "call", outcome: "reached" });
check("[admin] log contact -> 403 (agency only)", adminContact.status === 403, `status=${adminContact.status}`);
for (const [label, body] of [
  ["unknown channel", { channel: "sms", outcome: "reached" }],
  ["unknown outcome", { channel: "call", outcome: "maybe" }],
  ["contact in the future", { channel: "call", outcome: "reached", attemptedAt: new Date(Date.now() + 86400000).toISOString() }],
]) {
  const r = await contact(mgrA.cookie, body);
  check(`400: ${label}`, r.status === 400 && r.json?.code === "bad_request", `status=${r.status}`);
}
const contacts = (await req("GET", `${caseUrl}/contacts`, { cookie: mgrA.cookie })).json?.contacts ?? [];
check("[manager A] contact list, newest first, with agent", contacts.length === 2 && contacts[0].outcome === "promise_to_pay" && contacts[0].agent?.id === mgrA.user?.id,
  `count=${contacts.length}`);

const note = (cookie, body) => req("POST", `${caseUrl}/notes`, { cookie, body });
check("[manager A] add note -> 201", (await note(mgrA.cookie, { content: "smoke note from manager" })).status === 201);
check("[manager A] private note -> 403", (await note(mgrA.cookie, { content: "x", isPrivate: true })).status === 403);
check("[admin] private note -> 201", (await note(ac, { content: "smoke private admin note", isPrivate: true })).status === 201);
check("400: empty note", (await note(ac, { content: "  " })).status === 400);
check("400: system note type", (await note(ac, { content: "x", noteType: "system" })).status === 400);
const adminNotes = (await req("GET", `${caseUrl}/notes`, { cookie: ac })).json?.notes ?? [];
const mgrNotes = (await req("GET", `${caseUrl}/notes`, { cookie: mgrA.cookie })).json?.notes ?? [];
check("[admin] sees both notes", adminNotes.length === 2 && adminNotes.some((n) => n.isPrivate), `count=${adminNotes.length}`);
check("[manager A] does not see the private note", mgrNotes.length === 1 && mgrNotes.every((n) => !n.isPrivate), `count=${mgrNotes.length}`);
const mgrDetail = (await req("GET", caseUrl, { cookie: mgrA.cookie })).json?.case;
check("[manager A] case detail hides the private note, lists contacts", mgrDetail?.caseNotes?.length === 1 && mgrDetail?.contacts?.length === 2,
  `notes=${mgrDetail?.caseNotes?.length} contacts=${mgrDetail?.contacts?.length}`);
const mgrTimeline = (await req("GET", `${caseUrl}/timeline`, { cookie: mgrA.cookie })).json?.items ?? [];
const kinds = new Set(mgrTimeline.map((i) => i.kind));
check("[manager A] timeline has events, notes and contacts, newest first",
  ["event", "note", "contact"].every((k) => kinds.has(k)) && mgrTimeline.every((i, n) => n === 0 || mgrTimeline[n - 1].at >= i.at), `kinds=${[...kinds]}`);
check("[manager A] timeline hides the private note", !mgrTimeline.some((i) => i.kind === "note" && i.details?.isPrivate));
check("[manager A] timeline shows the admin's allocation", mgrTimeline.some((i) => i.kind === "event" && i.actor?.role === "enterprise_admin"));
const bTimeline = (await req("GET", `/api/cases/${wf?.id}/timeline`, { cookie: mgrB.cookie })).json?.items ?? [];
const aTimeline = (await req("GET", `/api/cases/${wf?.id}/timeline`, { cookie: ac })).json?.items ?? [];
check("re-allocated case: admin's timeline shows agency A's steps", aTimeline.some((i) => i.actor?.id === mgrA.user?.id));
check("re-allocated case: manager B's timeline hides agency A's steps", bTimeline.length > 0 && !bTimeline.some((i) => i.actor?.id === mgrA.user?.id),
  `items=${bTimeline.length}`);
for (const [to, reason] of [["escalated"], ["legal_review"], ["written_off", "smoke test"]]) await setStatus(ac, act?.id, to, reason);
const closedContact = await contact(mgrA.cookie, { channel: "call", outcome: "reached" });
check("contact on a written-off case -> 409", closedContact.status === 409 && closedContact.json?.code === "conflict", `status=${closedContact.status}`);
check("note on a written-off case is still allowed", (await note(mgrA.cookie, { content: "smoke note after write-off" })).status === 201);

// ---------- payments, close and archive ----------
console.log("== payments");
const pc = await createAllocated({ customerId, originalAmount: 1200, overdueAmount: 1000, notes: "smoke test payments" }, agencyId);
smokeCases.push(pc?.id);
const payUrl = `/api/cases/${pc?.id}/payments`;
const pay = (cookie, amount, extra = {}) => req("POST", payUrl, { cookie, body: { amount, paymentMethod: "upi", ...extra } });
const paidNow = async () => (await req("GET", `/api/cases/${pc?.id}`, { cookie: ac })).json?.case;
const first = await pay(ac, 100);
check("[admin] payment of 100 -> 201", first.status === 201 && first.json?.case?.paidAmount === "100.00" && first.json?.payment?.amount === "100.00",
  `status=${first.status} paid=${first.json?.case?.paidAmount}`);
check("[manager B] payment on agency A's case -> 404", (await pay(mgrB.cookie, 1)).status === 404);
const firstPayLog = ((await req("GET", "/api/activity-logs?limit=10&action=payment", { cookie: ac })).json?.logs ?? []).find((l) => l.newValues?.caseId === pc?.id);
check("payment audit row includes the new probability", typeof firstPayLog?.newValues?.recoveryProbability === "string", JSON.stringify(firstPayLog?.newValues ?? null));
for (const [label, amount, extra] of [
  ["zero amount", 0], ["negative amount", -5], ["three decimals", "10.123"], ["text amount", "ten"],
  ["unknown method", 10, { paymentMethod: "crypto" }],
  ["payment dated in the future", 10, { paymentDate: new Date(Date.now() + 86400000).toISOString() }],
]) {
  const r = await pay(mgrA.cookie, amount, extra);
  check(`400: ${label}`, r.status === 400 && r.json?.code === "bad_request", `status=${r.status}`);
}
const over = await pay(mgrA.cookie, "900.01");
check("overpayment (900.01 of 900.00 outstanding) -> 409", over.status === 409 && over.json?.code === "conflict" && over.json?.details?.outstanding === "900.00",
  `status=${over.status} details=${JSON.stringify(over.json?.details)}`);
check("overpayment changed nothing", (await paidNow())?.paidAmount === "100.00");
// Race: two payments of 600 against 900 outstanding. The case row lock lets
// exactly one through; the other sees the new balance and is refused.
const race = await Promise.all([pay(mgrA.cookie, 600), pay(ac, 600)]);
const raceCodes = race.map((r) => r.status).sort().join(",");
check("race: two concurrent 600 payments -> one 201, one 409", raceCodes === "201,409", `statuses=${raceCodes}`);
check("race: paid amount counts the winner once", (await paidNow())?.paidAmount === "700.00", `paid=${(await paidNow())?.paidAmount}`);
// Three concurrent payments that together pay exactly the rest: no update lost.
const rest = await Promise.all([pay(mgrA.cookie, 100), pay(mgrA.cookie, 100), pay(ac, 100)]);
const settled = await paidNow();
check("three concurrent 100 payments -> all 201", rest.every((r) => r.status === 201), `statuses=${rest.map((r) => r.status)}`);
check("fully paid case resolved automatically", settled?.paidAmount === "1000.00" && settled?.status === "resolved",
  `paid=${settled?.paidAmount} status=${settled?.status}`);
check("exactly one payment reports the resolve", rest.filter((r) => r.json?.case?.status === "resolved").length === 1);
const afterResolve = await pay(mgrA.cookie, 1);
check("payment on a resolved case -> 409", afterResolve.status === 409 && afterResolve.json?.code === "conflict", `status=${afterResolve.status}`);
const payments = (await req("GET", payUrl, { cookie: mgrA.cookie })).json?.payments ?? [];
check("payments list: 5 rows adding up to the paid amount", payments.length === 5
  && payments.reduce((sum, p) => sum + Math.round(Number(p.amount) * 100), 0) === 100000, `count=${payments.length}`);
const payLogs = (await req("GET", "/api/activity-logs?limit=100", { cookie: ac })).json?.logs ?? [];
check("audit: a payment row per payment and one automatic resolve",
  payLogs.filter((l) => l.action === "payment" && l.newValues?.caseId === pc?.id).length === 5
  && payLogs.filter((l) => l.action === "resolve" && l.entityId === pc?.id).length === 1);
const payTimeline = (await req("GET", `/api/cases/${pc?.id}/timeline`, { cookie: mgrA.cookie })).json?.items ?? [];
check("timeline lists the payments", payTimeline.filter((i) => i.kind === "payment").length === 5);

await step2("[manager A] resolved -> closed (admin only)", mgrA.cookie, pc?.id, "closed", 403);
await step2("[admin] resolved -> closed", ac, pc?.id, "closed", 200, "closed");
const closedCase = (await req("GET", `/api/cases/${pc?.id}`, { cookie: ac })).json?.case;
check("closed case has closedAt", !!closedCase?.closedAt);
await step2("[admin] closed -> closed again", ac, pc?.id, "closed", 409);
await step2("[admin] reopen a closed case (closed is final)", ac, pc?.id, "allocated", 409, undefined, "x");
const archiveOf = async (cookie) => (await req("GET", "/api/cases/archive?pageSize=100", { cookie })).json?.archived ?? [];
const adminArchive = await archiveOf(ac);
const row = adminArchive.find((a) => a.caseId === pc?.id);
check("[admin] archive row for the closed case", row?.caseNumber === pc?.caseNumber && row?.resolutionType === "full_payment"
  && row?.recoveredAmount === "1000.00" && row?.recoveryPercentage === "100.00" && row?.dcaAgencyId === agencyId, JSON.stringify(row ?? null));
for (const t of tenants) {
  const archived = await archiveOf(t.cookie);
  const mineOnly = archived.every((a) => a.dcaAgencyId === t.user?.agencyId);
  const seesRow = archived.some((a) => a.caseId === pc?.id);
  const shouldSee = t.name === "manager A";
  check(`[${t.name}] archive: only its own, ${shouldSee ? "includes" : "excludes"} the closed case`, mineOnly && seesRow === shouldSee,
    `count=${archived.length}`);
}
const archivePage = async (cookie, query) => (await req("GET", `/api/cases/archive${query}`, { cookie })).json;
const firstPage = await archivePage(ac, "");
const page1 = await archivePage(ac, "?page=1&pageSize=5");
const page2 = await archivePage(ac, "?page=2&pageSize=5");
check("[admin] archive pages: 10 by default, newest first, with the total; pages do not overlap",
  firstPage?.archived?.length === Math.min(10, firstPage?.total) && firstPage?.page === 1 && firstPage?.pageSize === 10
  && firstPage.archived.every((a, i, all) => i === 0 || new Date(all[i - 1].closedAt) >= new Date(a.closedAt))
  && page1?.archived?.length === 5 && page2?.archived?.length === 5 && page1.total === firstPage.total
  && !page2.archived.some((a) => page1.archived.some((b) => b.id === a.id)),
  `total=${firstPage?.total} sizes=${firstPage?.archived?.length}/${page1?.archived?.length}/${page2?.archived?.length}`);
const mgrArchiveTotal = (await archivePage(mgrA.cookie, "?pageSize=1"))?.total;
check("[manager A] archive total counts only its agency's rows", mgrArchiveTotal > 0 && mgrArchiveTotal < firstPage?.total,
  `manager=${mgrArchiveTotal} admin=${firstPage?.total}`);
for (const query of ["?pageSize=0", "?pageSize=101", "?page=0", "?page=x"]) {
  check(`archive ${query} -> 400`, (await req("GET", `/api/cases/archive${query}`, { cookie: ac })).status === 400);
}

// ---------- agents and assignment ----------
console.log("== agents");
const [, agentA1, agentA2, , agentOfB] = tenants;
const agentList = async (cookie) => req("GET", "/api/agents", { cookie });
const listA = (await agentList(mgrA.cookie)).json?.agents ?? [];
const listB = (await agentList(mgrB.cookie)).json?.agents ?? [];
check("[manager A] agents: exactly agent A1 and A2", sameIds(listA.map((a) => a.id), [agentA1.user?.id, agentA2.user?.id]), `got=${listA.map((a) => a.email)}`);
check("[manager B] agents: exactly agent B", sameIds(listB.map((a) => a.id), [agentOfB.user?.id]), `got=${listB.map((a) => a.email)}`);
for (const [label, cookie] of [["admin", ac], ["agent A1", agentA1.cookie]]) {
  const r = await agentList(cookie);
  check(`[${label}] GET /api/agents -> 403`, r.status === 403, `status=${r.status}`);
}
const ag = await createAllocated({ customerId, originalAmount: 500, overdueAmount: 500, notes: "smoke test agents" }, agencyId);
smokeCases.push(ag?.id);
const agUrl = `/api/cases/${ag?.id}`;
const assign = (cookie, agentId) => req("POST", `${agUrl}/assignee`, { cookie, body: { agentId } });
const sees = async (t) => (await req("GET", agUrl, { cookie: t.cookie })).status === 200;
check("[agent A1] cannot see an unassigned agency case", !(await sees(agentA1)));
for (const [label, agentId] of [
  ["agent of another agency", agentOfB.user?.id], ["a manager, not an agent", mgrA.user?.id], ["unknown user", "00000000-0000-4000-8000-000000000000"],
]) {
  const r = await assign(mgrA.cookie, agentId);
  check(`[manager A] assign ${label} -> 400`, r.status === 400, `status=${r.status}`);
}
check("[manager B] assign on agency A's case -> 404", (await assign(mgrB.cookie, agentOfB.user?.id)).status === 404);
for (const [label, cookie] of [["admin", ac], ["agent A1", agentA1.cookie]]) {
  const r = await assign(cookie, agentA1.user?.id);
  check(`[${label}] assign -> 403 (managers only)`, r.status === 403, `status=${r.status}`);
}
const toA1 = await assign(mgrA.cookie, agentA1.user?.id);
check("[manager A] assign to agent A1 -> 200", toA1.status === 200 && toA1.json?.case?.assignedAgentId === agentA1.user?.id, `status=${toA1.status}`);
check("[agent A1] now sees the case; agent A2 does not", (await sees(agentA1)) && !(await sees(agentA2)));
check("[agent A1] the case is in its list", ((await req("GET", "/api/cases", { cookie: agentA1.cookie })).json?.cases ?? []).some((c) => c.id === ag?.id));
await step2("[agent A2] status change on a colleague's case", agentA2.cookie, ag?.id, "contacted", 404);
await step2("[agent A1] allocated -> contacted on its case", agentA1.cookie, ag?.id, "contacted", 200, "contacted");
await step2("[agent A1] contacted -> escalated (manager or admin)", agentA1.cookie, ag?.id, "escalated", 403);
await step2("[agent A1] contacted -> negotiating", agentA1.cookie, ag?.id, "negotiating", 200, "negotiating");
const a1Contact = await req("POST", `${agUrl}/contacts`, { cookie: agentA1.cookie, body: { channel: "email", outcome: "promise_to_pay" } });
check("[agent A1] logs a contact -> 201", a1Contact.status === 201, `status=${a1Contact.status}`);
const a1Pay = await req("POST", `${agUrl}/payments`, { cookie: agentA1.cookie, body: { amount: 200, paymentMethod: "cash" } });
check("[agent A1] records a partial payment -> 201", a1Pay.status === 201 && a1Pay.json?.case?.paidAmount === "200.00", `status=${a1Pay.status}`);
const a1Activity = (await req("GET", "/api/activity-logs?limit=20", { cookie: agentA1.cookie })).json?.logs ?? [];
check("[agent A1] activity shows its own contact and payment", ["contact", "payment"].every((a) => a1Activity.some((l) => l.action === a)));
const toA2 = await assign(mgrA.cookie, agentA2.user?.id);
check("[manager A] reassign to agent A2 -> 200", toA2.status === 200, `status=${toA2.status}`);
check("[agent A1] loses the case; agent A2 sees it", !(await sees(agentA1)) && (await sees(agentA2)));
const back = await assign(mgrA.cookie, null);
check("[manager A] take the case back -> 200, no agent", back.status === 200 && back.json?.case?.assignedAgentId === null, `status=${back.status}`);
check("neither agent sees it any more", !(await sees(agentA1)) && !(await sees(agentA2)));
const agLogs = (await req("GET", "/api/activity-logs?limit=50", { cookie: mgrA.cookie })).json?.logs ?? [];
check("audit: three assign_agent rows", agLogs.filter((l) => l.action === "assign_agent" && l.entityId === ag?.id).length === 3);
await assign(mgrA.cookie, agentA1.user?.id);
for (const [to, reason] of [["escalated"], ["legal_review"], ["written_off", "smoke test"]]) await setStatus(ac, ag?.id, to, reason);
const closedAssign = await assign(mgrA.cookie, agentA2.user?.id);
check("assign on a written-off case -> 409", closedAssign.status === 409, `status=${closedAssign.status}`);

// ---------- engine: scoring, allocation, recompute ----------
// docs/PLAN.md section 5. Two fresh unassigned cases go through auto,
// override, unassign and batch allocation; a paused agency created here is
// refused for overrides and skipped by auto-allocation.
console.log("== engine");
const engineCase = async (notes) => {
  const c = (await req("POST", "/api/cases", { cookie: ac, body: { customerId, originalAmount: 30000, overdueAmount: 30000, notes } })).json?.case;
  smokeCases.push(c?.id);
  return c;
};
const e1 = await engineCase("smoke test engine 1");
const e2 = await engineCase("smoke test engine 2");
const paused = (await req("POST", "/api/dca-agencies", { cookie: ac, body: { agencyName: "Smoke Paused Agency", status: "paused", specializations: ["consumer"] } })).json?.agency;
check("[admin] create a paused agency for the checks", !!paused?.id && paused?.status === "paused" && paused?.specialization === "consumer",
  `status=${paused?.status} specialization=${paused?.specialization}`);
const agencyCount = (await req("GET", "/api/dca-agencies", { cookie: ac })).json?.agencies?.length;

const previewRes = await req("GET", `/api/cases/${e1?.id}/allocation`, { cookie: ac });
const preview = previewRes.json?.preview;
check("[admin] allocation preview for an unassigned case: every agency scored, no decision stored",
  previewRes.status === 200 && previewRes.json?.decisions?.length === 0 && preview?.scores?.length === agencyCount
  && preview.scores.some((s) => s.agencyId === preview.recommendedAgencyId && s.eligible),
  `status=${previewRes.status} rows=${preview?.scores?.length} recommended=${preview?.recommendedAgencyId}`);
const auto1 = await allocate(ac, e1?.id, { mode: "auto" });
const table = auto1.json?.decision?.scores ?? [];
const best = table.filter((s) => s.eligible).sort((a, b) => b.fit - a.fit)[0];
check("auto-allocate -> 200, allocated to the best eligible fit", auto1.status === 200 && auto1.json?.allocated === true
  && auto1.json?.case?.status === "allocated" && auto1.json?.case?.dcaAgencyId === best?.agencyId && auto1.json?.decision?.method === "auto"
  && auto1.json?.decision?.chosenAgencyName === best?.agencyName,
  `status=${auto1.status} chosen=${auto1.json?.decision?.chosenAgencyName} best=${best?.agencyName}`);
check("decision stores the score table for every agency", table.length === agencyCount
  && table.every((s) => ["recoveryRate", "slaCompliance", "specializationMatch", "capacityHeadroom", "fit", "load", "capacity"].every((k) => typeof s[k] === "number")),
  `rows=${table.length} agencies=${agencyCount}`);
check("the paused agency is in the table but not eligible", table.some((s) => s.agencyId === paused?.id && !s.eligible && s.ineligibleReason === "not_active"));
const auto1Again = await allocate(ac, e1?.id, { mode: "auto" });
check("auto-allocate an allocated case -> 409", auto1Again.status === 409 && auto1Again.json?.code === "invalid_transition", `status=${auto1Again.status}`);
const toPaused = await override(e1?.id, paused?.id);
check("override to a paused agency -> 409", toPaused.status === 409 && toPaused.json?.code === "conflict", `status=${toPaused.status} error=${toPaused.json?.error}`);
const sameAgency = await override(e1?.id, auto1.json?.case?.dcaAgencyId);
check("override to the agency it already has -> 409", sameAgency.status === 409, `status=${sameAgency.status}`);
const other = table.find((s) => s.agencyId !== auto1.json?.case?.dcaAgencyId && s.status === "active");
const overridden = await override(e1?.id, other?.agencyId, "smoke: customer asked for this agency");
check("override with a reason -> 200, allocated to the chosen agency", overridden.status === 200 && overridden.json?.case?.dcaAgencyId === other?.agencyId
  && overridden.json?.decision?.method === "override" && overridden.json?.decision?.reason === "smoke: customer asked for this agency"
  && overridden.json?.decision?.scores?.length === agencyCount, `status=${overridden.status}`);
const why = await req("GET", `/api/cases/${e1?.id}/allocation`, { cookie: ac });
check("[admin] Why this DCA?: both decisions, newest first, with scores", why.status === 200 && why.json?.decisions?.length === 2
  && why.json.decisions[0].method === "override" && why.json.decisions[1].method === "auto" && why.json.decisions[0].decidedBy?.role === "enterprise_admin"
  && why.json.decisions[0].chosenAgencyName === other?.agencyName, `count=${why.json?.decisions?.length}`);
const unassign = await allocate(ac, e1?.id, { mode: "unassign", reason: "smoke test" });
check("unassign with a reason -> 200, unassigned", unassign.status === 200 && unassign.json?.case?.status === "unassigned" && unassign.json?.case?.dcaAgencyId === null,
  `status=${unassign.status}`);
check("unassign an unassigned case -> 409", (await allocate(ac, e1?.id, { mode: "unassign", reason: "x" })).status === 409);
const engineLogs = (await req("GET", "/api/activity-logs?limit=50", { cookie: ac })).json?.logs ?? [];
const e1Logs = engineLogs.filter((l) => l.entityId === e1?.id);
check("audit: an assign row per allocation (override keeps its reason) and an unassign row",
  e1Logs.filter((l) => l.action === "assign").length === 2 && e1Logs.some((l) => l.action === "assign" && l.newValues?.reason === "smoke: customer asked for this agency")
  && e1Logs.some((l) => l.action === "unassign" && l.newValues?.reason === "smoke test"), `actions=${e1Logs.map((l) => l.action)}`);

const batch = await req("POST", "/api/allocations/batch", { cookie: ac, body: { caseIds: [e1?.id, e2?.id, wf?.id] } });
const batchIds = (batch.json?.allocated ?? []).map((a) => a.caseId);
check("batch: the two unassigned cases allocated, the other case skipped", batch.status === 200 && sameIds(batchIds, [e1?.id, e2?.id])
  && batch.json?.skipped?.length === 1 && batch.json.skipped[0].caseId === wf?.id && !!batch.json?.batchId, `status=${batch.status} body=${JSON.stringify(batch.json).slice(0, 200)}`);
const e2Why = (await req("GET", `/api/cases/${e2?.id}/allocation`, { cookie: ac })).json?.decisions ?? [];
check("batch decisions share the batch id", e2Why[0]?.batchId === batch.json?.batchId && e2Why[0]?.method === "auto");
const batchLogs = (await req("GET", "/api/activity-logs?limit=20&action=batch_allocate", { cookie: ac })).json?.logs ?? [];
check("audit: one batch summary row", batchLogs.filter((l) => l.entityId === batch.json?.batchId).length === 1);
const emptyBatch = await req("POST", "/api/allocations/batch", { cookie: ac, body: { caseIds: [e1?.id] } });
check("batch with nothing unassigned -> 200, nothing allocated", emptyBatch.status === 200 && emptyBatch.json?.allocated?.length === 0 && emptyBatch.json?.batchId === null,
  `status=${emptyBatch.status}`);

const recompute = await req("POST", "/api/engine/recompute", { cookie: ac });
const summary = recompute.json?.summary;
check("[admin] full recompute -> 200 with a summary", recompute.status === 200 && summary?.openCases > 0 && summary?.trainingCases >= 250,
  JSON.stringify(summary ?? null));
const recomputeLogs = (await req("GET", "/api/activity-logs?limit=5&action=recompute", { cookie: ac })).json?.logs ?? [];
check("audit: the recompute records one row", recomputeLogs[0]?.entityType === "engine" && recomputeLogs[0]?.newValues?.openCases === summary?.openCases);
const recomputedAgain = (await req("POST", "/api/engine/recompute", { cookie: ac })).json?.summary;
check("a second recompute changes nothing", recomputedAgain?.probabilitiesChanged === 0 && recomputedAgain?.ranksChanged === 0, JSON.stringify(recomputedAgain ?? null));
const LABEL = (score) => (score >= 90 ? "critical" : score >= 70 ? "high" : score >= 30 ? "medium" : "low");
const openNow = ((await req("GET", "/api/cases", { cookie: ac })).json?.cases ?? []).filter((c) =>
  ["unassigned", "allocated", "contacted", "negotiating", "payment_plan", "escalated", "legal_review"].includes(c.status));
check("every open case has a probability in [0.01, 0.99], a score and the label that matches it",
  openNow.length > 0 && openNow.every((c) => Number(c.recoveryProbability) >= 0.01 && Number(c.recoveryProbability) <= 0.99
    && Number.isInteger(c.priorityScore) && c.priority === LABEL(c.priorityScore)),
  openNow.filter((c) => c.priority !== LABEL(c.priorityScore)).map((c) => `${c.caseNumber}:${c.priorityScore}/${c.priority}`).join(" "));
check("the highest open priority score is 100", Math.max(...openNow.map((c) => c.priorityScore)) === 100);
const closedScore = (await req("GET", `/api/cases/${allCases.find(isHistory)?.id}/score`, { cookie: ac })).json?.score;
check("score of a closed case: stored values, no explanation", closedScore?.open === false && closedScore?.probability === null);

// ---------- CSV import ----------
// scripts/fixtures/import-edge-cases.csv: UTF-8 BOM, CRLF line endings, a
// quoted field with a comma, escaped quotes, a quoted line break, an email
// matched case-insensitively, five invalid rows and trailing empty lines.
console.log("== import");
const upload = async (cookie, name, content) => {
  const form = new FormData();
  form.append("file", new Blob([content], { type: "text/csv" }), name);
  const res = await fetch(BASE + "/api/cases/import", { method: "POST", headers: { cookie }, body: form });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};
const fixture = readFileSync("scripts/fixtures/import-edge-cases.csv");
check("fixture bytes intact (BOM, CRLF, trailing empty lines)",
  fixture[0] === 0xef && fixture[1] === 0xbb && fixture[2] === 0xbf && fixture.toString("utf8").endsWith("\r\n\r\n\r\n") && fixture.includes("\r\n"));
const imported = await upload(ac, "import-edge-cases.csv", fixture);
const report = imported.json?.batch;
check("import -> 201, 3 rows in, 5 rejected", imported.status === 201 && report?.rowsOk === 3 && report?.rowsFailed === 5 && imported.json?.caseIds?.length === 3,
  `status=${imported.status} ok=${report?.rowsOk} failed=${report?.rowsFailed} error=${imported.json?.error}`);
const rejectedLines = (report?.errors ?? []).map((e) => e.line);
check("report lists the rejected lines 6-10", JSON.stringify(rejectedLines) === "[6,7,8,9,10]", `lines=${rejectedLines}`);
const reason = (line) => (report?.errors ?? []).find((e) => e.line === line)?.errors?.join("; ") ?? "";
for (const [line, word] of [[6, "original_amount"], [7, "customer_name"], [8, "risk_level"], [9, "due_date"], [10, "fields"]]) {
  check(`report: line ${line} names ${word}`, reason(line).includes(word), reason(line));
}
check("two customers created (the third row matches the first by email)", imported.json?.customersCreated === 2, `created=${imported.json?.customersCreated}`);
const importedCases = await Promise.all((imported.json?.caseIds ?? []).map(async (id) => (await req("GET", `/api/cases/${id}`, { cookie: ac })).json?.case));
smokeCases.push(...(imported.json?.caseIds ?? []));
const smokeCustomers = [...new Set(importedCases.map((c) => c?.customerId))];
const byName = (name) => importedCases.find((c) => c?.customer?.name === name);
const ltd = byName("Smoke Import, Ltd");
check("quoted comma kept in the customer name", !!ltd);
check("escaped quotes kept in the notes", ltd?.notes === 'Said "call after 5pm", then hung up', `notes=${JSON.stringify(ltd?.notes)}`);
check("amounts read", ltd?.overdueAmount === "12000.50" && ltd?.originalAmount === "15000.00", `overdue=${ltd?.overdueAmount}`);
check("import report notes that the priority column is ignored", (imported.json?.notes ?? []).some((n) => n.includes("priority")), JSON.stringify(imported.json?.notes));
check("imported cases are scored by the engine", importedCases.every((c) => c?.recoveryProbability !== null && Number.isInteger(c?.priorityScore)),
  importedCases.map((c) => `${c?.recoveryProbability}/${c?.priorityScore}/${c?.priority}`).join(" "));
const two = byName("Smoke Import Two");
check("quoted line break kept in the notes", /Multi-line\r?\nnote inside quotes/.test(two?.notes ?? ""), `notes=${JSON.stringify(two?.notes)}`);
const again = importedCases.find((c) => c?.notes === "matches the first customer by email");
check("email matched case-insensitively to the same customer", !!again && again.customerId === ltd?.customerId);
check("imported cases are unassigned, in the admin's enterprise", importedCases.every((c) => c?.status === "unassigned" && c?.dcaAgencyId === null));
check("[manager A] cannot see imported (unassigned) cases", (await req("GET", `/api/cases/${ltd?.id}`, { cookie: mgrA.cookie })).status === 404);
const reimport = await upload(ac, "existing.csv", "customer_name,customer_email,original_amount,overdue_amount\nSmoke Import Two,smoke-import-2@example.test,10,10\n");
smokeCases.push(...(reimport.json?.caseIds ?? []));
const reCase = (await req("GET", `/api/cases/${reimport.json?.caseIds?.[0]}`, { cookie: ac })).json?.case;
check("existing customer matched by email from the database", reimport.status === 201 && reimport.json?.customersCreated === 0 && reCase?.customerId === two?.customerId,
  `status=${reimport.status} created=${reimport.json?.customersCreated}`);
const segmentImport = await upload(ac, "segment.csv",
  "customer_name,customer_email,segment,original_amount,overdue_amount\nSmoke Segment,smoke-segment@example.test,commercial,10,10\nSmoke Bad Segment,,retail,10,10\n");
smokeCases.push(...(segmentImport.json?.caseIds ?? []));
const segmentCase = (await req("GET", `/api/cases/${segmentImport.json?.caseIds?.[0]}`, { cookie: ac })).json?.case;
if (segmentCase?.customerId) smokeCustomers.push(segmentCase.customerId);
const segmentCustomer = (await req("GET", `/api/customers/${segmentCase?.customerId}`, { cookie: ac })).json?.customer;
check("import: the segment column sets a new customer's segment; an unknown segment is rejected",
  segmentImport.status === 201 && segmentImport.json?.batch?.rowsOk === 1 && segmentCustomer?.segment === "commercial"
  && (segmentImport.json?.batch?.errors?.[0]?.errors ?? []).some((e) => e.includes("segment")),
  `status=${segmentImport.status} segment=${segmentCustomer?.segment} errors=${JSON.stringify(segmentImport.json?.batch?.errors)}`);
const batches = await req("GET", "/api/import-batches", { cookie: ac });
check("[admin] import history includes the report", batches.status === 200 && batches.json?.batches?.some((b) => b.id === report?.id && b.errors.length === 5));
for (const [label, cookie] of [["manager A", mgrA.cookie], ["agent A1", agentA1.cookie]]) {
  check(`[${label}] import history -> 403`, (await req("GET", "/api/import-batches", { cookie })).status === 403);
  const r = await upload(cookie, "x.csv", "customer_name,original_amount,overdue_amount\nX,1,1\n");
  check(`[${label}] import -> 403`, r.status === 403, `status=${r.status}`);
}
const header = "customer_name,original_amount,overdue_amount\n";
const tooMany = header + Array.from({ length: 501 }, (_, i) => `Row ${i},1,1`).join("\n");
for (const [label, content] of [
  ["empty file", ""],
  ["header only", header],
  ["unknown column", "customer_name,original_amount,overdue_amount,colour\nX,1,1,red\n"],
  ["missing required column", "customer_name,original_amount\nX,1\n"],
  ["duplicate column", "customer_name,customer_name,original_amount,overdue_amount\nX,Y,1,1\n"],
  ["unterminated quote", header + '"Never closed,1,1\n'],
  ["stray quote in a field", header + 'Bad"Quote,1,1\n'],
  ["501 rows", tooMany],
  ["over 1 MB", header + "x".repeat(1024 * 1024 + 10)],
]) {
  const r = await upload(ac, "bad.csv", content);
  check(`import 400: ${label}`, r.status === 400 && r.json?.code === "bad_request" && !r.json?.batch, `status=${r.status} error=${r.json?.error}`);
}
const notMultipart = await req("POST", "/api/cases/import", { cookie: ac, body: { file: "x" } });
check("import 400: JSON instead of multipart", notMultipart.status === 400, `status=${notMultipart.status}`);

// ---------- v0.7.0: SLA, automation, notifications, dashboards, audit ----------
console.log("== v0.7.0 endpoints");
const ghostId = "00000000-0000-4000-8000-000000000000";
const agentCookie = agent.cookie;
const managerBCookie = tenants.find((t) => t.name === "manager B")?.cookie ?? tenants[3]?.cookie;

// A fresh case allocated to agency A: its manager gets an allocation notification.
const slaCase = (await req("POST", "/api/cases", { cookie: ac, body: { customerId, originalAmount: 9000, overdueAmount: 8000, notes: "smoke sla" } })).json?.case;
smokeCases.push(slaCase?.id);
const slaAllocated = await override(slaCase?.id, agencyId);
check("v0.7 case allocated", slaAllocated.status === 200 && slaAllocated.json?.case?.sla?.extensionHours === 0, `status=${slaAllocated.status}`);

// Notifications: own inbox only.
const dcInbox = await req("GET", "/api/notifications", { cookie: dc });
const allocationNote = dcInbox.json?.notifications?.find((n) => n.caseId === slaCase?.id && n.type === "allocation");
check("[dca] GET /api/notifications has the allocation notification and an unread count",
  dcInbox.status === 200 && !!allocationNote && typeof dcInbox.json?.unread === "number" && dcInbox.json.unread >= 1,
  `status=${dcInbox.status} unread=${dcInbox.json?.unread}`);
for (const [who, cookie] of [["admin", ac], ["agent", agentCookie], ["manager B", managerBCookie]]) {
  const r = await req("POST", `/api/notifications/${allocationNote?.id}/read`, { cookie });
  check(`[${who}] 404: mark another user's notification read`, r.status === 404, `status=${r.status}`);
}
for (const [who, cookie] of [["admin", ac], ["agent", agentCookie], ["manager B", managerBCookie]]) {
  const inbox = (await req("GET", "/api/notifications", { cookie })).json?.notifications ?? [];
  check(`[${who}] inbox does not hold agency A's allocation notification`, !inbox.some((n) => n.id === allocationNote?.id), `count=${inbox.length}`);
}
const markOne = await req("POST", `/api/notifications/${allocationNote?.id}/read`, { cookie: dc });
check("[dca] mark own notification read -> 200", markOne.status === 200 && typeof markOne.json?.unread === "number", `status=${markOne.status}`);
check("[dca] notification id not a uuid -> 400", (await req("POST", "/api/notifications/nope/read", { cookie: dc })).status === 400);
check("[dca] unknown notification -> 404", (await req("POST", `/api/notifications/${ghostId}/read`, { cookie: dc })).status === 404);
const readAll = await req("POST", "/api/notifications/read-all", { cookie: dc });
check("[dca] read-all -> 200, unread 0", readAll.status === 200 && readAll.json?.unread === 0, `status=${readAll.status} unread=${readAll.json?.unread}`);
check("GET /api/notifications without a session -> 401", (await req("GET", "/api/notifications")).status === 401);

// SLA policies: everyone reads their enterprise's; only the admin edits.
const policies = await req("GET", "/api/sla-policies", { cookie: ac });
const high = policies.json?.policies?.find((p) => p.priority === "high");
check("[admin] GET /api/sla-policies -> 4 priorities", policies.status === 200 && policies.json?.policies?.length === 4, `status=${policies.status}`);
const dcaPolicies = await req("GET", "/api/sla-policies", { cookie: dc });
check("[dca] GET /api/sla-policies -> 200, its enterprise's", dcaPolicies.status === 200 && dcaPolicies.json?.policies?.length >= 4, `status=${dcaPolicies.status}`);
const policyBody = high && { firstContactHours: high.firstContactHours, resolveHours: high.resolveHours, atRiskPercent: high.atRiskPercent,
  alertAtRisk: high.alertAtRisk, escalateOnBreach: high.escalateOnBreach, notifyRoles: high.notifyRoles };
for (const [who, cookie] of [["dca", dc], ["agent", agentCookie]]) {
  check(`[${who}] 403: PUT /api/sla-policies/high`, (await req("PUT", "/api/sla-policies/high", { cookie, body: policyBody })).status === 403);
}
const putPolicy = await req("PUT", "/api/sla-policies/high", { cookie: ac, body: policyBody });
check("[admin] PUT /api/sla-policies/high (unchanged values) -> 200", putPolicy.status === 200 && putPolicy.json?.policy?.priority === "high", `status=${putPolicy.status} error=${putPolicy.json?.error}`);
check("[admin] PUT /api/sla-policies/urgent -> 400", (await req("PUT", "/api/sla-policies/urgent", { cookie: ac, body: policyBody })).status === 400);
check("[admin] PUT policy with resolveHours 0 -> 400", (await req("PUT", "/api/sla-policies/high", { cookie: ac, body: { ...policyBody, resolveHours: 0 } })).status === 400);

// SLA extension: admin only, open allocated cases.
for (const [who, cookie] of [["dca", dc], ["agent", agentCookie]]) {
  const r = await req("POST", `/api/cases/${slaCase?.id}/sla-extension`, { cookie, body: { hours: 24, reason: "smoke" } });
  check(`[${who}] 403: extend SLA`, r.status === 403, `status=${r.status}`);
}
const extended = await req("POST", `/api/cases/${slaCase?.id}/sla-extension`, { cookie: ac, body: { hours: 24, reason: "smoke test" } });
check("[admin] extend SLA by 24h -> 200, extensionHours 24", extended.status === 200 && extended.json?.case?.sla?.extensionHours === 24,
  `status=${extended.status} error=${extended.json?.error} ext=${extended.json?.case?.sla?.extensionHours}`);
check("[admin] extend SLA without a reason -> 400", (await req("POST", `/api/cases/${slaCase?.id}/sla-extension`, { cookie: ac, body: { hours: 24 } })).status === 400);
check("[admin] extend SLA by 0h -> 400", (await req("POST", `/api/cases/${slaCase?.id}/sla-extension`, { cookie: ac, body: { hours: 0, reason: "x" } })).status === 400);
check("[admin] extend SLA of an unknown case -> 404", (await req("POST", `/api/cases/${ghostId}/sla-extension`, { cookie: ac, body: { hours: 1, reason: "x" } })).status === 404);
const extendLog = ((await req("GET", `/api/activity-logs?action=sla_extend&entityId=${slaCase?.id}`, { cookie: ac })).json?.logs ?? [])[0];
check("SLA extension is audited (sla_extend, filtered by entityId)", extendLog?.entityId === slaCase?.id, `log=${extendLog?.description}`);

// SLA alerts: through case scope.
const adminAlerts = (await req("GET", "/api/sla-alerts?limit=200", { cookie: ac })).json?.alerts ?? [];
check("[admin] GET /api/sla-alerts", Array.isArray(adminAlerts), `count=${adminAlerts.length}`);
for (const t of tenants) {
  const mine = new Set(((await req("GET", "/api/cases", { cookie: t.cookie })).json?.cases ?? []).map((c) => c.id));
  const alerts = (await req("GET", "/api/sla-alerts?limit=200", { cookie: t.cookie })).json?.alerts ?? [];
  check(`[${t.name}] SLA alerts only on its own cases`, alerts.every((a) => mine.has(a.caseId)), `alerts=${alerts.length}`);
  const foreign = adminAlerts.find((a) => !mine.has(a.caseId));
  if (foreign) {
    const r = await req("POST", `/api/sla-alerts/${foreign.id}/read`, { cookie: t.cookie });
    check(`[${t.name}] 404: mark another tenant's SLA alert read`, r.status === 404, `status=${r.status}`);
  }
}
check("GET /api/sla-alerts?unread=maybe -> 400", (await req("GET", "/api/sla-alerts?unread=maybe", { cookie: ac })).status === 400);

// Automation rules: admin only.
const rules = await req("GET", "/api/automation-rules", { cookie: ac });
check("[admin] GET /api/automation-rules has the 4 seeded rules", rules.status === 200 && rules.json?.rules?.filter((r) => r.seeded).length === 4,
  `status=${rules.status} count=${rules.json?.rules?.length}`);
for (const [who, cookie] of [["dca", dc], ["agent", agentCookie]]) {
  check(`[${who}] 403: GET /api/automation-rules`, (await req("GET", "/api/automation-rules", { cookie })).status === 403);
  check(`[${who}] 403: POST /api/automation-rules`, (await req("POST", "/api/automation-rules", { cookie, body: {} })).status === 403);
}
const newRule = await req("POST", "/api/automation-rules", { cookie: ac, body: {
  name: "smoke rule", subject: "case", active: false,
  conditions: [{ field: "hours_since_contact", op: "gte", value: 2000 }], actions: [{ type: "flag_for_review" }] } });
check("[admin] create an (inactive) rule -> 201", newRule.status === 201 && newRule.json?.rule?.active === false, `status=${newRule.status} error=${newRule.json?.error}`);
const ruleId = newRule.json?.rule?.id;
check("[admin] rule with an agency field on a case rule -> 400", (await req("POST", "/api/automation-rules", { cookie: ac, body: {
  name: "bad", subject: "case", conditions: [{ field: "sla_compliance_30d", op: "lt", value: 70 }], actions: [{ type: "escalate" }] } })).status === 400);
check("[admin] rule with flag_agency on a case rule -> 400", (await req("POST", "/api/automation-rules", { cookie: ac, body: {
  name: "bad", subject: "case", conditions: [{ field: "priority", op: "eq", value: "high" }], actions: [{ type: "flag_agency" }] } })).status === 400);
const patchedRule = await req("PATCH", `/api/automation-rules/${ruleId}`, { cookie: ac, body: { name: "smoke rule (renamed)" } });
check("[admin] PATCH rule -> 200", patchedRule.status === 200 && patchedRule.json?.rule?.name === "smoke rule (renamed)", `status=${patchedRule.status}`);
check("[admin] PATCH rule subject -> 400", (await req("PATCH", `/api/automation-rules/${ruleId}`, { cookie: ac, body: { subject: "agency" } })).status === 400);
check("[dca] 403: DELETE rule", (await req("DELETE", `/api/automation-rules/${ruleId}`, { cookie: dc })).status === 403);
check("[admin] DELETE rule -> 200", (await req("DELETE", `/api/automation-rules/${ruleId}`, { cookie: ac })).status === 200);
check("[admin] DELETE rule again -> 404", (await req("DELETE", `/api/automation-rules/${ruleId}`, { cookie: ac })).status === 404);

// The daily job: admin run, twice (the second creates nothing), and the cron route.
for (const [who, cookie] of [["dca", dc], ["agent", agentCookie]]) {
  check(`[${who}] 403: POST /api/sla/run`, (await req("POST", "/api/sla/run", { cookie })).status === 403);
}
const run1 = await req("POST", "/api/sla/run", { cookie: ac });
check("[admin] POST /api/sla/run -> 200 with a summary", run1.status === 200 && Array.isArray(run1.json?.summary?.rules) && run1.json?.summary?.snapshots?.months === 12,
  `status=${run1.status} error=${run1.json?.error}`);
const run2 = (await req("POST", "/api/sla/run", { cookie: ac })).json?.summary;
check("second run creates no alerts, notifications or changes",
  run2?.totals?.alertsCreated === 0 && run2?.totals?.notificationsCreated === 0 && run2?.totals?.escalated === 0
  && run2?.totals?.flaggedForReview === 0 && run2?.totals?.movedToNegotiating === 0 && run2?.totals?.agenciesFlagged?.length === 0,
  `totals=${JSON.stringify(run2?.totals)}`);
check("GET /api/cron/daily without a secret -> 401", (await req("GET", "/api/cron/daily")).status === 401);
const wrongCron = await fetch(`${BASE}/api/cron/daily`, { headers: { authorization: "Bearer wrong" } });
check("GET /api/cron/daily with a wrong secret -> 401", wrongCron.status === 401, `status=${wrongCron.status}`);
const cronWithSession = await req("GET", "/api/cron/daily", { cookie: ac });
check("GET /api/cron/daily with an admin session but no secret -> 401", cronWithSession.status === 401, `status=${cronWithSession.status}`);
if (process.env.CRON_SECRET) {
  const cron = await fetch(`${BASE}/api/cron/daily`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  const cronJson = await cron.json().catch(() => null);
  check("GET /api/cron/daily with CRON_SECRET -> 200, one summary per enterprise", cron.status === 200 && cronJson?.summaries?.length >= 1, `status=${cron.status}`);
}

// Scorecards: admin every agency, manager its own, agent none.
const cards = await req("GET", "/api/dca-agencies/scorecards", { cookie: ac });
const adminAgencies = (await req("GET", "/api/dca-agencies", { cookie: ac })).json?.agencies ?? [];
check("[admin] GET /api/dca-agencies/scorecards: one per agency", cards.status === 200 && cards.json?.scorecards?.length === adminAgencies.length,
  `status=${cards.status} cards=${cards.json?.scorecards?.length} agencies=${adminAgencies.length}`);
check("[admin] scorecards carry monthly snapshots", cards.json?.scorecards?.some((c) => c.months.length > 0) === true);
for (const t of tenants.filter((t) => t.user?.role === "dca_manager")) {
  const own = await req("GET", "/api/dca-agencies/scorecards", { cookie: t.cookie });
  check(`[${t.name}] scorecards: only its own agency`, own.status === 200 && own.json?.scorecards?.length === 1
    && own.json.scorecards[0].agency.id === t.user.agencyId && own.json.scorecards[0].months.every((m) => m), `count=${own.json?.scorecards?.length}`);
  const other = adminAgencies.find((a) => a.id !== t.user.agencyId);
  check(`[${t.name}] 404: another agency's scorecard`, (await req("GET", `/api/dca-agencies/${other?.id}/scorecard`, { cookie: t.cookie })).status === 404);
  check(`[${t.name}] own scorecard -> 200`, (await req("GET", `/api/dca-agencies/${t.user.agencyId}/scorecard`, { cookie: t.cookie })).status === 200);
}
for (const t of tenants.filter((t) => t.user?.role === "dca_agent")) {
  check(`[${t.name}] 403: scorecards`, (await req("GET", "/api/dca-agencies/scorecards", { cookie: t.cookie })).status === 403);
  check(`[${t.name}] 403: own agency scorecard`, (await req("GET", `/api/dca-agencies/${t.user.agencyId}/scorecard`, { cookie: t.cookie })).status === 403);
}
check("[admin] unknown agency scorecard -> 404", (await req("GET", `/api/dca-agencies/${ghostId}/scorecard`, { cookie: ac })).status === 404);

// Dashboards of DCA users: KPIs over their own cases only.
for (const t of tenants) {
  const dash = (await req("GET", "/api/dashboard", { cookie: t.cookie })).json?.dashboard;
  check(`[${t.name}] dashboard kpis present, cost of collection only for its agency`,
    !!dash?.kpis && dash.kpis.costOfCollection.every((c) => c.agencyId === t.user?.agencyId), `cost=${dash?.kpis?.costOfCollection?.length}`);
}

// Prediction accuracy: admin only.
const accuracy = await req("GET", "/api/engine/accuracy", { cookie: ac });
check("[admin] GET /api/engine/accuracy: 5 bands and the method", accuracy.status === 200 && accuracy.json?.accuracy?.bands?.length === 5
  && typeof accuracy.json?.accuracy?.method === "string" && accuracy.json?.accuracy?.minTrainingCases === 20
  && Number.isInteger(accuracy.json?.accuracy?.excludedColdStart), `status=${accuracy.status} cases=${accuracy.json?.accuracy?.cases}`);
console.log("      accuracy:", JSON.stringify(accuracy.json?.accuracy?.bands?.map((b) => [b.label, b.cases, b.predicted?.toFixed(3), b.actual?.toFixed(3)])));
for (const t of tenants) {
  check(`[${t.name}] 403: prediction accuracy`, (await req("GET", "/api/engine/accuracy", { cookie: t.cookie })).status === 403);
}

// Audit log: paging, entityId filter, CSV export (admin).
const auditPage1 = (await req("GET", "/api/activity-logs?limit=5", { cookie: ac })).json;
const auditPage2 = (await req("GET", "/api/activity-logs?limit=5&offset=5", { cookie: ac })).json;
check("[admin] activity logs page with limit/offset and a total", auditPage1?.logs?.length === 5 && auditPage1?.total >= 10 && auditPage2?.offset === 5
  && !auditPage2?.logs?.some((l) => auditPage1.logs.some((m) => m.id === l.id)), `total=${auditPage1?.total}`);
check("activity logs offset=-1 -> 400", (await req("GET", "/api/activity-logs?offset=-1", { cookie: ac })).status === 400);
check("activity logs entityId=nope -> 400", (await req("GET", "/api/activity-logs?entityId=nope", { cookie: ac })).status === 400);
const byEntity = (await req("GET", `/api/activity-logs?entityId=${slaCase?.id}&limit=100`, { cookie: ac })).json?.logs ?? [];
check("activity logs entityId filter", byEntity.length > 0 && byEntity.every((l) => l.entityId === slaCase?.id), `count=${byEntity.length}`);
const exportRes = await req("GET", `/api/activity-logs/export?entityId=${slaCase?.id}`, { cookie: ac });
const csvLines = exportRes.text.trim().split(/\r?\n/);
check("[admin] CSV export -> text/csv with a header and the rows", exportRes.status === 200
  && exportRes.headers.get("content-type")?.startsWith("text/csv") && csvLines[0].startsWith("created_at,user_email")
  && csvLines.length === byEntity.length + 1 && /attachment; filename="audit-log-/.test(exportRes.headers.get("content-disposition") ?? ""),
  `status=${exportRes.status} lines=${csvLines.length}`);
const exportLog = ((await req("GET", "/api/activity-logs?action=export&entityType=activity_log&limit=1", { cookie: ac })).json?.logs ?? [])[0];
check("the CSV export is audited", exportLog?.action === "export" && exportLog?.newValues?.filters?.entityId === slaCase?.id, `log=${exportLog?.description}`);
for (const [who, cookie] of [["dca", dc], ["agent", agentCookie]]) {
  check(`[${who}] 403: CSV export`, (await req("GET", "/api/activity-logs/export", { cookie })).status === 403);
}
check("CSV export without a session -> 401", (await req("GET", "/api/activity-logs/export")).status === 401);

// ---------- Phase 8: API keys and the ingestion API ----------
console.log("== ingestion API");
const ingest = (key, body) => fetch(BASE + "/api/v1/ingest/cases", {
  method: "POST",
  headers: { "content-type": "application/json", ...(key && { authorization: `Bearer ${key}` }) },
  body: typeof body === "string" ? body : JSON.stringify(body),
}).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));
const createdKey = await req("POST", "/api/api-keys", { cookie: ac, body: { name: "Smoke billing system" } });
const apiKey = createdKey.json?.key;
check("[admin] create API key -> 201, key shown once with a riq_ prefix", createdKey.status === 201 && /^riq_[A-Za-z0-9_-]{43}$/.test(apiKey ?? "")
  && createdKey.json?.apiKey?.prefix === apiKey?.slice(0, 12), `status=${createdKey.status}`);
const keyList = await req("GET", "/api/api-keys", { cookie: ac });
const listed = keyList.json?.apiKeys?.find((k) => k.id === createdKey.json?.apiKey?.id);
check("[admin] key list shows the key by prefix, never the key or its hash", keyList.status === 200 && !!listed && !listed.revokedAt
  && !keyList.text.includes(apiKey) && !/keyHash|key_hash/.test(keyList.text), `listed=${!!listed}`);
check("create API key without a name -> 400", (await req("POST", "/api/api-keys", { cookie: ac, body: { name: " " } })).status === 400);
for (const [label, cookie] of [["manager A", mgrA.cookie], ["agent A1", agentA1.cookie]]) {
  check(`[${label}] API keys -> 403 (list, create, revoke)`, (await req("GET", "/api/api-keys", { cookie })).status === 403
    && (await req("POST", "/api/api-keys", { cookie, body: { name: "x" } })).status === 403
    && (await req("DELETE", `/api/api-keys/${listed?.id}`, { cookie })).status === 403);
}
check("API keys without a session -> 401", (await req("GET", "/api/api-keys")).status === 401);
const keyLog = ((await req("GET", `/api/activity-logs?entityId=${listed?.id}`, { cookie: ac })).json?.logs ?? [])[0];
check("key creation is audited (prefix, no key)", keyLog?.action === "create" && keyLog?.entityType === "api_key"
  && !JSON.stringify(keyLog).includes(apiKey), `log=${keyLog?.description}`);

for (const [label, key] of [["no key", null], ["unknown key", "riq_" + "x".repeat(43)], ["session-style token", "not-a-key"]]) {
  const r = await ingest(key, { accounts: [] });
  check(`ingest with ${label} -> 401`, r.status === 401 && r.json?.code === "unauthorized", `status=${r.status}`);
}
const extId = `SMOKE-${Date.now()}`;
const account = { external_account_id: extId, customer_name: "Smoke Ingest Ltd", customer_email: `${extId.toLowerCase()}@example.test`,
  segment: "commercial", original_amount: 50000, overdue_amount: "42000.50", due_date: "2026-10-01", notes: "Pushed by the smoke test" };
const firstIngest = await ingest(apiKey, { accounts: [
  account,
  { ...account, customer_name: "Duplicate in the request" },
  { external_account_id: `${extId}-BAD`, customer_name: "", original_amount: -5, overdue_amount: 10, colour: "red" },
  "not an object",
] });
const res = firstIngest.json?.results ?? [];
check("ingest -> 200 with a summary: 1 created, 3 rejected", firstIngest.status === 200 && JSON.stringify(firstIngest.json?.summary) === JSON.stringify({ received: 4, created: 1, updated: 0, unchanged: 0, rejected: 3 }),
  `status=${firstIngest.status} summary=${JSON.stringify(firstIngest.json?.summary)} error=${firstIngest.json?.error}`);
check("ingest: one result per account, in request order", res.map((r) => `${r.index}:${r.status}`).join(",") === "0:created,1:rejected,2:rejected,3:rejected", res.map((r) => r.status).join(","));
check("ingest: rejected accounts name their reasons", res[1]?.errors?.[0]?.includes("more than once")
  && ["customer_name", "original_amount", "colour"].every((w) => res[2]?.errors?.some((e) => e.includes(w))), JSON.stringify(res.slice(1, 3).map((r) => r.errors)));
const ingested = (await req("GET", `/api/cases/${res[0]?.caseId}`, { cookie: ac })).json?.case;
if (ingested?.id) { smokeCases.push(ingested.id); smokeCustomers.push(ingested.customerId); }
check("ingested case: unassigned, scored and ranked like a CSV import", ingested?.status === "unassigned" && ingested?.overdueAmount === "42000.50"
  && ingested?.recoveryProbability !== null && Number.isInteger(ingested?.priorityScore) && ingested?.caseNumber === res[0]?.caseNumber,
  `status=${ingested?.status} p=${ingested?.recoveryProbability} rank=${ingested?.priorityScore}`);
const same = await ingest(apiKey, { accounts: [account] });
check("ingest the same account again -> unchanged (idempotent)", same.status === 200 && same.json?.results?.[0]?.status === "unchanged"
  && same.json?.results?.[0]?.caseId === ingested?.id && same.json?.summary?.created === 0, JSON.stringify(same.json?.summary));
const changed = await ingest(apiKey, { accounts: [{ ...account, overdue_amount: 40000, notes: "  " }] });
const afterUpdate = (await req("GET", `/api/cases/${ingested?.id}`, { cookie: ac })).json?.case;
check("ingest a changed account -> updated in place", changed.json?.results?.[0]?.status === "updated" && afterUpdate?.overdueAmount === "40000.00"
  && afterUpdate?.notes === null, `result=${changed.json?.results?.[0]?.status} overdue=${afterUpdate?.overdueAmount}`);
const updateLog = ((await req("GET", `/api/activity-logs?entityId=${ingested?.id}&action=update`, { cookie: ac })).json?.logs ?? [])[0];
check("the update is audited with old and new values and the key", updateLog?.oldValues?.overdueAmount === "42000.50"
  && updateLog?.newValues?.overdueAmount === "40000" && updateLog?.newValues?.apiKeyId === listed?.id && updateLog?.description?.includes("via API key"),
  `log=${updateLog?.description}`);
const apiBatch = ((await req("GET", "/api/import-batches", { cookie: ac })).json?.batches ?? []).find((b) => b.source === "api");
check("each request is an import batch (source api) with the rejected accounts", apiBatch?.fileName?.includes("Smoke billing system") && apiBatch?.rowsOk === 1 && apiBatch?.rowsFailed === 0,
  `batch=${JSON.stringify(apiBatch && { f: apiBatch.fileName, ok: apiBatch.rowsOk, failed: apiBatch.rowsFailed })}`);
const ingestLog = ((await req("GET", "/api/activity-logs?action=ingest&limit=3", { cookie: ac })).json?.logs ?? []);
check("each request is audited (action ingest, by the key's admin)", ingestLog.length >= 3 && ingestLog.every((l) => l.userEmail === process.env.ADMIN_EMAIL?.toLowerCase()),
  `rows=${ingestLog.length} by=${ingestLog[0]?.userEmail}`);
check("[manager A] cannot see the ingested (unassigned) case", (await req("GET", `/api/cases/${ingested?.id}`, { cookie: mgrA.cookie })).status === 404);
for (const [label, body] of [["not JSON", "nope"], ["no accounts", {}], ["empty accounts", { accounts: [] }],
  ["501 accounts", { accounts: Array.from({ length: 501 }, () => account) }]]) {
  const r = await ingest(apiKey, body);
  check(`ingest 400: ${label}`, r.status === 400 && r.json?.code === "bad_request", `status=${r.status}`);
}
const revoked = await req("DELETE", `/api/api-keys/${listed?.id}`, { cookie: ac });
check("[admin] revoke API key -> 200", revoked.status === 200 && !!revoked.json?.apiKey?.revokedAt, `status=${revoked.status}`);
check("revoke again -> 409", (await req("DELETE", `/api/api-keys/${listed?.id}`, { cookie: ac })).status === 409);
check("revoke an unknown key -> 404", (await req("DELETE", "/api/api-keys/00000000-0000-0000-0000-000000000000", { cookie: ac })).status === 404);
check("ingest with a revoked key -> 401", (await ingest(apiKey, { accounts: [account] })).status === 401);
const revokeLog = ((await req("GET", `/api/activity-logs?entityId=${listed?.id}&action=revoke`, { cookie: ac })).json?.logs ?? [])[0];
check("revocation is audited", revokeLog?.entityType === "api_key", `log=${revokeLog?.description}`);

// ---------- cleanup ----------
console.log("== cleanup");
for (const id of smokeCases) {
  const removed = await req("DELETE", `/api/cases/${id}`, { cookie: ac });
  check("admin deletes a smoke-test case", removed.status === 200, `status=${removed.status}`);
  check("deleted case -> 404", (await req("GET", `/api/cases/${id}`, { cookie: ac })).status === 404);
}
for (const id of smokeCustomers) {
  const r = await req("DELETE", `/api/customers/${id}`, { cookie: ac });
  check("admin deletes an imported smoke customer", r.status === 200, `status=${r.status}`);
}
const removedAgency = await req("DELETE", `/api/dca-agencies/${paused?.id}`, { cookie: ac });
check("admin deletes the paused smoke agency", removedAgency.status === 200, `status=${removedAgency.status}`);
const archiveLeft = ((await req("GET", "/api/cases/archive", { cookie: ac })).json?.archived ?? []).filter((a) => smokeCases.includes(a.caseId));
check("deleting a case removes its archive row", archiveLeft.length === 0, `left=${archiveLeft.length}`);

// ---------- logout ----------
console.log("== logout");
for (const [role, cookie] of [["admin", ac], ["dca", dc], ["agent", agent.cookie], ...tenants.slice(2).map((t) => [t.name, t.cookie])]) {
  const out = await req("POST", "/api/auth/logout", { cookie });
  check(`[${role}] logout`, out.status === 200);
  check(`[${role}] session revoked`, (await req("GET", "/api/auth/me", { cookie })).status === 401);
}

// ---------- Phase 8: reset demo data (last: it replaces all demo data) ----------
console.log("== reset demo data");
const resetAdmin = await login(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD, "enterprise_admin");
const resetManager = await login(process.env.DCA_EMAIL, process.env.DCA_PASSWORD, "dca_manager");
const resetAgent = await login(demo.firstAgency.agents[0].email, process.env.DEMO_PASSWORD, "dca_agent");
check("[manager] reset demo data -> 403", (await req("POST", "/api/demo/reset", { cookie: resetManager.cookie })).status === 403);
check("[agent] reset demo data -> 403", (await req("POST", "/api/demo/reset", { cookie: resetAgent.cookie })).status === 403);
check("reset demo data without a session -> 401", (await req("POST", "/api/demo/reset")).status === 401);
const seededCustomer = (await req("GET", "/api/customers", { cookie: resetAdmin.cookie })).json?.customers?.[0]?.id;
const leftover = await req("POST", "/api/cases", { cookie: resetAdmin.cookie, body: { customerId: seededCustomer, originalAmount: "1", overdueAmount: "1" } });
check("a case made before the reset", leftover.status === 201 && !!leftover.json?.case?.id, `status=${leftover.status}`);
const keptKey = (await req("POST", "/api/api-keys", { cookie: resetAdmin.cookie, body: { name: "Smoke key kept by the reset" } })).json?.apiKey;
const started = Date.now();
const reset = await req("POST", "/api/demo/reset", { cookie: resetAdmin.cookie });
const resetSeconds = Math.round((Date.now() - started) / 1000);
check("[admin] reset demo data -> 200 with a summary", reset.status === 200 && reset.json?.result?.casesDeleted > 0 && reset.json?.result?.passwordsReset >= 7,
  `status=${reset.status} ${resetSeconds}s result=${JSON.stringify(reset.json?.result)} error=${reset.json?.error}`);
check("reset finishes within Vercel's 60 s limit", resetSeconds < 60, `${resetSeconds}s`);
check("[admin] the session that ran the reset still works", (await req("GET", "/api/auth/me", { cookie: resetAdmin.cookie })).status === 200);
check("[manager, agent] other sessions are signed out", (await req("GET", "/api/auth/me", { cookie: resetManager.cookie })).status === 401
  && (await req("GET", "/api/auth/me", { cookie: resetAgent.cookie })).status === 401);
const afterReset = (await req("GET", "/api/cases", { cookie: resetAdmin.cookie })).json?.cases ?? [];
const demoNumbers = afterReset.map((c) => c.caseNumber).filter((n) => /^DCA-2026-00\d$/.test(n)).sort();
check("the seeded demo cases are back", JSON.stringify(demoNumbers) === JSON.stringify(["DCA-2026-001", "DCA-2026-002", "DCA-2026-003", "DCA-2026-004", "DCA-2026-005", "DCA-2026-006"]),
  demoNumbers.join(","));
check("cases made since the last seed are gone", (await req("GET", `/api/cases/${leftover.json?.case?.id}`, { cookie: resetAdmin.cookie })).status === 404);
check("import history is empty again", ((await req("GET", "/api/import-batches", { cookie: resetAdmin.cookie })).json?.batches ?? []).length === 0);
const resetLogs = (await req("GET", "/api/activity-logs?action=demo_reset", { cookie: resetAdmin.cookie })).json;
check("the reset is audited, once, in the fresh audit log", resetLogs?.total === 1 && resetLogs?.logs?.[0]?.userEmail === process.env.ADMIN_EMAIL?.toLowerCase(),
  `total=${resetLogs?.total}`);
const keysAfter = (await req("GET", "/api/api-keys", { cookie: resetAdmin.cookie })).json?.apiKeys ?? [];
check("active API keys survive the reset, revoked ones are removed", keysAfter.some((k) => k.id === keptKey?.id) && keysAfter.every((k) => !k.revokedAt),
  `keys=${keysAfter.length} revoked=${keysAfter.filter((k) => k.revokedAt).length}`);
await req("DELETE", `/api/api-keys/${keptKey?.id}`, { cookie: resetAdmin.cookie });
const rulesAfter = (await req("GET", "/api/automation-rules", { cookie: resetAdmin.cookie })).json?.rules ?? [];
check("the four default rules, on and never run", rulesAfter.length === 4 && rulesAfter.every((r) => r.seeded && r.active && !r.lastRunAt), `rules=${rulesAfter.length}`);
for (const account of ACCOUNTS) {
  const r = await login(account.email, account.password, account.role);
  check(`[reset] ${account.email} signs in with the seeded password`, r.r.status === 200, `status=${r.r.status}`);
  if (r.cookie) await req("POST", "/api/auth/logout", { cookie: r.cookie });
}
await req("POST", "/api/auth/logout", { cookie: resetAdmin.cookie });

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exitCode = failures ? 1 : 0;
