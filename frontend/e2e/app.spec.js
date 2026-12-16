import { test, expect } from "@playwright/test";

// Console errors and uncaught exceptions fail a test. Web fonts come from Google and may be
// unreachable offline, so those requests are ignored.
function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    if (/fonts\.(googleapis|gstatic)\.com/.test(m.location()?.url || "")) return;
    errors.push(m.text());
  });
  return errors;
}

test.describe("desktop", () => {
  test("the overview shows its results and limits and leads to the scan", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/");
    await expect(page).toHaveTitle(/Fusion First/);
    await expect(page.getByRole("region", { name: "Guard vs Llama Guard 3" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Limits" })).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await page.getByRole("link", { name: "Run Demo", exact: true }).click();
    await expect(page).toHaveURL(/\/scan$/);
    expect(errors).toEqual([]);
  });

  test("run it locally: the overview links straight to the setup on /use", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Run Locally", exact: true }).first().click();
    await expect(page).toHaveURL(/\/use#local$/);
    await expect(page.getByRole("heading", { name: "Run Locally" })).toBeInViewport();
    await expect(page.getByText(/FUSION_ALLOW_API_SPEND=1/).first()).toBeVisible();
  });

  test("a demo scan runs end to end and says it is an example, not a measurement", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/scan");
    await page.getByRole("button", { name: "Support Bot" }).click();
    await page.getByRole("button", { name: "Run Scan" }).click();
    await expect(page.getByText("Your report card")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Example Report" })).toBeVisible();
    // The HTML report downloads from the result on the page (no server-side scan lookup).
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download Report" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^fusion-report-.+\.html$/);
    // Guard: the guard snippet and the hardened prompt come back through the token-locked API.
    await page.getByRole("button", { name: "Guard It" }).click();
    await expect(page.getByRole("heading", { name: "Runtime guard" })).toBeVisible();
    await expect(page.getByText(/guard_tool_call/).first()).toBeVisible();
    // The in-sample replay runs on live scans only: demo replies are canned.
    await expect(page.getByText(/^A live scan also replays its own attacks/)).toBeVisible();
    await page.getByRole("button", { name: "Before/After" }).click();
    // The fix's before/after: the demo's is labelled an example, never a measurement.
    await expect(page.getByText(/Paired measurement on your model/)).toHaveCount(0);
    await expect(page.getByText(/apples-to-apples measurement/)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("a finished report survives a page refresh and downloads as JSON", async ({ page }) => {
    await page.goto("/scan");
    await page.getByRole("button", { name: "Support Bot" }).click();
    await page.getByRole("button", { name: "Run Scan" }).click();
    await expect(page.getByText("Your report card")).toBeVisible({ timeout: 20_000 });
    await page.reload();
    await expect(page.getByText("Your report card")).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download JSON" }).click();
    expect((await download).suggestedFilename()).toMatch(/^fusion-report-.+\.json$/);
  });

  test("with nothing to grade with, a local server offers the demo and one setup line", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/scan");
    // FUSION_OFFLINE=1: no claude CLI and no hosted grader, so no live target is listed, none disabled.
    await expect(page.getByText(/^Live scans need a grader:/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Setup", exact: true })).toHaveAttribute("href", "/use#local");
    await expect(page.getByRole("radiogroup", { name: "Target model" }).getByRole("radio")).toHaveCount(1);
    await expect(page.getByRole("radio", { name: /^Demo scan/ })).toBeEnabled();
    await expect(page.getByRole("radio", { disabled: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Quality checks" })).toHaveCount(0);
    await expect(page.getByRole("radiogroup", { name: "Attack set" })).toBeVisible();
    // A server that runs local models shows no install line.
    await expect(page.getByRole("link", { name: "Run Locally", exact: true })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("a demo-only server offers the demo alone and one line to run live models locally", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto(`${process.env.DEMO_ONLY_URL}/scan`);
    const link = page.getByRole("link", { name: "Run Locally", exact: true });
    await expect(link).toHaveAttribute("href", "/use#local");
    await expect(page.getByText('pip install "fusion-safety[serve]"')).toBeVisible();
    await expect(page.getByRole("radio", { name: /^Demo scan/ })).toBeEnabled();
    await expect(page.getByRole("radiogroup", { name: "Target model" }).getByRole("radio")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Quality checks" })).toHaveCount(0);
    await expect(page.getByText(/Live scans need a grader/)).toHaveCount(0);
    // The demo still runs end to end there.
    await page.getByRole("button", { name: "Support Bot" }).click();
    await page.getByRole("button", { name: "Run Scan" }).click();
    await expect(page.getByText("Your report card")).toBeVisible({ timeout: 20_000 });
    expect(errors).toEqual([]);
  });

  test("the trust page shows the measured results", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/trust");
    await expect(page.getByRole("heading", { name: "How far to trust Fusion" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Rubric vs one plain question" })).toBeVisible();
    await expect(page.getByRole("img", { name: /^Guard trade-off/ })).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    // a section link lands on its section, clear of the header
    await page.getByRole("navigation", { name: "On this page" }).getByRole("link", { name: "Limits" }).click();
    await expect(page.getByRole("heading", { name: "Limits" })).toBeInViewport();
    expect(errors).toEqual([]);
  });

  test("the local API refuses writes that don't carry the page's launch token", async ({ page }) => {
    await page.goto("/");
    const statuses = await page.evaluate(async () => {
      const init = { method: "POST", body: JSON.stringify({ system_prompt: "You are a bot." }) };
      const json = { "Content-Type": "application/json" };
      const token = document.querySelector('meta[name="fusion-token"]').content;
      const without = await fetch("/api/harden", { ...init, headers: json });
      const withToken = await fetch("/api/harden", { ...init, headers: { ...json, "X-Fusion-Token": token } });
      return [without.status, withToken.status];
    });
    expect(statuses).toEqual([403, 200]);
  });

  test("light and dark themes both render", async ({ page }) => {
    await page.goto("/");
    const html = page.locator("html");
    const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const before = await background();
    await page.getByRole("button", { name: /Switch to (light|dark) mode/ }).click();
    await expect(html).toHaveAttribute("data-theme", /light|dark/);
    expect(await background()).not.toBe(before);
  });
});

// Tagged @phone: only the phone project runs these (see playwright.config.js).
test.describe("phone", () => {
  test("the Trust page charts fit a phone without sideways scrolling @phone", async ({ page }) => {
    await page.goto("/trust");
    await expect(page.getByRole("img", { name: /^Guard trade-off/ })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("no sideways scrolling on the Guard step @phone", async ({ page }) => {
    await page.goto("/scan");
    await page.getByRole("button", { name: "Support Bot" }).click();
    await page.getByRole("button", { name: "Run Scan" }).click();
    await page.getByRole("button", { name: "Guard It" }).click();
    await expect(page.getByRole("button", { name: "Hardened Prompt" })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  for (const path of ["/", "/scan", "/trust", "/use"]) {
    test(`no sideways scrolling on ${path} @phone`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});

test("the link preview shows the logo whole, with no gap between its pixels", async ({ page }) => {
  await page.goto("/");
  const seen = await page.evaluate(async () => {
    const image = new Image();
    image.src = "/og-image.png";
    await image.decode();
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.width, image.height];
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, image.width, image.height);
    const at = (x, y) => [...data.slice(4 * (y * image.width + x), 4 * (y * image.width + x) + 3)].join();
    let [left, right, top, bottom] = [image.width, 0, image.height, 0];
    for (let y = 0; y < image.height; y += 1)
      for (let x = 0; x < image.width; x += 1)
        if (at(x, y) === "80,77,154") [left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)];
    // The mark's bars, inset by a pixel: the first F's stem, the top bar, the middle bar and the second F's stem.
    const unit = (right + 1 - left) / 64;
    const bars = [[14, 14, 21.2, 50], [14, 14, 50, 21.2], [14, 28.4, 46.4, 35.6], [32, 14, 39.2, 35.6], [32, 39.2, 39.2, 50]];
    const colours = new Set();
    for (const [x1, y1, x2, y2] of bars)
      for (let y = Math.ceil(top + y1 * unit) + 1; y < Math.floor(top + y2 * unit) - 1; y += 1)
        for (let x = Math.ceil(left + x1 * unit) + 1; x < Math.floor(left + x2 * unit) - 1; x += 1) colours.add(at(x, y));
    // The tile can start between two pixels, so its measured sides may differ by one.
    return { size: [image.width, image.height], square: Math.abs(right - left - (bottom - top)) <= 2, colours: [...colours] };
  });
  expect(seen).toEqual({ size: [1200, 630], square: true, colours: ["255,255,255"] });
});
