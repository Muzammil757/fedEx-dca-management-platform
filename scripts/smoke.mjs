// HTTP smoke test against a running server, using the same calls the UI makes.
// Usage: start the app (npm run dev), then: npm run smoke [-- baseUrl]
// Credentials come from .env.local (ADMIN_EMAIL, ADMIN_PASSWORD, DCA_EMAIL,
// DCA_PASSWORD, DEMO_PASSWORD), the same users db:seed creates; the demo
// users' emails come from src/lib/db/demo-accounts.json. It creates one case
// and deletes it again at the end. The isolation section logs in as all five
// DCA users and checks that each sees exactly its tenant's cases, customers,
// agencies and activity, and gets 404 for everything else.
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
const PAGES = ["/", "/cases", "/ai-insights", "/sla-monitoring", "/dca-performance", "/collaboration"];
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

async function login(email, password) {
  const r = await req("POST", "/api/auth/login", { body: { email, password } });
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
const badLogin = await req("POST", "/api/auth/login", { body: { email: process.env.ADMIN_EMAIL, password: "wrong" } });
check("wrong password -> 401", badLogin.status === 401, `body=${badLogin.text.slice(0, 120)}`);
const emptyLogin = await req("POST", "/api/auth/login", { body: {} });
check("empty login body -> 400", emptyLogin.status === 400, `body=${emptyLogin.text.slice(0, 160)}`);
const notJson = await req("POST", "/api/auth/login", { body: "not json" });
check("non-JSON login body -> 400", notJson.status === 400, `body=${notJson.text.slice(0, 120)}`);

// ---------- admin ----------
console.log("== admin");
const admin = await login(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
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
const adminDashboard = (await req("GET", "/api/dashboard", { cookie: ac })).json?.dashboard;
console.log("      casesByStatus:", JSON.stringify(adminDashboard?.casesByStatus));
const customerId = adminCustomers[0]?.id;
// The DCA manager's own agency (the login response carries it).
const dca = await login(process.env.DCA_EMAIL, process.env.DCA_PASSWORD);
const agencyId = dca.r.json?.user?.agencyId;

const created = await req("POST", "/api/cases", {
  cookie: ac,
  body: { customerId, originalAmount: 50000, overdueAmount: 42000, priority: "high", notes: "smoke test" },
});
const newCase = created.json?.case;
check("create case -> 201, unassigned", created.status === 201 && newCase?.status === "unassigned",
  `status=${created.status} caseStatus=${newCase?.status} stage=${newCase?.stage}`);

const allocated = await req("PATCH", `/api/cases/${newCase?.id}`, { cookie: ac, body: { dcaAgencyId: agencyId } });
check("allocate case -> 200, allocated", allocated.status === 200 && allocated.json?.case?.status === "allocated",
  `status=${allocated.status} caseStatus=${allocated.json?.case?.status} agency=${allocated.json?.case?.dcaAgencyId === agencyId}`);

// Status changes go through POST /api/cases/:id/status (src/lib/workflow/case-workflow.ts).
const setStatus = (cookie, id, status, reason) =>
  req("POST", `/api/cases/${id}/status`, { cookie, body: reason ? { status, reason } : { status } });
const viaPatch = await req("PATCH", `/api/cases/${newCase?.id}`, { cookie: ac, body: { status: "negotiating" } });
check("PATCH with status -> 400 (status has its own endpoint)", viaPatch.status === 400 && viaPatch.json?.code === "bad_request", `status=${viaPatch.status}`);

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
const dashboardKeys = ["casesByPriority", "casesByStatus", "dashboardMetrics", "dcaPerformance", "slaMetrics"];
check("GET /api/dashboard shape", JSON.stringify(Object.keys(adminDashboard ?? {}).sort()) === JSON.stringify(dashboardKeys),
  `keys=${Object.keys(adminDashboard ?? {})}`);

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
  ["PATCH", `/api/cases/${newCase?.id}`, { priority: "urgent" }, "unknown priority"],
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
]) {
  const r = await req(method, url, { cookie: ac, body });
  check(`404: ${method} ${url.replace(ghost, ":unknown")}`, r.status === 404 && r.json?.code === "not_found", `status=${r.status} error=${r.json?.error}`);
}
const ghostAgency = await req("PATCH", `/api/cases/${newCase?.id}`, { cookie: ac, body: { dcaAgencyId: ghost } });
check("allocate to unknown agency -> 400", ghostAgency.status === 400, `status=${ghostAgency.status} error=${ghostAgency.json?.error}`);

// ---------- dca ----------
console.log("== dca");
check("dca login", dca.r.status === 200 && !!dca.cookie, `status=${dca.r.status} role=${dca.r.json?.user?.role}`);
const dc = dca.cookie;
await pages("dca", dc);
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
  ["PATCH", `/api/cases/${newCase?.id}`, { priority: "low" }, "update disallowed field"],
  ["PATCH", `/api/cases/${newCase?.id}`, { dcaAgencyId: null }, "unassign own case"],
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
check("case unchanged by forbidden DCA calls", stillThere.json?.case?.priority === "high" && stillThere.json?.case?.dcaAgencyId === agencyId);

// ---------- middleware (pages) ----------
console.log("== middleware");
const agent = await login(demo.firstAgency.agents[0].email, process.env.DEMO_PASSWORD);
check("agent login", agent.r.status === 200 && !!agent.cookie && agent.r.json?.user?.role === "dca_agent", `status=${agent.r.status}`);
await pages("agent", agent.cookie, ["/dca-performance"]);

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
const agent2 = await login(demo.firstAgency.agents[1].email, process.env.DEMO_PASSWORD);
const managerB = await login(demo.secondAgency.manager.email, process.env.DEMO_PASSWORD);
const agentB = await login(demo.secondAgency.agents[0].email, process.env.DEMO_PASSWORD);
const tenants = [
  ["manager A", dca], ["agent A1", agent], ["agent A2", agent2], ["manager B", managerB], ["agent B", agentB],
].map(([name, session]) => ({ name, cookie: session.cookie, user: session.r.json?.user }));
for (const t of tenants) check(`[${t.name}] login`, !!t.cookie && !!t.user?.agencyId, `role=${t.user?.role}`);
check("managers A and B are in different agencies", tenants[0].user?.agencyId !== tenants[3].user?.agencyId);

const allCases = (await req("GET", "/api/cases", { cookie: ac })).json?.cases ?? [];
const allAgencies = (await req("GET", "/api/dca-agencies", { cookie: ac })).json?.agencies ?? [];
const sameIds = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const logIds = {};

for (const t of tenants) {
  const { name, cookie, user } = t;
  const isAgent = user?.role === "dca_agent";
  const mine = allCases.filter((c) => c.dcaAgencyId === user?.agencyId && (!isAgent || c.assignedAgentId === user?.id));
  const others = allCases.filter((c) => !mine.includes(c));
  const mineIds = mine.map((c) => c.id);
  const myCustomerIds = [...new Set(mine.map((c) => c.customerId))];

  // cases
  const list = (await req("GET", "/api/cases", { cookie })).json?.cases ?? [];
  check(`[${name}] cases list = ${isAgent ? "own assigned cases" : "whole agency"}`, mine.length > 0 && sameIds(list.map((c) => c.id), mineIds),
    `got=${list.map((c) => c.caseNumber)} expected=${mine.map((c) => c.caseNumber)}`);
  for (const c of mine) {
    const reads = await Promise.all(["", "/notes", "/contacts", "/timeline", "/payments"].map((p) => req("GET", `/api/cases/${c.id}${p}`, { cookie })));
    check(`[${name}] GET own case ${c.caseNumber} + notes, contacts, timeline, payments`, reads.every((r) => r.status === 200), `statuses=${reads.map((r) => r.status)}`);
  }
  for (const c of others) {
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
    ]);
    if (!isAgent) {
      const assign = await req("POST", `/api/cases/${c.id}/assignee`, { cookie, body: { agentId: null } });
      check(`[${name}] 404: assign an agent on case ${c.caseNumber}`, assign.status === 404, `status=${assign.status}`);
    }
    check(`[${name}] 404: notes, contacts, timeline, payments (read + write) on case ${c.caseNumber}`, children.every((r) => r.status === 404),
      `statuses=${children.map((r) => r.status)}`);
  }
  const dash = (await req("GET", "/api/dashboard", { cookie })).json?.dashboard;
  check(`[${name}] dashboard counts only its cases`, dash?.dashboardMetrics?.totalCases === mine.length
    && dash?.dcaPerformance?.every((p) => p.agency.id === user?.agencyId), `total=${dash?.dashboardMetrics?.totalCases}`);

  // customers: only those with a visible case; nested cases scoped too
  const customers = (await req("GET", "/api/customers", { cookie })).json?.customers ?? [];
  check(`[${name}] customers list = customers of its cases`, sameIds(customers.map((c) => c.id), myCustomerIds),
    `got=${customers.length} expected=${myCustomerIds.length}`);
  for (const id of myCustomerIds) {
    const r = await req("GET", `/api/customers/${id}`, { cookie });
    const nested = r.json?.customer?.cases ?? [];
    check(`[${name}] GET own customer, nested cases scoped`, r.status === 200 && nested.every((c) => mineIds.includes(c.id)),
      `status=${r.status} nested=${nested.length}`);
  }
  for (const id of [...new Set(others.map((c) => c.customerId))].filter((id) => !myCustomerIds.includes(id))) {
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
const wf = (await req("POST", "/api/cases", {
  cookie: ac,
  body: { customerId, dcaAgencyId: agencyId, originalAmount: 1000, overdueAmount: 1000, priority: "low", notes: "smoke test workflow" },
})).json?.case;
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
const realloc = await req("PATCH", `/api/cases/${wf?.id}`, { cookie: ac, body: { dcaAgencyId: mgrB.user?.agencyId } });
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
const unassignContacted = await req("PATCH", `/api/cases/${wf?.id}`, { cookie: ac, body: { dcaAgencyId: null } });
check("unassign after contact -> 409", unassignContacted.status === 409 && unassignContacted.json?.code === "invalid_transition", `status=${unassignContacted.status}`);
const moved = await req("PATCH", `/api/cases/${wf?.id}`, { cookie: ac, body: { dcaAgencyId: mgrB.user?.agencyId } });
check("re-allocate to agency B resets to allocated", moved.status === 200 && moved.json?.case?.status === "allocated" && moved.json?.case?.assignedAgentId === null,
  `status=${moved.status} caseStatus=${moved.json?.case?.status}`);
check("[manager A] loses the re-allocated case", (await req("GET", `/api/cases/${wf?.id}`, { cookie: mgrA.cookie })).status === 404);
await step("[manager B] allocated -> contacted on the re-allocated case", mgrB.cookie, "contacted", undefined, 200, "contacted");

// ---------- notes, contact attempts, timeline ----------
console.log("== case activity");
const act = (await req("POST", "/api/cases", {
  cookie: ac,
  body: { customerId, dcaAgencyId: agencyId, originalAmount: 2000, overdueAmount: 2000, priority: "low", notes: "smoke test activity" },
})).json?.case;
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
const pc = (await req("POST", "/api/cases", {
  cookie: ac,
  body: { customerId, dcaAgencyId: agencyId, originalAmount: 1200, overdueAmount: 1000, priority: "low", notes: "smoke test payments" },
})).json?.case;
smokeCases.push(pc?.id);
const payUrl = `/api/cases/${pc?.id}/payments`;
const pay = (cookie, amount, extra = {}) => req("POST", payUrl, { cookie, body: { amount, paymentMethod: "upi", ...extra } });
const paidNow = async () => (await req("GET", `/api/cases/${pc?.id}`, { cookie: ac })).json?.case;
const first = await pay(ac, 100);
check("[admin] payment of 100 -> 201", first.status === 201 && first.json?.case?.paidAmount === "100.00" && first.json?.payment?.amount === "100.00",
  `status=${first.status} paid=${first.json?.case?.paidAmount}`);
check("[manager B] payment on agency A's case -> 404", (await pay(mgrB.cookie, 1)).status === 404);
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
const archiveOf = async (cookie) => (await req("GET", "/api/cases/archive", { cookie })).json?.archived ?? [];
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
const ag = (await req("POST", "/api/cases", {
  cookie: ac,
  body: { customerId, dcaAgencyId: agencyId, originalAmount: 500, overdueAmount: 500, priority: "low", notes: "smoke test agents" },
})).json?.case;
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
for (const [line, word] of [[6, "original_amount"], [7, "customer_name"], [8, "priority"], [9, "due_date"], [10, "fields"]]) {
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
check("amounts and priority read", ltd?.overdueAmount === "12000.50" && ltd?.originalAmount === "15000.00" && ltd?.priority === "high",
  `overdue=${ltd?.overdueAmount} priority=${ltd?.priority}`);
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
const archiveLeft = ((await req("GET", "/api/cases/archive", { cookie: ac })).json?.archived ?? []).filter((a) => smokeCases.includes(a.caseId));
check("deleting a case removes its archive row", archiveLeft.length === 0, `left=${archiveLeft.length}`);

// ---------- logout ----------
console.log("== logout");
for (const [role, cookie] of [["admin", ac], ["dca", dc], ["agent", agent.cookie], ...tenants.slice(2).map((t) => [t.name, t.cookie])]) {
  const out = await req("POST", "/api/auth/logout", { cookie });
  check(`[${role}] logout`, out.status === 200);
  check(`[${role}] session revoked`, (await req("GET", "/api/auth/me", { cookie })).status === 401);
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exitCode = failures ? 1 : 0;
