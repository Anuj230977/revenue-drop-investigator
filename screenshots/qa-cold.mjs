import { chromium } from "playwright";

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
await page.goto("http://127.0.0.1:8080/", { waitUntil: "networkidle" });
await page.getByText("Merchandise GMV", { exact: true }).waitFor({ timeout: 45000 });
const body = await page.locator("body").innerText();
console.log(
  JSON.stringify({
    title: await page.title(),
    syntheticDemoLoaded: body.includes("SYNTHETIC DEMO DATA"),
    comparison: body.includes("vs 2025-04"),
    errors,
  }),
);
await browser.close();
if (errors.length) process.exit(1);
