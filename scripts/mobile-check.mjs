// Phone layout check against a running server (docs/PLAN.md, Phase 7).
// Usage: start the app (npm run dev), then: npm run mobile-check [-- baseUrl] [--desktop]
// Signs in as each role (credentials from .env.local, as npm run smoke), opens
// every page the role may see plus one case detail and the main dialogs at
// 390x844, and fails when the page scrolls sideways or a dialog is wider
// than the screen. Screenshots go to mobile-check/ (git-ignored).
// --desktop takes the same screenshots at 1440x900 and checks nothing.
import { mkdirSync, readFileSync } from "node:fs";
import { config } from "dotenv";
import { chromium } from "playwright";

config({ path: ".env.local", quiet: true });
const demo = JSON.parse(readFileSync("src/lib/db/demo-accounts.json", "utf8"));

const args = process.argv.slice(2);
const DESKTOP = args.includes("--desktop");
const BASE = args.find((a) => !a.startsWith("--")) || "http://localhost:3000";
const VIEWPORT = DESKTOP ? { width: 1440, height: 900 } : { width: 390, height: 844 };
const OUT = `mobile-check/${DESKTOP ? "desktop" : "phone"}`;
mkdirSync(OUT, { recursive: true });

const REQUIRED_ENV = ["ADMIN_EMAIL", "ADMIN_PASSWORD", "DCA_EMAIL", "DCA_PASSWORD", "DEMO_PASSWORD"];
const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(`mobile-check: missing ${missing.join(", ")} in .env.local`);
  process.exit(1);
}

const ROLES = [
  { role: "enterprise_admin", tag: "admin", email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
  { role: "dca_manager", tag: "manager", email: process.env.DCA_EMAIL, password: process.env.DCA_PASSWORD },
  { role: "dca_agent", tag: "agent", email: demo.firstAgency.agents[0].email, password: process.env.DEMO_PASSWORD },
];

// Pages per role (src/lib/auth/page-access.ts) and the dialogs opened on each.
const PAGES = [
  { path: "/", name: "dashboard", roles: ["admin", "manager", "agent"] },
  { path: "/cases", name: "cases", roles: ["admin", "manager", "agent"], dialogs: ["Create case", "Import CSV"] },
  { path: "/ai-insights", name: "insights", roles: ["admin", "manager", "agent"] },
  { path: "/sla-monitoring", name: "sla", roles: ["admin", "manager", "agent"] },
  { path: "/dca-performance", name: "agencies", roles: ["admin", "manager"], dialogs: ["Leaderboard"] },
  { path: "/collaboration", name: "collaboration", roles: ["admin", "manager", "agent"] },
  { path: "/automation", name: "automation", roles: ["admin"], dialogs: ["New rule"] },
  { path: "/audit-log", name: "audit", roles: ["admin"] },
];
const CASE_DIALOGS = ["Allocate", "Re-allocate"];

let failures = 0;
function report(label, ok, extra = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "\n      " + extra : ""}`);
}

async function login({ email, password, role }) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, role }),
  });
  if (!res.ok) throw new Error(`login ${email} as ${role}: HTTP ${res.status}`);
  const cookies = res.headers.getSetCookie().map((line) => {
    const [pair] = line.split(";");
    const i = pair.indexOf("=");
    return { name: pair.slice(0, i), value: pair.slice(i + 1), url: BASE };
  });
  return cookies;
}

// Wait for data: network quiet and no skeletons left.
async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  await page
    .waitForFunction(
      () =>
        !document.querySelector('[aria-busy="true"], [data-slot="skeleton"]') &&
        !/^\s*Loading\.\.\.\s*$/m.test(document.body.innerText) &&
        !!document.querySelector("main"),
      null,
      { timeout: 60000 },
    )
    .catch(() => {});
  await page.waitForTimeout(400);
}

// Sideways overflow of the page, with the elements that stick out (outside
// any element that scrolls or clips on its own).
async function overflow(page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const width = document.documentElement.scrollWidth;
    const offenders = [];
    if (width > vw) {
      const clips = (el) => {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const ox = getComputedStyle(p).overflowX;
          if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return true;
        }
        return false;
      };
      for (const el of document.body.querySelectorAll("*")) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > vw + 1 && !clips(el)) {
          const cls = typeof el.className === "string" ? el.className.slice(0, 90) : "";
          offenders.push(`<${el.tagName.toLowerCase()} class="${cls}"> right=${Math.round(r.right)} w=${Math.round(r.width)}`);
        }
      }
    }
    return { width, vw, offenders: offenders.slice(0, 6) };
  });
}

// Open dialogs (role=dialog) must fit the screen and not scroll sideways.
async function dialogFits(page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const d = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].pop();
    if (!d) return { found: false };
    const r = d.getBoundingClientRect();
    const inner = [...d.querySelectorAll("*")].filter((el) => {
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.right <= r.right + 1) return false;
      for (let p = el.parentElement; p && p !== d; p = p.parentElement) {
        const ox = getComputedStyle(p).overflowX;
        if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return false;
      }
      return true;
    });
    return {
      found: true,
      ok: r.left >= -1 && r.right <= vw + 1 && d.scrollWidth <= d.clientWidth + 1 && inner.length === 0,
      detail: `left=${Math.round(r.left)} right=${Math.round(r.right)} scrollWidth=${d.scrollWidth} clientWidth=${d.clientWidth} sticking out=${inner
        .slice(0, 3)
        .map((el) => `<${el.tagName.toLowerCase()} class="${String(el.className).slice(0, 60)}">`)
        .join(" ")}`,
    };
  });
}

// Click a visible button by name, or find it in the "More actions" menu.
async function openAction(page, name) {
  const button = page.getByRole("button", { name, exact: true }).first();
  if (await button.isVisible().catch(() => false)) {
    await button.click();
    return true;
  }
  const more = page.getByRole("button", { name: "More actions" }).first();
  if (await more.isVisible().catch(() => false)) {
    await more.click();
    const item = page.getByRole("menuitem", { name, exact: true }).first();
    if (await item.isVisible().catch(() => false)) {
      await item.click();
      return true;
    }
    await page.keyboard.press("Escape");
  }
  return false;
}

// Position of the header's right group (bell + avatar), the page width,
// and the open popup's box, if any.
async function headerState(page) {
  return page.evaluate(() => {
    const g = document.querySelector("[data-header-right]")?.getBoundingClientRect();
    const pops = [...document.querySelectorAll("[data-radix-popper-content-wrapper] > *")];
    const p = pops.length ? pops[pops.length - 1].getBoundingClientRect() : null;
    return {
      left: g ? Math.round(g.left) : null,
      right: g ? Math.round(g.right) : null,
      width: document.documentElement.scrollWidth,
      vw: document.documentElement.clientWidth,
      popup: p ? { left: Math.round(p.left), right: Math.round(p.right), top: Math.round(p.top), bottom: Math.round(p.bottom) } : null,
      vh: window.innerHeight,
    };
  });
}

// Opens a header popup and checks that nothing moves and it stays on screen.
async function checkHeaderPopup(page, tag, what, name) {
  const button = page.getByRole("button", { name }).first();
  if (!(await button.isVisible().catch(() => false))) {
    report(`[${tag}] header: "${what}" button visible`, false);
    return;
  }
  const before = await headerState(page);
  await button.click();
  await page.waitForTimeout(600);
  const after = await headerState(page);
  await page.screenshot({ path: `${OUT}/${tag}-header-${what.replace(/\W+/g, "-")}.png` });
  if (!DESKTOP) {
    const moved = Math.abs(after.left - before.left) > 1 || Math.abs(after.right - before.right) > 1;
    report(`[${tag}] ${what}: header right group stays put`, !moved, `before ${before.left}-${before.right}, after ${after.left}-${after.right}`);
    report(`[${tag}] ${what}: header right group pinned right`, after.right <= after.vw && after.right >= after.vw - 48, `right=${after.right} innerWidth=${after.vw}`);
    report(`[${tag}] ${what}: page width unchanged`, after.width === before.width && after.width <= after.vw, `before ${before.width}, after ${after.width}, innerWidth ${after.vw}`);
    const p = after.popup;
    report(`[${tag}] ${what}: popup opened on screen`, !!p && p.left >= 0 && p.right <= after.vw && p.top >= 0, p ? `${p.left}-${p.right} x ${p.top}-${p.bottom}` : "no popup");
  }
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
}

async function checkPage(page, label, file) {
  await settle(page);
  await page.screenshot({ path: `${OUT}/${file}.png`, fullPage: true });
  if (DESKTOP) return console.log(`shot  ${label}`);
  const o = await overflow(page);
  report(`${label}: no sideways scroll`, o.width <= o.vw, `scrollWidth=${o.width} innerWidth=${o.vw}\n      ${o.offenders.join("\n      ")}`);
}

async function checkDialog(page, label, file, name) {
  if (!(await openAction(page, name))) {
    console.log(`skip  ${label}: no "${name}" for this role`);
    return;
  }
  await page.waitForTimeout(600);
  // Wait for the dialog's own data (e.g. the allocation scores) to load.
  await page
    .waitForFunction(() => !document.querySelector('[role="dialog"] [data-slot="skeleton"], [role="dialog"] [aria-busy="true"]'), null, { timeout: 30000 })
    .catch(() => {});
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/${file}.png` });
  if (!DESKTOP) {
    const d = await dialogFits(page);
    report(`${label}: "${name}" fits the screen`, d.found && d.ok, d.found ? d.detail : "no dialog opened");
    const o = await overflow(page);
    report(`${label}: "${name}" no sideways scroll`, o.width <= o.vw, o.offenders.join("\n      "));
  }
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
}

const browser = await chromium.launch();
try {
  for (const account of ROLES) {
    console.log(`== ${account.tag} (${VIEWPORT.width}x${VIEWPORT.height})`);
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, hasTouch: !DESKTOP, isMobile: !DESKTOP });
    await context.addCookies(await login(account));
    const page = await context.newPage();
    // First visits compile the page in dev mode.
    page.setDefaultNavigationTimeout(180000);
    page.setDefaultTimeout(60000);

    for (const p of PAGES.filter((x) => x.roles.includes(account.tag))) {
      await page.goto(BASE + p.path, { waitUntil: "domcontentloaded" });
      const label = `[${account.tag}] ${p.path}`;
      await checkPage(page, label, `${account.tag}-${p.name}`);
      for (const name of p.dialogs ?? []) {
        await checkDialog(page, label, `${account.tag}-${p.name}-${name.replace(/\W+/g, "-").toLowerCase()}`, name);
      }
    }

    // One case detail: the first case this role can see.
    const res = await page.request.get(`${BASE}/api/cases`, { timeout: 180000 });
    const first = (await res.json().catch(() => null))?.cases?.[0];
    if (first) {
      await page.goto(`${BASE}/cases/${first.id}`, { waitUntil: "domcontentloaded" });
      const label = `[${account.tag}] /cases/${first.caseNumber}`;
      await checkPage(page, label, `${account.tag}-case-detail`);
      for (const name of CASE_DIALOGS) {
        await checkDialog(page, label, `${account.tag}-case-detail-${name.toLowerCase()}`, name);
      }
    } else {
      report(`[${account.tag}] has a case to open`, false);
    }

    // Header popups: the account menu and the notifications bell.
    await page.goto(`${BASE}/cases`, { waitUntil: "domcontentloaded" });
    await settle(page);
    await checkHeaderPopup(page, account.tag, "account menu", /^Account menu/);
    await checkHeaderPopup(page, account.tag, "notifications", /^Notifications/);

    // Phone navigation drawer.
    if (!DESKTOP) {
      const menu = page.getByRole("button", { name: "Open navigation" }).first();
      if (await menu.isVisible().catch(() => false)) {
        await menu.click();
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${OUT}/${account.tag}-drawer.png` });
        const d = await dialogFits(page);
        report(`[${account.tag}] navigation drawer fits the screen`, d.found && d.ok, d.found ? d.detail : "no drawer");
        await page.keyboard.press("Escape");
      }
    }
    await context.close();
  }
} finally {
  await browser.close();
}

console.log(DESKTOP ? `\nScreenshots in ${OUT}/` : failures ? `\n${failures} CHECK(S) FAILED (screenshots in ${OUT}/)` : `\nALL MOBILE CHECKS PASSED (screenshots in ${OUT}/)`);
process.exit(DESKTOP ? 0 : failures ? 1 : 0);
