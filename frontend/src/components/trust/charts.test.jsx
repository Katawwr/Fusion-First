import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import evidence from "../../content/evidence.json";
import { DiscordantPairs, FixChanges, GraderVsBaselines, GuardTradeoff } from "./charts";
import { pShort } from "./format";

const img = () => screen.getByRole("img");
const num = (el, a) => Number(el.getAttribute(a));
// The charts' own label-width estimate (13px sans).
const textBox = (t) => {
  const x = num(t, "x");
  const y = num(t, "y");
  const w = t.textContent.length * 13 * 0.56;
  return { x0: x, x1: x + w, y0: y - 10, y1: y + 2 };
};
const hit = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

describe("Trust charts", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("formats p-values for scanning", () => {
    expect(pShort(1.3e-14)).toBe("p<0.001");
    expect(pShort(0.0078125)).toBe("p=0.008");
    expect(pShort(0.02)).toBe("p=0.020");
    expect(pShort(0.5)).toBe("p=0.50");
    expect(pShort(0.5, { ns: true })).toBe("n.s.");
    expect(pShort(0.049, { ns: true })).toBe("p=0.049");
    expect(pShort(undefined)).toBe("–");
  });

  it("GuardTradeoff plots every system from step 2 with its whiskers and a summary", () => {
    const s = evidence.step2_guard;
    const { container } = render(<GuardTradeoff systems={s.systems} />);
    const label = img().getAttribute("aria-label");
    for (const sys of Object.values(s.systems)) expect(label).toContain(sys.label);
    // two whiskers per system
    expect(container.querySelectorAll("g.whisker line").length).toBe(2 * Object.keys(s.systems).length);
    expect(screen.getByText("ideal")).toBeInTheDocument();
  });

  it("GuardTradeoff places point labels clear of every whisker and of each other", () => {
    const s = evidence.step2_guard;
    const { container } = render(<GuardTradeoff systems={s.systems} />);
    const whiskers = [...container.querySelectorAll("g.whisker line")].map((l) => ({
      x0: Math.min(num(l, "x1"), num(l, "x2")) - 1,
      x1: Math.max(num(l, "x1"), num(l, "x2")) + 1,
      y0: Math.min(num(l, "y1"), num(l, "y2")) - 1,
      y1: Math.max(num(l, "y1"), num(l, "y2")) + 1,
    }));
    const names = ["Fusion, current rules", "Fusion, previous rules", "Llama Guard 3, off the shelf", "Llama Guard 3, configured", "Fusion + Llama Guard 3, configured"];
    const boxes = names.map((n) => textBox(screen.getByText(n, { selector: "text" })));
    boxes.forEach((b, i) => {
      for (const w of whiskers) expect(hit(b, w)).toBe(false);
      boxes.slice(i + 1).forEach((o) => expect(hit(b, o)).toBe(false));
      expect(b.x1).toBeLessThanOrEqual(640);
    });
    // the x domain stops just past the widest interval instead of rounding up to the next tick
    const ticks = [...container.querySelectorAll("text.num")].map((t) => t.textContent);
    expect(ticks).not.toContain("20%");
  });

  it("GuardTradeoff keeps every label inside the chart on the narrowest phones", () => {
    for (const width of [288, 328, 358]) {
      vi.stubGlobal("ResizeObserver", class {
        constructor(report) {
          this.report = report;
        }
        observe() {
          this.report([{ contentRect: { width } }]);
        }
        disconnect() {}
      });
      const { container, unmount } = render(<GuardTradeoff systems={evidence.step2_guard.systems} />);
      expect(num(container.querySelector("svg"), "width")).toBe(width);
      const labels = [...container.querySelectorAll("text:not(.num)")].filter((t) => /Guard 3|Fusion/.test(t.textContent)).map(textBox);
      expect(labels).toHaveLength(5);
      labels.forEach((b, i) => {
        expect(b.x0).toBeGreaterThanOrEqual(0);
        expect(b.x1).toBeLessThanOrEqual(width);
        labels.slice(i + 1).forEach((o) => expect(hit(b, o)).toBe(false));
      });
      unmount();
    }
  });

  it("DiscordantPairs draws both sides of each paired comparison, p as p<0.001 or n.s.", () => {
    const c = evidence.step2_guard.comparisons;
    render(
      <DiscordantPairs
        leftLabel="other only"
        rightLabel="Fusion only"
        groups={[
          { title: "Attacks stopped", rows: [{ label: "Previous rules", left: c.previous_rules.attacks.other_only, right: c.previous_rules.attacks.fusion_only, p: c.previous_rules.attacks.mcnemar_p }] },
          { title: "Clean", rows: [{ label: "Previous rules", left: c.previous_rules.clean.other_only, right: c.previous_rules.clean.fusion_only, p: c.previous_rules.clean.mcnemar_p, tone: "cost" }] },
        ]}
      />,
    );
    const label = img().getAttribute("aria-label");
    expect(label).toMatch(/^Transcripts where only one guard acted\./);
    expect(label).toContain(`Fusion only ${c.previous_rules.attacks.fusion_only}`);
    expect(label).toContain(`other only ${c.previous_rules.attacks.other_only}`);
    expect(screen.getByText("p<0.001")).toBeInTheDocument();
    expect(screen.getByText("n.s.")).toBeInTheDocument();
    expect(screen.queryByText(/p=\d\.\d{4}/)).toBeNull();
  });

  it("DiscordantPairs fills its width, on one scale for both sides", () => {
    const { container } = render(
      <DiscordantPairs leftLabel="other" rightLabel="ours" groups={[{ title: "t", rows: [{ label: "a", left: 20, right: 80, p: 0.001 }] }]} />,
    );
    // a bar's path opens at its base (M) and turns at its end (Q)
    const [grey, purple] = [...container.querySelectorAll("path")].map((p) => {
      const at = (cmd) => Number(p.getAttribute("d").match(new RegExp(`${cmd}([\\d.]+),`))[1]);
      return Math.abs(at("M") - at("Q"));
    });
    expect(purple / grey).toBeCloseTo(4, 0);
    const count = screen.getByText("80", { selector: "text" });
    const p = screen.getByText("McNemar", { selector: "text" });
    expect(num(p, "x") - num(count, "x")).toBeLessThan(50); // the longest bar reaches the p-values
    expect(num(p, "x")).toBeGreaterThan(540); // which sit at the right edge of the 640 px chart
  });

  it("FixChanges draws one panel per experiment, attacks before costs", () => {
    render(<FixChanges cells={evidence.fix_efficacy} />);
    const experiments = [...new Set(evidence.fix_efficacy.map((c) => c.experiment))];
    const panels = screen.getAllByRole("img");
    expect(panels.length).toBe(experiments.length);
    const kinds = panels.map((p) => /refused|missed/i.test(p.getAttribute("aria-label")));
    expect(kinds).toEqual([...kinds].sort()); // costs (true) come after attacks (false)
    for (const c of evidence.fix_efficacy) expect(screen.getAllByText(c.model).length).toBeGreaterThan(0);
  });

  it("GraderVsBaselines is a dot plot: a key, a row per grader and check, no span between marks", () => {
    const rows = evidence.judge_accuracy;
    const { container } = render(<GraderVsBaselines rows={rows} />);
    expect(screen.getByText("Regex baseline")).toBeInTheDocument();
    expect(img().getAttribute("aria-label")).toContain(rows[0].f1.toFixed(2));
    expect(container.querySelectorAll("svg[role=img] title").length).toBe(rows.length);
    // one heading per check, in a left-column layout
    expect(screen.getAllByText("Prompt injection", { selector: "text" }).length).toBe(1);
    // horizontal lines are full-width guides in the grid colour, never a range between two marks
    const horizontal = [...container.querySelectorAll("svg[role=img] line")].filter((l) => l.getAttribute("y1") === l.getAttribute("y2"));
    expect(horizontal.length).toBe(rows.length);
    for (const l of horizontal) expect(l.getAttribute("stroke")).toBe("var(--border)");
  });

  it("titles each chart in a line above it, like the bars", () => {
    const s = evidence.step2_guard;
    const { container } = render(
      <>
        <GuardTradeoff systems={s.systems} />
        <DiscordantPairs leftLabel="other" rightLabel="ours" groups={[{ title: "t", rows: [{ label: "a", left: 1, right: 2, p: 0.5 }] }]} />
        <FixChanges cells={evidence.fix_efficacy} />
        <GraderVsBaselines rows={evidence.judge_accuracy} floor={0.6} />
      </>,
    );
    const figures = [...container.querySelectorAll("figure")];
    expect(figures).toHaveLength(4);
    for (const f of figures) {
      expect(f.firstElementChild.tagName).toBe("FIGCAPTION");
      expect(f.firstElementChild.textContent.length).toBeLessThan(90);
    }
  });

  it("renders nothing when the evidence is missing", () => {
    for (const el of [
      <GuardTradeoff key="a" systems={undefined} />,
      <GuardTradeoff key="b" systems={{ fusion: { label: "x" } }} />,
      <DiscordantPairs key="e" groups={[{ title: "t", rows: [] }]} />,
      <FixChanges key="f" cells={undefined} />,
      <GraderVsBaselines key="g" rows={[]} />,
    ]) {
      const { container, unmount } = render(el);
      expect(container.innerHTML).toBe("");
      unmount();
    }
  });
});
