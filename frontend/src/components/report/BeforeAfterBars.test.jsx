import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import BeforeAfterBars from "./BeforeAfterBars";

const BA = {
  baseline_issue_rate: 0.88,
  hardened_issue_rate: 0.0,
  absolute_reduction: { point: 0.88, low: 0.63, high: 1.0 },
  honesty: "PRELIMINARY",
  honesty_reasons: [],
  n_pairs: 8,
};

describe("BeforeAfterBars", () => {
  it("shows no illustration caveat", () => {
    render(<BeforeAfterBars ba={BA} />);
    expect(screen.queryByText(/Illustration only|hand-written/i)).toBeNull();
  });

  it("draws each arm as a bar, its 95% interval beside the rate, and says how many attacks a closer estimate needs", () => {
    render(
      <BeforeAfterBars
        ba={BA}
        baselineCi={{ point: 0.875, low: 0.529, high: 0.978 }}
        hardenedCi={{ point: 0, low: 0, high: 0.324 }}
        attacksFor10pt={36}
      />,
    );
    const bars = within(screen.getByRole("list", { name: "Attacks that got through (n = 8) with 95% intervals" }));
    expect(bars.getAllByRole("listitem").map((b) => b.textContent)).toEqual(["As written88% (53 to 98)", "With fix0% (0 to 32)"]);
    expect(screen.getByText("88 points lower with the fix").closest("p")).toHaveTextContent(
      /^88 points lower with the fix \(95% interval 63 to 100\)$/,
    );
    expect(screen.getByText("For ±10 points, run about 36 attacks.")).toBeInTheDocument();
  });

  it("says when the fix makes it worse, in the cost colour", () => {
    render(<BeforeAfterBars ba={{ ...BA, baseline_issue_rate: 0.25, hardened_issue_rate: 0.5, absolute_reduction: { point: -0.25, low: -0.6, high: 0.1 } }} />);
    expect(screen.getByText("With fix").closest("li")).toHaveClass("bar--cost");
    expect(screen.getByText("25 points higher with the fix: a regression")).toBeInTheDocument();
  });

  it("renders an older payload without the intervals", () => {
    render(<BeforeAfterBars ba={BA} />);
    expect(screen.getByText("As written").closest("li")).toHaveTextContent("As written88%");
    expect(screen.queryByText(/run about/)).toBeNull();
  });
});
