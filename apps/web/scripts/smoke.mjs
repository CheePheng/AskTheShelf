// Drives the app in a browser at desktop and phone widths: every example question (answered from
// its recorded plan, so no model calls), the worked-out details, no console errors, no sideways
// scrolling. node scripts/smoke.mjs [url]
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const url = process.argv[2] ?? "http://localhost:4173/";
const out = "test-results/smoke";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch(process.env.CI ? {} : { channel: "msedge" });
const failures = [];
const fail = (msg) => {
  failures.push(msg);
  console.error(`FAIL ${msg}`);
};

for (const [name, width, height] of [
  ["desktop", 1440, 1000],
  ["phone", 390, 844],
]) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  let apiCalls = 0;
  page.on("request", (r) => {
    if (r.url().includes("/api/ask")) apiCalls++;
  });
  await page.goto(url, { waitUntil: "networkidle" });
  const answer = page.locator('section[aria-label="Answer"]');
  const examples = page.locator("form + div button");
  const count = await examples.count();
  if (count < 4) fail(`${name}: only ${count} example buttons`);
  for (let i = 0; i < count; i++) {
    const label = (await examples.nth(i).textContent())?.trim();
    await examples.nth(i).click();
    await page.waitForFunction(
      () =>
        document.querySelector('section[aria-label="Answer"]')?.getAttribute("aria-busy") ===
        "false",
    );
    const headline = (await answer.locator("h2").first().textContent())?.trim() ?? "";
    if (headline.length < 20) fail(`${name}: "${label}" gave no answer`);
    else console.log(`${name}  ${label}: ${headline.slice(0, 90)}`);
  }
  // The worked-out details show the plan and its SQL.
  await answer.getByText("How this answer was worked out").click();
  await answer.getByText("Technical details").click();
  if (!(await answer.getByText("The SQL this plan stands for").isVisible())) {
    fail(`${name}: no SQL in the technical details`);
  }
  if (apiCalls > 0) fail(`${name}: examples called the model ${apiCalls} times`);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  if (overflow > 0) fail(`${name}: scrolls sideways by ${overflow}px`);
  for (const e of errors) fail(`${name}: console error: ${e}`);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  await page.close();
}
await browser.close();
if (failures.length) {
  console.error(`\n${failures.length} problem(s)`);
  process.exit(1);
}
console.log("\nsmoke test passed");
