// README screenshots against a running server, best on freshly reset demo
// data. Usage: start the app (npm run dev), then: npm run screenshots [-- baseUrl]
// Signs in as in npm run layout-check (credentials from .env.local) and
// saves desktop shots at 1440x900 and one phone shot at 390x844 to
// docs/screenshots/.
import { mkdirSync, readFileSync } from "node:fs";
import { config } from "dotenv";
import { chromium } from "playwright";

config({ path: ".env.local", quiet: true });
const demo = JSON.parse(readFileSync("src/lib/db/demo-accounts.json", "utf8"));
const BASE = process.argv[2] || "http://localhost:3000";
const OUT = "docs/screenshots";
mkdirSync(OUT, { recursive: true });

const ADMIN = { role: "enterprise_admin", email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD };
const MANAGER = { role: "dca_manager", email: process.env.DCA_EMAIL, password: process.env.DCA_PASSWORD };
const AGENT = { role: "dca_agent", email: demo.firstAgency.agents[0].email, password: process.env.DEMO_PASSWORD };

async function login({ email, password, role }) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, role }),
  });
  if (!res.ok) throw new Error(`login ${email} as ${role}: HTTP ${res.status}`);
  return res.headers.getSetCookie().map((line) => {
    const [pair] = line.split(";");
    const i = pair.indexOf("=");
    return { name: pair.slice(0, i), value: pair.slice(i + 1), url: BASE };
  });
}

// Wait for data: network quiet and no skeletons left.
async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  await page
    .waitForFunction(() => !document.querySelector('[aria-busy="true"], [data-slot="skeleton"]') && !!document.querySelector("main"), null, { timeout: 60000 })
    .catch(() => {});
  await page.waitForTimeout(800);
}

const browser = await chromium.launch();
async function session(account, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: viewport.width < 500 ? 2 : 1 });
  if (account) await context.addCookies(await login(account));
  return { context, page: await context.newPage() };
}
async function shot(page, name, path, before) {
  await page.goto(BASE + path);
  // The dev server's Next.js indicator is not part of the app.
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await settle(page);
  if (before) {
    await before(page);
    await settle(page);
  }
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log(`saved ${OUT}/${name}.png`);
}

const desktop = { width: 1440, height: 900 };
try {
  const anon = await session(null, desktop);
  await shot(anon.page, "login", "/login");

  const admin = await session(ADMIN, desktop);
  const cases = await (await admin.context.request.get(`${BASE}/api/cases`)).json();
  const breached = cases.cases.find((c) => c.caseNumber === "DCA-2026-003") ?? cases.cases[0];
  const unassigned = cases.cases.find((c) => c.caseNumber === "DCA-2026-004");
  await shot(admin.page, "dashboard", "/");
  await shot(admin.page, "cases", "/cases");
  await shot(admin.page, "case-detail", `/cases/${breached.id}`);
  if (unassigned) {
    await shot(admin.page, "allocation", `/cases/${unassigned.id}`, (page) =>
      page.getByRole("button", { name: /^Allocate/ }).first().click()
    );
  }
  await shot(admin.page, "sla-monitoring", "/sla-monitoring");
  await shot(admin.page, "agencies", "/dca-performance");
  await shot(admin.page, "audit-log", "/audit-log");
  await shot(admin.page, "integrations", "/automation", (page) => page.getByRole("tab", { name: "Integrations" }).click());

  const manager = await session(MANAGER, desktop);
  await shot(manager.page, "manager-cases", "/cases");

  const phone = await session(AGENT, { width: 390, height: 844 });
  await shot(phone.page, "agent-phone", "/");
} finally {
  await browser.close();
}
