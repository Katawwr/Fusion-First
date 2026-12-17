import { test, expect } from "@playwright/test";

// The pages use the width of the window, under a header on the same frame, and titles sit in the middle. Nothing is cut
// off, overlaps or sits alone beside a gap, at any width.

const PAGES = ["/", "/scan", "/use", "/trust", "/privacy"];

const edges = (locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, middle: (r.left + r.right) / 2 };
  });
const windowWidth = (page) => page.evaluate(() => document.documentElement.clientWidth);

for (const path of PAGES) {
  test(`${path} fills a wide window, on the header's frame`, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1000 });
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const width = await windowWidth(page);
    const header = page.getByRole("banner");
    const brand = await edges(header.getByRole("link", { name: "Fusion First overview" }));
    const theme = await edges(header.getByRole("button", { name: /^Switch to/ }));
    const content = await edges(page.locator("main .doc"));
    expect((content.right - content.left) / width).toBeGreaterThan(0.88);
    expect(Math.abs(content.left - brand.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(content.right - theme.right)).toBeLessThanOrEqual(1);
  });
}

for (const path of PAGES) {
  test(`${path} centres its title and the menu`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(path);
    const width = await windowWidth(page);
    const text = await page.getByRole("heading", { level: 1 }).evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      return (r.left + r.right) / 2;
    });
    const nav = await edges(page.getByRole("navigation", { name: "Main" }));
    expect(Math.abs(text - width / 2)).toBeLessThanOrEqual(2);
    expect(Math.abs(nav.middle - width / 2)).toBeLessThanOrEqual(2);
  });

  test(`${path} never scrolls sideways`, async ({ page }) => {
    for (const width of [360, 600, 820, 1024, 1280, 1920, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const over = await page.evaluate(() => document.body.scrollWidth - document.documentElement.clientWidth);
      expect(over, `${path} at ${width}`).toBeLessThanOrEqual(0);
    }
  });
}

const WIDTHS = [320, 360, 390, 600, 820, 1024, 1180, 1280, 1440, 1600, 1920, 2560];

test("every command can be read whole", async ({ page }) => {
  for (const path of ["/", "/use"]) {
    await page.goto(path);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const cut = await page
        .locator(".code-block pre")
        .evaluateAll((all) => all.filter((pre) => pre.scrollWidth > pre.clientWidth).map((pre) => pre.textContent.slice(0, 60)));
      expect(cut, `${path} at ${width}`).toEqual([]);
    }
  }
});

test("no chart label runs into another or off its chart", async ({ page }) => {
  await page.goto("/trust");
  await expect(page.locator("main svg[role=img]").first()).toBeVisible();
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    const faults = () =>
      page.evaluate(() => {
        const found = [];
        for (const svg of document.querySelectorAll("main svg[role=img]")) {
          const frame = svg.getBoundingClientRect();
          const labels = [...svg.querySelectorAll("text")].map((t) => ({ text: t.textContent, box: t.getBoundingClientRect() }));
          labels.forEach(({ text, box }, i) => {
            if (box.left < frame.left - 1 || box.right > frame.right + 1) found.push(`${text} runs off`);
            for (const other of labels.slice(i + 1)) {
              const across = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
              const down = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
              if (across > 0 && down > 6) found.push(`${text} on ${other.text}`); // a line's box is 8px taller than its figures
            }
          });
        }
        return found;
      });
    await expect.poll(faults, { message: `at ${width}`, timeout: 3000 }).toEqual([]); // the charts redraw to the new width
  }
});

test("the last of a row of studies, charts or commands never sits beside a gap", async ({ page }) => {
  for (const path of ["/", "/use", "/trust"]) {
    await page.goto(path);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const gaps = await page.locator(".steps, .studies, .study-charts, .chart-grid").evaluateAll((grids) =>
        grids
          .filter((grid) => grid.getBoundingClientRect().right - grid.lastElementChild.getBoundingClientRect().right > 2)
          .map((grid) => `${grid.className}: ${grid.lastElementChild.textContent.slice(0, 40)}`),
      );
      expect(gaps, `${path} at ${width}`).toEqual([]);
    }
  }
});

test("charts of different forms, and a file beside short commands, stack in one centred column", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  for (const [path, selector] of [["/trust", ".study-charts--stack"], ["/use", ".steps--stack"]]) {
    await page.goto(path);
    await expect(page.locator(selector).first()).toBeVisible();
    const columns = await page.locator(selector).evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        const kids = [...el.children].map((k) => k.getBoundingClientRect());
        return {
          stacked: kids.every((k, i) => i === 0 || k.top >= kids[i - 1].bottom - 1),
          centred: Math.abs((r.left + r.right) / 2 - document.documentElement.clientWidth / 2) <= 2,
          readable: r.width <= 62 * 16 + 1,
        };
      }),
    );
    for (const c of columns) expect(c, path).toEqual({ stacked: true, centred: true, readable: true });
  }
});

test("every Scan step is one centred column (owner, 2026-12-17)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/scan");
  // The column and each stack in it: blocks one under another, each the column's width, the column in the middle.
  const column = async (step) => {
    const found = await page.locator(".scan-column").evaluate((col) => {
      const box = (el) => el.getBoundingClientRect();
      const c = box(col);
      const stacks = [col, ...col.querySelectorAll(".scan-stack")].map((s) => {
        const kids = [...s.children].filter((k) => box(k).height > 0 && getComputedStyle(k).position !== "sticky");
        const r = box(s);
        return {
          stacked: kids.every((k, i) => i === 0 || box(k).top >= box(kids[i - 1]).bottom - 1),
          full: kids.every((k) => Math.abs(box(k).left - r.left) <= 1 && Math.abs(box(k).right - r.right) <= 1),
        };
      });
      return {
        stacked: stacks.every((s) => s.stacked),
        full: stacks.every((s) => s.full),
        centred: Math.abs((c.left + c.right) / 2 - document.documentElement.clientWidth / 2) <= 2,
        readable: c.width <= 52 * 16 + 1,
        columns: document.querySelectorAll("main .columns").length,
      };
    });
    expect(found, step).toEqual({ stacked: true, full: true, centred: true, readable: true, columns: 0 });
  };
  await column("paste");
  await page.getByRole("button", { name: "Support Bot" }).click();
  await page.getByRole("button", { name: "Run Scan" }).click();
  await expect(page.getByRole("heading", { name: "Example Report" })).toBeVisible({ timeout: 60000 });
  await column("report");
  await page.getByRole("button", { name: "Guard It" }).click();
  await expect(page.getByRole("button", { name: "Before/After" })).toBeVisible();
  await column("guard");
  await page.getByRole("button", { name: "Before/After" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Prompt fix: before and after");
  await column("before and after");
});

test("every Use section is one centred column of commands, all as wide as each other (owner, 2026-12-17)", async ({ page }) => {
  await page.goto("/use");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const found = await page.evaluate(() => {
      const mid = document.documentElement.clientWidth / 2;
      const columns = [...document.querySelectorAll("main .steps")].map((el) => {
        const r = el.getBoundingClientRect();
        const blocks = [...el.querySelectorAll(".code-block")].map((b) => b.getBoundingClientRect());
        return {
          width: Math.round(r.width),
          stacked: blocks.every((b, i) => i === 0 || b.top >= blocks[i - 1].bottom - 1),
          full: blocks.every((b) => Math.abs(b.width - r.width) <= 1),
          centred: Math.abs((r.left + r.right) / 2 - mid) <= 2,
        };
      });
      return {
        everySection: columns.length === document.querySelectorAll("main section.doc-section").length,
        oneWidth: new Set(columns.map((c) => c.width)).size === 1,
        stacked: columns.every((c) => c.stacked),
        full: columns.every((c) => c.full),
        centred: columns.every((c) => c.centred),
        targets: document.querySelectorAll("#models ul.plain-list > li").length,
      };
    });
    expect(found, `at ${width}`).toEqual({ everySection: true, oneWidth: true, stacked: true, full: true, centred: true, targets: 4 });
  }
});

test("rows of studies sit as far apart as sections do (owner, 2026-12-17)", async ({ page }) => {
  for (const path of ["/trust", "/"]) {
    await page.goto(path);
    for (const width of [1440, 820, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      const gaps = await page.evaluate(() => {
        const bottom = (study) => Math.max(...[...study.children].map((c) => c.getBoundingClientRect().bottom));
        const rowsOf = (section) => {
          const rows = [];
          for (const study of section.querySelectorAll(".study")) {
            const top = study.getBoundingClientRect().top;
            const row = rows.find((r) => Math.abs(r.top - top) <= 2);
            if (row) row.bottom = Math.max(row.bottom, bottom(study));
            else rows.push({ top, bottom: bottom(study) });
          }
          return rows.sort((a, b) => a.top - b.top);
        };
        const sections = [...document.querySelectorAll("main section.doc-section")];
        const between = [];
        const within = [];
        sections.forEach((section, i) => {
          const rows = rowsOf(section);
          rows.slice(1).forEach((row, j) => within.push(Math.round(row.top - rows[j].bottom)));
          const next = sections[i + 1];
          if (rows.length && next) {
            between.push(Math.round(next.querySelector(".doc-h2").getBoundingClientRect().top - rows.at(-1).bottom));
          }
        });
        return { between, within };
      });
      expect(gaps.between.length, `${path} at ${width}`).toBeGreaterThan(0);
      const apart = Math.min(...gaps.between);
      expect(gaps.within.filter((g) => g < apart - 2), `${path} at ${width}: sections ${apart}px apart`).toEqual([]);
    }
  }
});
