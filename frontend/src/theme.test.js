import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The colour tokens of src/index.css: the dark default, the explicit light choice and the light OS preference.
const css = readFileSync("src/index.css", "utf-8");
function block(selector) {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map(([, name, hex]) => [name, hex]));
}
const themes = {
  dark: block(":root"),
  light: block(':root[data-theme="light"]'),
  "light (OS preference)": block(':root:not([data-theme="dark"])'),
};

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const channel = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (c) => 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const mix = (a, b, share) => a.map((v, i) => v * share + b[i] * (1 - share));

describe("the colour tokens", () => {
  it("are the same for an explicit light choice and a light OS preference", () => {
    expect(Object.keys(themes.light).length).toBeGreaterThan(10);
    expect(themes["light (OS preference)"]).toEqual(themes.light);
  });

  for (const [name, t] of Object.entries(themes)) {
    it(`give every text colour 4.5:1 on every background, ${name}`, () => {
      const low = [];
      for (const text of ["text", "muted", "subtle", "accent-ink", "pink-ink", "ok", "warn", "danger"]) {
        for (const back of ["bg", "bg-elev", "surface", "surface-2"]) {
          const r = ratio(rgb(t[text]), rgb(t[back]));
          if (r < 4.5) low.push(`${text} on ${back}: ${r.toFixed(2)}`);
        }
        // A status word sits on a 12% wash of its own colour (HonestyPill, GradeBadge).
        if (["ok", "warn", "danger", "subtle"].includes(text)) {
          const r = ratio(rgb(t[text]), mix(rgb(t[text]), rgb(t.surface), 0.12));
          if (r < 4.5) low.push(`${text} on its wash: ${r.toFixed(2)}`);
        }
      }
      expect(low).toEqual([]);
    });
  }
});
