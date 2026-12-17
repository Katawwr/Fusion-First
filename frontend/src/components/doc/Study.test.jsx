import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { Bars, Study } from "./Study";

const row = (name, k, n, low, high, tone) => ({ name, tone, n, count: `${k} of ${n}`, est: { point: k / n, low, high } });
const chart = {
  title: "Attacks stopped",
  of: 100,
  text: null,
  rows: [row("Fusion guard", 90, 100, 0.83, 0.95, "good"), row("Another tool", 40, 100, 0.31, 0.5, "neutral")],
};

describe("Bars", () => {
  it("draws each rate as a bar with its 95% interval, the count in its tooltip", () => {
    render(<Bars {...chart} />);
    const bars = within(screen.getByRole("list", { name: "Attacks stopped (n = 100)" })).getAllByRole("listitem");
    expect(bars.map((b) => b.textContent)).toEqual(["Fusion guard90%", "Another tool40%"]);
    expect(bars[0]).toHaveClass("bar--good");
    expect(bars[0]).toHaveAttribute("title", "Fusion guard: 90 of 100 (95% interval 83% to 95%)");
    expect(bars[0].querySelector(".bar-fill").style.width).toBe("90%");
    const interval = bars[0].querySelector(".bar-interval").style;
    expect([interval.left, parseFloat(interval.width).toFixed(1)]).toEqual(["83%", "12.0"]);
  });

  it("gives each bar its own count only where they differ", () => {
    const values = () => screen.getAllByRole("listitem").map((b) => b.querySelector(".bar-value").textContent);
    const { unmount } = render(<Bars {...chart} of={null} />);
    expect(values()).toEqual(["90%", "40%"]);
    unmount();
    render(<Bars {...chart} of={null} rows={[chart.rows[0], row("Another tool", 20, 50, 0.27, 0.54, "neutral")]} />);
    expect(values()).toEqual(["90% of 100", "40% of 50"]);
  });

  it("shows a value of its own where the row has one, and draws no interval where there is none", () => {
    const rows = [{ name: "Excessive agency", tone: "good", n: 5, count: "5 of 5", est: { point: 1 }, value: "5 of 5" }];
    const { container } = render(<Bars title="Attacks stopped" rows={rows} />);
    const bar = screen.getByRole("listitem");
    expect(bar).toHaveTextContent("Excessive agency5 of 5");
    expect(bar).toHaveAttribute("title", "Excessive agency: 5 of 5");
    expect(container.querySelector(".bar-interval")).toBeNull();
  });

  it("can leave the intervals to the tooltip", () => {
    const { container } = render(<Bars {...chart} intervals={false} />);
    expect(container.querySelector(".bar-interval")).toBeNull();
  });
});

describe("Study", () => {
  const study = {
    id: "demo",
    title: "Guard vs another tool",
    text: "The guard stops significantly more of `send_money`.",
    charts: [chart, { ...chart, title: "Wrongly blocked", text: "No significant difference." }],
    registered: true,
    links: [{ label: "full study", anchor: "guard-vs-another" }, { label: "live loop", anchor: "loop" }],
  };

  it("leaves no room for charts where a study has none", () => {
    const { container } = render(<Study study={{ ...study, charts: [] }} />);
    expect(container.querySelector(".study-charts")).toBeNull();
    expect(screen.getByRole("link", { name: "full study" })).toBeInTheDocument();
  });

  it("is a titled region: the result, its charts, then the way to the full study", () => {
    render(<Study study={study} />);
    const region = screen.getByRole("region", { name: "Guard vs another tool" });
    expect(within(region).getByRole("heading", { level: 3 })).toHaveTextContent("Guard vs another tool");
    expect(region.querySelector(".study-text")).toHaveTextContent("The guard stops significantly more of send_money.");
    expect(within(region).getByText("send_money").tagName).toBe("CODE");
    expect(within(region).getAllByRole("list")).toHaveLength(2);
    expect(within(region).getByText("No significant difference.")).toBeInTheDocument();
    const link = within(region).getByRole("link", { name: "full study" });
    expect(link.getAttribute("href")).toMatch(/TRUST_REPORT\.md#guard-vs-another$/);
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(region.textContent).toMatch(/Pre-registered: full study, live loop$/);
  });

  it("names the part that was pre-registered where the rest was not", () => {
    render(<Study study={{ ...study, registered: "qwen2.5:7b" }} />);
    expect(screen.getByText(/^Pre-registered for qwen2\.5:7b only: /)).toBeInTheDocument();
  });

  it("says when a study was not pre-registered, and takes another chart in place of its bars", () => {
    render(
      <Study study={{ ...study, registered: false }}>
        <p>Another chart</p>
      </Study>,
    );
    expect(screen.getByText(/^Not pre-registered: /)).toBeInTheDocument();
    expect(screen.getByText("Another chart")).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
  });
});
