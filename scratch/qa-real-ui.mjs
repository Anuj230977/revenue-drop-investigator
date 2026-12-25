// Browser QA against the real Olist dataset (server DATA_DIR=scratch/real-olist-data).
// Phase A: six-file import (123185f783dd) end-to-end UI checks.
// Phase B: activate the two-file import from the old screenshots via the UI and
//          verify the payments-unavailable + unassigned-category fixes, then
//          restore the six-file import.
import { chromium } from "playwright";

const BASE = "http://127.0.0.1:8080";
const OUT = "screenshots";
const results = [];
const note = (name, ok, detail = "") => {
  results.push([name, ok, detail]);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " :: " + detail : ""}`);
};

const browser = await chromium.launch({
  headless: true,
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
});
const errors = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));

const nextAnalyze = async (action) => {
  const respP = page.waitForResponse((r) => r.url().includes("/api/analyze"), { timeout: 120000 });
  await action();
  const resp = await respP;
  await page.waitForTimeout(500);
  return resp.json();
};

// ---------------- Phase A: six-file real dataset ----------------
await page.goto(BASE, { waitUntil: "networkidle" });
await page.getByText("Merchandise GMV", { exact: true }).waitFor({ timeout: 60000 });
await page.screenshot({ path: `${OUT}/qa-real-desktop-overview.png`, fullPage: true });

let body = await page.locator("body").innerText();
note("title", (await page.title()).includes("Revenue Drop Investigator"));
note("label REAL OLIST SIX FILES", body.includes("REAL OLIST SIX FILES"));
note("not flagged synthetic", !body.includes("Synthetic demo data"));
note("default comparison 2018-07 vs 2018-08", body.includes("vs 2018-07") && body.includes("2018-08"));
note("GMV KPI $838,577", body.includes("$838,577"));
note("change KPI \u2212$29,377", body.includes("\u2212$29,377"));
note("orders 6,159 \u2192 6,351", body.includes("6,159") && body.includes("6,351"));

const baselineOptions = await page.getByLabel("Baseline month").locator("option").allTextContents();
note("month dropdown starts at 2016-10", baselineOptions[0] === "2016-10", JSON.stringify(baselineOptions.slice(0, 3)));
note("partial 2016-09 not selectable", !baselineOptions.includes("2016-09"));
note("month dropdowns enabled", !(await page.getByLabel("Baseline month").isDisabled()));

const sepRow = await page.getByRole("row").filter({ hasText: "2016-09" }).innerText();
note("2016-09 row Incomplete with n/a growth", /\b2016-09\b/.test(sepRow) && sepRow.includes("Incomplete") && sepRow.includes("n/a"), sepRow.replace(/\n/g, " | "));

// Auto month mode: changing a filter must re-run auto selection, not send stale months.
const spResp = await nextAnalyze(() => page.getByLabel("State").selectOption("SP"));
note("state filter in auto mode keeps auto months", spResp.comparison?.baseline_month === "2018-07" && spResp.comparison?.current_month === "2018-08", JSON.stringify([spResp.comparison?.baseline_month, spResp.comparison?.current_month]));
note("no error banner after state change", !(await page.locator('[role="alert"]').count()));
await nextAnalyze(() => page.getByLabel("State").selectOption("all"));

// Pinned month mode: explicit month survives a filter change.
const pinResp = await nextAnalyze(() => page.getByLabel("Baseline month").selectOption("2018-06"));
note("pinning baseline sends 2018-06", pinResp.comparison?.baseline_month === "2018-06", JSON.stringify([pinResp.comparison?.baseline_month, pinResp.comparison?.current_month]));
body = await page.locator("body").innerText();
note("UI shows vs 2018-06", body.includes("vs 2018-06"));
const pinnedResp = await nextAnalyze(() => page.getByLabel("State").selectOption("RJ"));
note("pinned month survives filter change", pinnedResp.comparison?.baseline_month === "2018-06" && pinnedResp.comparison?.current_month === "2018-08", JSON.stringify([pinnedResp.comparison?.baseline_month, pinnedResp.comparison?.current_month]));

// Back to a clean auto state for the tab walk.
await page.reload({ waitUntil: "networkidle" });
await page.getByText("Merchandise GMV", { exact: true }).waitFor({ timeout: 60000 });
body = await page.locator("body").innerText();
note("reload restores auto months", body.includes("vs 2018-07"));

for (const label of ["Revenue", "Categories", "Regions", "Data quality", "Exports"]) {
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/qa-real-desktop-${label.toLowerCase().replaceAll(" ", "-")}.png`, fullPage: true });
}
await page.getByRole("button", { name: "Revenue", exact: true }).click();
await page.waitForTimeout(400);
body = await page.locator("main").innerText();
note("revenue: volume +$26,204 ticket \u2212$55,581 reconciles", body.includes("+$26,204") && body.includes("\u2212$55,581") && body.includes("reconciles"));
note("revenue: payments KPI $2,013,318", body.includes("$2,013,318"));
note("revenue: payments hint (not unavailable)", body.includes("Reconciliation only, never joined into GMV") && !body.includes("reconciliation unavailable"));

await page.getByRole("button", { name: "Categories", exact: true }).click();
await page.waitForTimeout(400);
body = await page.locator("main").innerText();
note("categories in scope 69", body.includes("69"));
note("worst category watches_gifts \u2212$25,398 (rounded)", body.includes("watches_gifts") && body.includes("\u2212$25,398"));
note("best category health_beauty +$15,867 (rounded)", body.includes("health_beauty") && body.includes("+$15,867"));
note("no literal nan slice", (await page.getByText("nan", { exact: true }).count()) === 0);

await page.getByRole("button", { name: "Regions", exact: true }).click();
await page.waitForTimeout(400);
body = await page.locator("main").innerText();
note("27 states in scope", /states in scope/i.test(body) && body.includes("27"));
note("worst state BA \u2212$20,755", body.includes("BA") && body.includes("\u2212$20,755"));
note("best state SP +$66,086 in table", body.includes("SP") && body.includes("+$66,086"));

await page.getByRole("button", { name: "Data quality", exact: true }).click();
await page.waitForTimeout(500);
body = await page.locator("main").innerText();
note("stored orders 99,441 / items 112,650", body.includes("99,441") && body.includes("112,650"));
note("payment gap $165,319 (not n/a)", body.includes("$165,319"));
note("unassigned 0 states \u00b7 1,603 items", /0 states \u00b7 1,603 items/.test(body));
note("issues: missing category 610", /\bmissing category\b/.test(body) && body.includes("610"));
note("issues: missing translation 13", /\bmissing translation\b/.test(body) && /\b13\b/.test(body));
note("files table lists real row counts", body.includes("103,886") && body.includes("32,951") && body.includes("71"));
note("import history shows six-file + nine-file + upload", body.includes("REAL OLIST SIX FILES") && body.includes("REAL OLIST NINE FILES") && body.includes("UPLOADED CSV"));

// Analyst: states question and categories question.
await page.getByRole("button", { name: "AI analyst", exact: true }).click();
await page.getByRole("button", { name: "Which states drove the change in GMV?", exact: true }).click();
await page.getByRole("button", { name: "Ask the analyst", exact: true }).click();
await page.getByText("Observed in the data", { exact: true }).waitFor({ timeout: 60000 });
await page.waitForTimeout(300);
body = await page.locator("main").innerText();
note("analyst states answer: largest negative contribution wording", body.includes("largest negative contribution"));
note("analyst states answer names BA and SP", body.includes("BA") && body.includes("SP"));
note("analyst answer labelled RULE-BASED", body.includes("RULE-BASED"));
await page.screenshot({ path: `${OUT}/qa-real-desktop-analyst-states.png`, fullPage: true });

await page.getByRole("button", { name: "Which product categories contributed most to the change?", exact: true }).click();
await page.getByRole("button", { name: "Ask the analyst", exact: true }).click();
await page.waitForTimeout(1500);
body = await page.locator("main").innerText();
note("analyst categories answer names both directions", body.includes("watches_gifts") && body.includes("health_beauty"));

await page.getByRole("button", { name: "Exports", exact: true }).click();
await page.waitForTimeout(300);
const exportLinks = await page.locator('a[href^="/api/export/"]').evaluateAll((els) =>
  els.map((el) => ({ href: el.getAttribute("href"), disabled: el.getAttribute("aria-disabled") })),
);
note("exports: 4 links all enabled", exportLinks.length === 4 && exportLinks.every((l) => l.disabled === null), JSON.stringify(exportLinks));

// ---------------- Phase B: two-file import via the UI ----------------
await page.getByRole("button", { name: "Data quality", exact: true }).click();
const uploadedResp = await nextAnalyze(() =>
  page.locator("tr", { hasText: "UPLOADED CSV" }).first().getByRole("button", { name: "Activate", exact: true }).click(),
);
note("two-file activated via UI", uploadedResp.label === "UPLOADED CSV", JSON.stringify(uploadedResp.label));
note("two-file auto comparison present", uploadedResp.comparison?.baseline_month === "2018-07", JSON.stringify([uploadedResp.comparison?.baseline_month, uploadedResp.comparison?.current_month]));
note("two-file: months reset to auto after activation", uploadedResp.comparison?.baseline_month === "2018-07" && uploadedResp.comparison?.current_month === "2018-08");

await page.getByRole("button", { name: "Overview", exact: true }).click();
await page.waitForTimeout(400);
body = await page.locator("body").innerText();
note("two-file: GMV still exact ($867,953 -> $838,577)", body.includes("$838,577") && body.includes("$867,953"));
await page.getByRole("button", { name: "Revenue", exact: true }).click();
await page.waitForTimeout(400);
body = await page.locator("main").innerText();
note("two-file: payments KPI n/a with unavailable hint", body.includes("No payments file in this import \u2014 reconciliation unavailable"));
note("two-file: no fake payment total", !body.includes("$2,013,318"));
await page.screenshot({ path: `${OUT}/qa-real-two-files-revenue.png`, fullPage: true });

await page.getByRole("button", { name: "Categories", exact: true }).click();
await page.waitForTimeout(400);
body = await page.locator("main").innerText();
note("two-file: categories roll up to unassigned", body.includes("unassigned"));
note("two-file: no literal nan slice", (await page.getByText("nan", { exact: true }).count()) === 0);
note("two-file: worst contribution is the whole change", body.includes("\u2212$29,377"));
await page.screenshot({ path: `${OUT}/qa-real-two-files-categories.png`, fullPage: true });

await page.getByRole("button", { name: "Regions", exact: true }).click();
await page.waitForTimeout(400);
body = await page.locator("main").innerText();
note("two-file: regions roll up to UNASSIGNED", body.includes("UNASSIGNED"));
await page.screenshot({ path: `${OUT}/qa-real-two-files-regions.png`, fullPage: true });

await page.getByRole("button", { name: "Data quality", exact: true }).click();
await page.waitForTimeout(500);
body = await page.locator("main").innerText();
note("two-file: payment gap n/a with unavailable hint", body.includes("No payments file imported \u2014 gap unavailable"));
note("two-file: unassigned 99,441 states \u00b7 112,650 items", /99,441 states \u00b7 112,650 items/.test(body));
note("two-file: issues include missing payments/customers/products", body.includes("missing payments") && body.includes("missing customers") && body.includes("missing products"));
await page.screenshot({ path: `${OUT}/qa-real-two-files-quality.png`, fullPage: true });

// Restore the six-file import through the UI.
await page.getByRole("button", { name: "Data quality", exact: true }).click();
const restoredResp = await nextAnalyze(() =>
  page.locator("tr", { hasText: "REAL OLIST SIX FILES" }).first().getByRole("button", { name: "Activate", exact: true }).click(),
);
note("six-file restored via UI", restoredResp.label === "REAL OLIST SIX FILES", JSON.stringify(restoredResp.label));
await page.getByRole("button", { name: "Overview", exact: true }).click();
await page.getByText("Merchandise GMV", { exact: true }).waitFor({ timeout: 30000 });
body = await page.locator("body").innerText();
note("six-file restored: GMV KPI back ($838,577)", body.includes("$838,577"));
note("six-file restored: month dropdowns re-enabled after reset", !(await page.getByLabel("Baseline month").isDisabled()));
note("six-file restored: auto months after reset", body.includes("vs 2018-07"));

// Mobile viewport.
const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
const mobileErrors = [];
mobile.on("console", (m) => { if (m.type() === "error") mobileErrors.push("console: " + m.text()); });
mobile.on("pageerror", (e) => mobileErrors.push("pageerror: " + e.message));
await mobile.goto(BASE, { waitUntil: "networkidle" });
await mobile.getByText("Merchandise GMV", { exact: true }).waitFor({ timeout: 60000 });
await mobile.screenshot({ path: `${OUT}/qa-real-mobile-overview.png`, fullPage: true });
const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
note("mobile: no horizontal overflow", overflow <= 0, String(overflow));

console.log("desktop errors:", JSON.stringify(errors));
console.log("mobile errors:", JSON.stringify(mobileErrors));
await browser.close();

const failed = results.filter(([, ok]) => !ok);
console.log(`\nSUMMARY: ${results.length - failed.length} passed, ${failed.length} failed`);
if (failed.length || errors.length || mobileErrors.length) {
  for (const [name, , detail] of failed) console.log("  FAILED:", name, detail);
  process.exit(1);
}
