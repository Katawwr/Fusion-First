import { expect, test } from "@playwright/test";

// Every piece of visible text against what is behind it: at least 4.5:1, or 3:1 for large text (WCAG 2.2, 1.4.3).
// Disabled controls and hidden text are exempt. Returns the failures as "ratio size class :: count text".
function lowContrast(page) {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const rgba = (colour) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = colour;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
    const channel = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    const behind = (el) => {
      const layers = [];
      for (let n = el; n; n = n.parentElement) {
        const c = rgba(getComputedStyle(n).backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] >= 0.999) break;
      }
      return layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255, 1]);
    };
    const failures = new Map();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent.trim();
      const el = node.parentElement;
      if (!text || !el || el.closest("script, style, [aria-hidden='true'], .sr-only, :disabled")) continue;
      const style = getComputedStyle(el);
      if (!el.getClientRects().length || style.visibility === "hidden") continue;
      const svg = el.closest("svg");
      const back = behind(svg ? svg.parentElement : el);
      const colour = rgba(svg ? style.fill : style.color);
      for (let n = el; n; n = n.parentElement) colour[3] *= Number(getComputedStyle(n).opacity);
      const fore = over(colour, back);
      const [light, dark] = [luminance(fore), luminance(back)].sort((a, b) => b - a);
      const ratio = (light + 0.05) / (dark + 0.05);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      if (ratio >= (large ? 3 : 4.5)) continue;
      const key = `${ratio.toFixed(2)} ${size}px ${el.getAttribute("class") || el.tagName.toLowerCase()}`;
      failures.set(key, [...(failures.get(key) || []), text.slice(0, 30)]);
    }
    return [...failures].map(([key, texts]) => `${key} :: ${texts.length}x ${texts.slice(0, 2).join(" | ")}`);
  });
}

for (const colorScheme of ["dark", "light"]) {
  test(`all text is readable in the ${colorScheme} theme, on every page and through a scan`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme });
    const found = [];
    const look = async (where) => {
      // Measure what stays on screen, not a colour halfway through a transition.
      await page.waitForFunction(() => document.getAnimations().every((a) => !(a instanceof CSSTransition) || a.playState !== "running"));
      found.push(...(await lowContrast(page)).map((f) => `${where}: ${f}`));
    };
    for (const path of ["/", "/use", "/trust", "/privacy", "/scan", "/no-such-page"]) {
      await page.goto(path, { waitUntil: "networkidle" });
      await look(path);
    }
    await page.goto("/scan", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Support Bot" }).click();
    await page.getByRole("button", { name: "Run Scan" }).click();
    await page.getByRole("heading", { name: "Example Report" }).waitFor({ timeout: 60_000 });
    await look("report");
    await page.getByRole("button", { name: "Guard It" }).click();
    await page.getByRole("button", { name: "Hardened Prompt" }).waitFor();
    await look("guard");
    expect(found).toEqual([]);
  });
}
