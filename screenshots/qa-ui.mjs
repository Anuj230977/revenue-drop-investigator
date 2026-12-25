import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = "http://127.0.0.1:8080";
const OUT = "screenshots";
const SYNTH = process.env.QA_SYNTH_DIR ?? "backend/data/synthetic";
mkdirSync(OUT, { recursive: true });

// Two orders on the first and last day of January so the upload covers one
// complete calendar month under the dataset-coverage completeness rule.
writeFileSync(
  `${OUT}/one_orders.csv`,
  "order_id,customer_id,order_status,order_purchase_timestamp\n" +
    "o1,c1,delivered,2025-01-01 10:00:00\n" +
    "o2,c1,delivered,2025-01-31 10:00:00\n",
);
writeFileSync(
  `${OUT}/one_items.csv`,
  "order_id,order_item_id,product_id,price,freight_value\n" +
    "o1,1,p1,100.0,5.0\n" +
    "o2,1,p1,100.0,5.0\n",
);

// Make the run repeatable: start from the synthetic demo dataset.
const demo = await fetch("http://127.0.0.1:8000/api/demo/load", { method: "POST" });
if (!demo.ok) throw new Error(`demo restore failed: ${demo.status}`);

const browser = await chromium.launch({
  headless: true,
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
});
const errors = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(`console: ${msg.text()}`);
});
page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));

await page.goto(BASE, { waitUntil: "networkidle" });
await page.getByText("Merchandise GMV", { exact: true }).waitFor({ timeout: 30000 });
await page.screenshot({ path: `${OUT}/qa-desktop-overview.png`, fullPage: true });

let bodyText = await page.locator("body").innerText();
console.log("title:", await page.title());
console.log("has synthetic label:", bodyText.includes("SYNTHETIC DEMO DATA"));
console.log("has KPI:", bodyText.includes("Average order value"));
console.log("has comparison months:", bodyText.includes("2025-04") && bodyText.includes("2025-05"));
console.log("desktop overflow:", await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));

// Change the baseline month and confirm the UI reflects the new comparison.
await page.getByLabel("Baseline month").selectOption("2025-03");
await page.getByText("vs 2025-03", { exact: false }).first().waitFor({ timeout: 30000 });
console.log("month change applied:", (await page.locator("body").innerText()).includes("vs 2025-03"));
await page.getByLabel("Baseline month").selectOption("2025-04");
await page.getByText("vs 2025-04", { exact: false }).first().waitFor({ timeout: 30000 });

// Walk every tab and capture text/screenshot.
for (const label of ["Revenue", "Categories", "Regions", "Data quality", "Exports"]) {
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${OUT}/qa-desktop-${label.toLowerCase().replaceAll(" ", "-")}.png`, fullPage: true });
  console.log(`tab ${label}:`, (await page.locator("main").innerText()).slice(0, 70).replace(/\n/g, " | "));
}

// Analyst ask (rule-based) and wait for the actual answer, not the hint text.
await page.getByRole("button", { name: "AI analyst", exact: true }).click();
await page.getByRole("button", { name: "Ask the analyst", exact: true }).click();
await page.getByText("Observed in the data", { exact: true }).waitFor({ timeout: 30000 });
await page.screenshot({ path: `${OUT}/qa-desktop-analyst-answer.png`, fullPage: true });
const analystText = await page.locator("main").innerText();
console.log("analyst answer rendered:", analystText.includes("RULE-BASED") && analystText.includes("$56,474"));
console.log("analyst answer excerpt:", analystText.replace(/\n/g, " | ").slice(analystText.indexOf("RULE-BASED"), analystText.indexOf("RULE-BASED") + 220));
console.log("ask button settled:", await page.getByRole("button", { name: "Ask the analyst", exact: true }).isEnabled());

// Quality tab, then upload the synthetic CSVs.
await page.getByRole("button", { name: "Data quality", exact: true }).click();
await page.locator('input[type="file"]').setInputFiles([
  `${SYNTH}/olist_orders_dataset.csv`,
  `${SYNTH}/olist_order_items_dataset.csv`,
  `${SYNTH}/olist_order_payments_dataset.csv`,
  `${SYNTH}/olist_customers_dataset.csv`,
  `${SYNTH}/olist_products_dataset.csv`,
  `${SYNTH}/product_category_name_translation.csv`,
]);
await page.getByText("UPLOADED CSV", { exact: true }).first().waitFor({ timeout: 60000 });
await page.waitForTimeout(600);
await page.screenshot({ path: `${OUT}/qa-desktop-after-upload.png`, fullPage: true });
bodyText = await page.locator("body").innerText();
console.log("after upload label present:", bodyText.includes("UPLOADED CSV"));
console.log("after upload history active:", (bodyText.match(/Active/g) ?? []).length >= 1);

// Exports tab links when comparison exists.
await page.getByRole("button", { name: "Exports", exact: true }).click();
await page.waitForTimeout(300);
let exportLinks = await page.locator('a[href^="/api/export/"]').evaluateAll((els) =>
  els.map((el) => ({ href: el.getAttribute("href"), disabled: el.getAttribute("aria-disabled") })),
);
console.log("export links:", JSON.stringify(exportLinks));
console.log("exports enabled with comparison:", exportLinks.length === 4 && exportLinks.every((l) => l.disabled === null));

// Upload a one-month dataset: the UI must explain why there is no comparison
// and must disable the comparison exports while keeping quality CSV.
await page.getByRole("button", { name: "Data quality", exact: true }).click();
await page.locator('input[type="file"]').setInputFiles([`${OUT}/one_orders.csv`, `${OUT}/one_items.csv`]);
await page.getByText("Only one complete month is available", { exact: false }).first().waitFor({ timeout: 60000 });
await page.waitForTimeout(300);
await page.getByRole("button", { name: "Exports", exact: true }).click();
await page.waitForTimeout(300);
exportLinks = await page.locator('a[href^="/api/export/"]').evaluateAll((els) =>
  els.map((el) => ({ href: el.getAttribute("href"), disabled: el.getAttribute("aria-disabled") })),
);
const noCompText = await page.locator("main").innerText();
console.log("one-month message shown:", noCompText.includes("Only one complete month is available"));
console.log("disabled export links:", JSON.stringify(exportLinks));
console.log("exports gated without comparison:", exportLinks.filter((l) => l.disabled === "true").length === 3 && exportLinks.some((l) => l.href === "/api/export/quality" && l.disabled === null));
await page.screenshot({ path: `${OUT}/qa-desktop-no-comparison.png`, fullPage: true });

// Restore the demo from the UI and confirm the comparison returns.
await page.getByRole("button", { name: "Data quality", exact: true }).click();
await page.getByRole("button", { name: "Restore demo data", exact: true }).click();
await page.getByText("SYNTHETIC DEMO DATA", { exact: true }).first().waitFor({ timeout: 60000 });
await page.getByRole("button", { name: "Overview", exact: true }).click();
await page.getByText("Merchandise GMV", { exact: true }).waitFor({ timeout: 30000 });
console.log("demo restored from UI:", (await page.locator("body").innerText()).includes("SYNTHETIC DEMO DATA"));

// Mobile layout check.
const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
const mobileErrors = [];
mobile.on("console", (msg) => {
  if (msg.type() === "error") mobileErrors.push(`console: ${msg.text()}`);
});
mobile.on("pageerror", (err) => mobileErrors.push(`pageerror: ${err.message}`));
await mobile.goto(BASE, { waitUntil: "networkidle" });
await mobile.getByText("Merchandise GMV", { exact: true }).waitFor({ timeout: 30000 });
await mobile.screenshot({ path: `${OUT}/qa-mobile-overview.png`, fullPage: true });
console.log("mobile overflow:", await mobile.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
console.log("mobile width:", await mobile.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })));

console.log("desktop errors:", JSON.stringify(errors));
console.log("mobile errors:", JSON.stringify(mobileErrors));
await browser.close();
if (errors.length || mobileErrors.length) process.exit(1);
