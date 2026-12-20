// HTTP smoke test against a running server, using the same calls the UI makes.
// Usage: start the app (npm run dev), then: npm run smoke [-- baseUrl]
// Credentials come from .env.local (ADMIN_EMAIL, ADMIN_PASSWORD, DCA_EMAIL,
// DCA_PASSWORD), the same users db:seed creates. It creates one case and
// deletes it again at the end.
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });

const REQUIRED_ENV = ["ADMIN_EMAIL", "ADMIN_PASSWORD", "DCA_EMAIL", "DCA_PASSWORD"];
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

async function login(email, password) {
  const r = await req("POST", "/api/auth/login", { body: { email, password } });
  const setCookie = r.headers.get("set-cookie") || "";
  const m = setCookie.match(/auth_token=([^;]+)/);
  return { r, cookie: m ? `auth_token=${m[1]}` : null };
}

async function pages(role, cookie) {
  for (const p of PAGES) {
    const r = await req("GET", p, { cookie });
    check(`[${role}] page ${p} loads`, r.status === 200, `status=${r.status}`);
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

const statusChanged = await req("PATCH", `/api/cases/${newCase?.id}`, { cookie: ac, body: { status: "negotiating" } });
check("admin status change -> negotiating", statusChanged.status === 200 && statusChanged.json?.case?.status === "negotiating",
  `status=${statusChanged.status} caseStatus=${statusChanged.json?.case?.status}`);

const logs = (await req("GET", "/api/activity-logs?limit=10", { cookie: ac })).json?.logs || [];
const forCase = logs.filter((l) => l.entityId === newCase?.id).map((l) => l.action);
check("audit rows for create + assign + status_change",
  ["create", "assign", "status_change"].every((a) => forCase.includes(a)), `actions=${forCase.join(",")}`);

// response shapes the pages read
const one = await req("GET", `/api/cases/${newCase?.id}`, { cookie: ac });
check("GET /api/cases/:id shape", one.status === 200 && one.json?.success === true && Array.isArray(one.json?.case?.notes)
  && Array.isArray(one.json?.case?.payments) && one.json?.case?.customer?.id === customerId && one.json?.case?.dcaAgency?.id === agencyId);
const list = (await req("GET", "/api/cases", { cookie: ac })).json;
check("GET /api/cases shape", list?.success === true && typeof list?.total === "number" && list?.cases?.[0]?.customer && "assignedByUser" in (list?.cases?.[0] ?? {}));
check("GET /api/cases?status=negotiating filters in SQL",
  (await req("GET", "/api/cases?status=negotiating", { cookie: ac })).json?.cases?.every((c) => c.status === "negotiating") === true);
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
  ["PATCH", `/api/cases/${newCase?.id}`, { status: "active" }, "old status spelling"],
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
  ["GET", `/api/cases/${ghost}`], ["PATCH", `/api/cases/${ghost}`, { status: "contacted" }], ["DELETE", `/api/cases/${ghost}`],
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

// DCA: allowed update on own case
const dcaStatus = await req("PATCH", `/api/cases/${newCase?.id}`, { cookie: dc, body: { status: "contacted", contactAttempts: 1 } });
check("[dca] status change on own case", dcaStatus.status === 200 && dcaStatus.json?.case?.status === "contacted",
  `status=${dcaStatus.status} caseStatus=${dcaStatus.json?.case?.status}`);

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
  ["PATCH", `/api/cases/${unassignedCase?.id}`, { status: "contacted" }, "update other case"],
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

// ---------- cleanup ----------
console.log("== cleanup");
const removed = await req("DELETE", `/api/cases/${newCase?.id}`, { cookie: ac });
check("admin deletes the smoke-test case", removed.status === 200, `status=${removed.status}`);
check("deleted case -> 404", (await req("GET", `/api/cases/${newCase?.id}`, { cookie: ac })).status === 404);

// ---------- logout ----------
console.log("== logout");
for (const [role, cookie] of [["admin", ac], ["dca", dc]]) {
  const out = await req("POST", "/api/auth/logout", { cookie });
  check(`[${role}] logout`, out.status === 200);
  check(`[${role}] session revoked`, (await req("GET", "/api/auth/me", { cookie })).status === 401);
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exitCode = failures ? 1 : 0;
