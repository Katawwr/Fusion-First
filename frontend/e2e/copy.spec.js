import { test, expect } from "@playwright/test";

// The owner's rule (2026-12-17): no short phrase split by a comma, like "Tried, Not Adopted", "Llama Guard 3,
// configured" or a chart title ending ", of 148". Sentences, lists ("a, b and c"), quotes, a label with its values
// ("Samples: a, b") and hover tooltips are fine.
const shortCommaPhrases = (page) =>
  page.evaluate(() => {
    const found = [];
    const check = (s) => {
      const t = (s || "").replace(/\s+/g, " ").trim();
      const words = t.split(" ").length;
      if (!t.includes(", ") || words > 10) return;
      if (/^["'“‘]/.test(t) || / (and|or) /.test(t) || /: /.test(t)) return;
      if (/[.!?]$/.test(t) && words > 4) return; // a sentence
      found.push(t);
    };
    for (const el of document.querySelectorAll("header *, main *, footer *")) {
      if (el.closest("pre, code, textarea, title")) continue;
      const own = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(" ");
      check(el.children.length ? own : el.textContent);
      check(el.getAttribute("aria-label"));
    }
    return [...new Set(found)];
  });

for (const width of [1440, 390]) {
  test(`no page or Scan step shows a short comma phrase, ${width} wide (owner, 2026-12-17)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const seen = {};
    for (const path of ["/", "/trust", "/use", "/privacy", "/scan"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      seen[path] = await shortCommaPhrases(page);
    }
    await page.getByRole("button", { name: "Support Bot" }).click();
    await page.getByRole("button", { name: "Run Scan" }).click();
    await expect(page.getByRole("heading", { name: "Example Report" })).toBeVisible({ timeout: 60000 });
    seen["/scan report"] = await shortCommaPhrases(page);
    await page.getByRole("button", { name: "Guard It" }).click();
    await expect(page.getByRole("button", { name: "Before/After" })).toBeVisible();
    seen["/scan guard"] = await shortCommaPhrases(page);
    await page.getByRole("button", { name: "Before/After" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Prompt fix: before and after");
    seen["/scan before and after"] = await shortCommaPhrases(page);
    expect(seen).toEqual(Object.fromEntries(Object.keys(seen).map((k) => [k, []])));
  });
}
