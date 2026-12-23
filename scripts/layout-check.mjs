// Desktop layout check against a running server (docs/PLAN.md, v0.8.1).
// Usage: start the app (npm run dev), then: npm run layout-check [-- baseUrl] [--size=1920] [--page=/cases]
// Signs in as each role (credentials from .env.local, as npm run smoke) and
// opens every page the role may see, a case detail, the main dialogs, sheets
// and tabs, the notifications panel and the login page at 1366x768, 1536x864
// and 1920x1080. It fails on:
//   - page-level horizontal scroll;
//   - an element sticking out of its card, or a card that scrolls sideways;
//   - wrapping in table cells (names, IDs, amounts, pills stay on one line;
//     a cell marked data-wrap may wrap);
//   - main content not spanning the width (a blank strip on the right);
//   - cards in one row of a grid with different heights.
// Screenshots go to layout-check/ (git-ignored).
import { mkdirSync, readFileSync } from "node:fs";
import { config } from "dotenv";
import { chromium } from "playwright";

config({ path: ".env.local", quiet: true });
const demo = JSON.parse(readFileSync("src/lib/db/demo-accounts.json", "utf8"));

const args = process.argv.slice(2);
const BASE = args.find((a) => !a.startsWith("--")) || "http://localhost:3000";
const ONLY = args.find((a) => a.startsWith("--size="))?.slice(7);
const PAGE = args.find((a) => a.startsWith("--page="))?.slice(7); // e.g. --page=/cases, --page=case, --page=login
const SIZES = [
  { width: 1366, height: 768 },
  { width: 1536, height: 864 },
  { width: 1920, height: 1080 },
].filter((s) => !ONLY || String(s.width) === ONLY);

const REQUIRED_ENV = ["ADMIN_EMAIL", "ADMIN_PASSWORD", "DCA_EMAIL", "DCA_PASSWORD", "DEMO_PASSWORD"];
const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(`layout-check: missing ${missing.join(", ")} in .env.local`);
  process.exit(1);
}

const ROLES = [
  { role: "enterprise_admin", tag: "admin", email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
  { role: "dca_manager", tag: "manager", email: process.env.DCA_EMAIL, password: process.env.DCA_PASSWORD },
  { role: "dca_agent", tag: "agent", email: demo.firstAgency.agents[0].email, password: process.env.DEMO_PASSWORD },
];

// Steps open a dialog, sheet or tab on the page; each returns false when the
// role does not have it. Pages per role follow src/lib/auth/page-access.ts.
const button = (name) => async (page) => clickIfVisible(page.getByRole("button", { name, exact: true }).first());
const tab = (name) => async (page) => clickIfVisible(page.getByRole("tab", { name }).first());
const firstRowSheet = (scope) => async (page) => clickIfVisible(page.locator(scope).first());

const PAGES = [
  { path: "/", name: "dashboard", roles: ["admin", "manager", "agent"] },
  {
    path: "/cases",
    name: "cases",
    roles: ["admin", "manager", "agent"],
    steps: [
      ["create-case", button("Create case")],
      ["import-csv", button("Import CSV")],
    ],
  },
  { path: "/ai-insights", name: "insights", roles: ["admin", "manager", "agent"] },
  {
    path: "/sla-monitoring",
    name: "sla",
    roles: ["admin", "manager", "agent"],
    steps: [
      ["alerts", async (page) => clickIfVisible(page.getByRole("button", { name: /^Alerts/ }).first())],
      ["history", button("History")],
      ["case-sheet", firstRowSheet('table [data-case-row="true"]')],
    ],
  },
  {
    path: "/dca-performance",
    name: "agencies",
    roles: ["admin", "manager"],
    steps: [
      ["leaderboard", button("Leaderboard")],
      ["history", button("History")],
      ["agency-sheet", firstRowSheet('[data-agency-row="true"]')],
      ["compact", async (page) => clickIfVisible(page.getByRole("button", { name: "Compact", exact: true }).first(), true)],
      ["card-view", async (page) => clickIfVisible(page.getByRole("button", { name: "Card view", exact: true }).first(), true)],
    ],
  },
  {
    path: "/collaboration",
    name: "collaboration",
    roles: ["admin", "manager", "agent"],
    steps: [["activity-tab", tab(/activity/i)]],
  },
  {
    path: "/automation",
    name: "automation",
    roles: ["admin"],
    steps: [
      ["new-rule", button("New rule")],
      ["sla-policies", tab(/SLA policies/i)],
    ],
  },
  { path: "/audit-log", name: "audit", roles: ["admin"] },
];
const CASE_STEPS = [
  ["allocate", button("Allocate")],
  ["re-allocate", button("Re-allocate")],
];

let failures = 0;
let checks = 0;
function report(label, ok, extra = "") {
  checks++;
  if (!ok) failures++;
  if (!ok || process.env.VERBOSE) console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "\n      " + extra : ""}`);
}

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

async function clickIfVisible(locator, stay = false) {
  if (!(await locator.isVisible().catch(() => false))) return false;
  await locator.click();
  return stay ? "stay" : true;
}

// Wait for data: network quiet and no skeletons left.
async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  await page
    .waitForFunction(
      () =>
        !document.querySelector('[aria-busy="true"], [data-slot="skeleton"]') &&
        !/^\s*Loading\.\.\.\s*$/m.test(document.body.innerText),
      null,
      { timeout: 60000 },
    )
    .catch(() => {});
  await page.waitForTimeout(500);
}

// All the layout rules, measured in the page. `scope` is "page" or "overlay"
// (the last open dialog or sheet).
async function measure(page, scope) {
  return page.evaluate((scope) => {
    const out = [];
    const vw = document.documentElement.clientWidth;
    const name = (el) => {
      const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 6).join(".") : "";
      const text = (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40);
      return `<${el.tagName.toLowerCase()}${cls ? "." + cls : ""}> "${text}"`;
    };
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const s = getComputedStyle(el);
      return s.visibility !== "hidden" && s.display !== "none";
    };
    const overlays = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].filter(visible);
    const root = scope === "overlay" ? overlays.pop() : document.querySelector("main");
    if (!root) return { error: `no ${scope === "overlay" ? "dialog or sheet opened" : "<main>"}` };

    // 1. Page-level horizontal scroll.
    const sw = document.documentElement.scrollWidth;
    if (sw > vw + 1) out.push(`page scrolls sideways: scrollWidth=${sw} clientWidth=${vw}`);

    // 2. Cards: nothing sticks out, nothing scrolls sideways inside them.
    const cards = [root, ...root.querySelectorAll('section, [data-slot="card"], .bg-panel, .rounded-lg.border, .rounded-xl.border')].filter(visible);
    const scrolls = [...root.querySelectorAll("*")].filter((el) => {
      if (!visible(el)) return false;
      const ox = getComputedStyle(el).overflowX;
      return (ox === "auto" || ox === "scroll") && el.scrollWidth > el.clientWidth + 1 && el.getAttribute("role") !== "tablist";
    });
    for (const el of scrolls) {
      const what = el.querySelector("table") ? "table has a horizontal scrollbar" : "scrolls sideways inside a card";
      out.push(`${what}: ${name(el)} scrollWidth=${el.scrollWidth} clientWidth=${el.clientWidth}`);
    }
    const clippedBy = (el, stop) => {
      for (let p = el.parentElement; p && p !== stop; p = p.parentElement) {
        const ox = getComputedStyle(p).overflowX;
        if (ox !== "visible") return true;
      }
      return false;
    };
    const seen = new Set();
    for (const card of cards) {
      const c = card.getBoundingClientRect();
      for (const el of card.querySelectorAll("*")) {
        if (seen.has(el) || !visible(el)) continue;
        if (getComputedStyle(el).position === "fixed" || el.closest('[role="dialog"]') !== card.closest('[role="dialog"]')) continue;
        const r = el.getBoundingClientRect();
        if ((r.right > c.right + 1 || r.left < c.left - 1) && !clippedBy(el, card)) {
          // Report the outermost offender only.
          seen.add(el);
          el.querySelectorAll("*").forEach((d) => seen.add(d));
          out.push(`sticks out of its card by ${Math.round(Math.max(r.right - c.right, c.left - r.left))}px: ${name(el)} in ${name(card)}`);
        }
      }
    }

    // 3. Wrapping in table cells.
    const lines = (node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top / 4)));
      return tops.size;
    };
    for (const cell of root.querySelectorAll("td, th")) {
      if (!visible(cell) || cell.closest("[data-wrap]")) continue;
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        if (!t.textContent.trim() || !visible(t.parentElement)) continue;
        if (lines(t) > 1) {
          out.push(`wraps in a table cell: ${name(t.parentElement)}`);
          break;
        }
      }
    }

    if (scope === "page") {
      // Sidebar as in the design screens: 14px side padding, logo and the
      // active item fully inside.
      const aside = document.querySelector("aside");
      if (aside && visible(aside)) {
        const a = aside.getBoundingClientRect();
        const logo = aside.querySelector("a > *")?.getBoundingClientRect();
        const active = aside.querySelector('[aria-current="page"]')?.getBoundingClientRect();
        if (logo && logo.left - a.left < 20) out.push(`sidebar logo too close to the edge: ${Math.round(logo.left - a.left)}px`);
        if (active && (active.left - a.left < 12 || a.right - active.right < 12)) out.push(`sidebar active item not inset: left ${Math.round(active.left - a.left)}px, right ${Math.round(a.right - active.right)}px`);
      }

      // 4. Main content spans the width: no blank strip on the right, or a
      //    centred max-width with even gaps.
      const main = root.getBoundingClientRect();
      const content = [...root.children].filter(visible).map((el) => el.getBoundingClientRect());
      if (content.length) {
        const left = Math.min(...content.map((r) => r.left));
        const right = Math.max(...content.map((r) => r.right));
        const gapL = left - main.left;
        const gapR = vw - right;
        if (gapR > 48 && Math.abs(gapR - gapL) > 8) out.push(`blank strip on the right: content ends at ${Math.round(right)} of ${vw} (left gap ${Math.round(gapL)}, right gap ${Math.round(gapR)})`);
      }

      // 5. Cards side by side (in one grid or flex row) have the same height.
      for (const grid of root.querySelectorAll("*")) {
        if (!visible(grid)) continue;
        const gs = getComputedStyle(grid);
        const isRow = gs.display === "grid" || (gs.display === "flex" && gs.flexDirection === "row");
        if (!isRow) continue;
        // A child is a card, or a column of cards (its first card's top to
        // its last card's bottom).
        const CARD = 'section, .bg-panel, [data-slot="card"]';
        const boxes = [...grid.children].filter(visible).map((k) => {
          if (k.matches(CARD)) return k.getBoundingClientRect();
          const inner = [...k.children].filter((c) => visible(c) && c.matches(CARD));
          if (!inner.length || getComputedStyle(k).position === "sticky") return null;
          const a = inner[0].getBoundingClientRect(), b = inner[inner.length - 1].getBoundingClientRect();
          return { top: a.top, bottom: b.bottom };
        }).filter(Boolean);
        const rows = new Map();
        for (const r of boxes) {
          const key = Math.round(r.top / 4);
          rows.set(key, [...(rows.get(key) || []), r]);
        }
        for (const rs of rows.values()) {
          const bottoms = rs.map((r) => r.bottom);
          if (rs.length > 1 && Math.max(...bottoms) - Math.min(...bottoms) > 2) {
            out.push(`cards side by side do not align at the bottom (${rs.map((r) => Math.round(r.bottom - r.top)).join(", ")}px tall): ${name(grid)}`);
            break;
          }
        }
      }
    }
    return { problems: [...new Set(out)] };
  }, scope);
}

async function check(page, label, scope, file) {
  await page.screenshot({ path: file, fullPage: scope === "page" });
  const m = await measure(page, scope);
  if (m.error) return report(`${label}: ${m.error}`, false);
  report(label, m.problems.length === 0, m.problems.slice(0, 8).join("\n      "));
}

async function closeOverlay(page) {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(350);
}

const browser = await chromium.launch();
try {
  for (const size of SIZES) {
    const OUT = `layout-check/${size.width}`;
    mkdirSync(OUT, { recursive: true });
    console.log(`== ${size.width}x${size.height}`);

    // Login page, signed out.
    if (!PAGE || PAGE === "login") {
      const context = await browser.newContext({ viewport: size });
      const page = await context.newPage();
      page.setDefaultNavigationTimeout(180000);
      await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
      await settle(page);
      await page.screenshot({ path: `${OUT}/login.png` });
      const sw = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      report(`[${size.width}] /login: no sideways scroll`, sw <= 1, `overflow ${sw}px`);
      await context.close();
    }

    for (const account of ROLES) {
      const context = await browser.newContext({ viewport: size });
      await context.addCookies(await login(account));
      const page = await context.newPage();
      page.setDefaultNavigationTimeout(180000);
      page.setDefaultTimeout(60000);
      const tag = `[${size.width} ${account.tag}]`;

      for (const p of PAGES.filter((x) => x.roles.includes(account.tag) && (!PAGE || PAGE === x.path))) {
        await page.goto(BASE + p.path, { waitUntil: "domcontentloaded" });
        await settle(page);
        await check(page, `${tag} ${p.path}`, "page", `${OUT}/${account.tag}-${p.name}.png`);
        for (const [stepName, open] of p.steps ?? []) {
          const opened = await open(page);
          if (!opened) continue;
          await settle(page);
          const overlay = await page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible').count();
          await check(page, `${tag} ${p.path} ${stepName}`, overlay ? "overlay" : "page", `${OUT}/${account.tag}-${p.name}-${stepName}.png`);
          if (overlay) await closeOverlay(page);
        }
      }

      // One case detail: the first case this role can see.
      const res = !PAGE || PAGE === "case" ? await page.request.get(`${BASE}/api/cases`, { timeout: 180000 }) : null;
      const first = res ? (await res.json().catch(() => null))?.cases?.[0] : null;
      if (first) {
        await page.goto(`${BASE}/cases/${first.id}`, { waitUntil: "domcontentloaded" });
        await settle(page);
        await check(page, `${tag} /cases/${first.caseNumber}`, "page", `${OUT}/${account.tag}-case-detail.png`);
        for (const [stepName, open] of CASE_STEPS) {
          if (!(await open(page))) continue;
          await settle(page);
          await check(page, `${tag} case detail ${stepName}`, "overlay", `${OUT}/${account.tag}-case-detail-${stepName}.png`);
          await closeOverlay(page);
        }
      } else if (res) {
        report(`${tag} has a case to open`, false);
      }

      // Notifications panel.
      const bell = !PAGE || PAGE === "notifications" ? page.getByRole("button", { name: /^Notifications/ }).first() : null;
      if (bell && !(await bell.isVisible().catch(() => false))) {
        await page.goto(`${BASE}/cases`, { waitUntil: "domcontentloaded" });
        await settle(page);
      }
      if (bell && (await bell.isVisible().catch(() => false))) {
        await bell.click();
        await page.waitForTimeout(600);
        await page.screenshot({ path: `${OUT}/${account.tag}-notifications.png` });
        const ok = await page.evaluate(() => {
          const pop = document.querySelector("[data-radix-popper-content-wrapper] > *");
          if (!pop) return "no panel";
          const r = pop.getBoundingClientRect();
          const out = [...pop.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > r.right + 1);
          return r.right <= document.documentElement.clientWidth && out.length === 0 ? "" : `panel ${Math.round(r.left)}-${Math.round(r.right)}, ${out.length} element(s) sticking out`;
        });
        report(`${tag} notifications panel`, ok === "", ok);
        await closeOverlay(page);
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
}

if (checks === 0) {
  console.log(`\nNO PAGES MATCHED${PAGE ? ` --page=${PAGE}` : ""}`);
  process.exit(1);
}
if (failures > 0) {
  console.log(`\n${failures} LAYOUT CHECK(S) FAILED (screenshots in layout-check/)`);
  process.exit(1);
}
console.log("\nALL LAYOUT CHECKS PASSED (screenshots in layout-check/)");
