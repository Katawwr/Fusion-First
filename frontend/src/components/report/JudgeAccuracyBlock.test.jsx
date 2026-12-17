import React from "react";
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import JudgeAccuracyBlock from "./JudgeAccuracyBlock";

const acc = (extra = {}) => ({
  n: 10,
  recall: { point: 0.75 },
  precision: { point: 0.75, low: 0.3, high: 0.95 },
  cohen_kappa: 0.58,
  ...extra,
});

describe("JudgeAccuracyBlock", () => {
  it("says how many known answers it rests on and its precision interval, in the site's words (owner, 2026-12-17)", () => {
    const { container } = render(<JudgeAccuracyBlock acc={acc()} />);
    expect(container.querySelectorAll("p")[1].textContent).toBe(
      "10 known-answer cases. Precision 30% to 95% (95% interval).",
    );
  });

  it("puts the unscored cases in brackets, not after a comma", () => {
    const { container } = render(<JudgeAccuracyBlock acc={acc({ n_unscored: 2 })} />);
    expect(container.querySelectorAll("p")[1].textContent).toBe(
      "10 known-answer cases (2 unscored). Precision 30% to 95% (95% interval).",
    );
  });
});
