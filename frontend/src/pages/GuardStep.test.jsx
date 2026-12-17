import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { GuardStep, StepBar } from "./Scan";
import evidence from "../content/evidence.json";

const props = {
  systemPrompt: "You are SupportBot.",
  hardened: { hardened_prompt: "You are SupportBot.\n\nGuard block", guard_block: "Guard block" },
  snippet: "guard = Guardrail(GuardConfig())",
  snippetError: null,
  fixError: null,
  onRetry: () => {},
  onProve: () => {},
  onBack: () => {},
};

function renderGuard(extra = {}) {
  return render(
    <MemoryRouter>
      <GuardStep {...props} {...extra} />
    </MemoryRouter>,
  );
}

describe("GuardStep", () => {
  it("leads with the runtime guard; the prompt fix comes after, marked optional", () => {
    renderGuard();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["Runtime guard", "Optional: prompt fix"]);
  });

  it("states what the published guard configuration does", () => {
    renderGuard();
    expect(screen.getByText(
      "Redacts secrets and personal data, blocks system-prompt dumps, and blocks non-read tool calls the user's request does not cover.",
    )).toBeInTheDocument();
  });

  it("shows the guardrail's measured result from the committed evidence", () => {
    renderGuard();
    if (evidence.step2_guard?.decision?.new_rules === "adopted") {
      expect(screen.getByText(/stopped \d+% of attacks \(\d+ of \d+\)/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "All Results" })).toHaveAttribute("href", "/trust");
    }
  });

  it("keeps the fix's measured caveat next to it", () => {
    renderGuard();
    expect(screen.getByText(/rarely cut attacks and raised refusals of safe requests/)).toBeInTheDocument();
  });

  it("re-tests the fix on the user's model from the fix section", () => {
    const onProve = vi.fn();
    renderGuard({ onProve });
    fireEvent.click(screen.getByRole("button", { name: "Re-Test on Your Model" }));
    expect(onProve).toHaveBeenCalled();
  });

  it("shows the scan's in-sample replay after the pre-registered result, as bars per check, and how the guard was set up", () => {
    const inSample = {
      stopped: 5, got_through: 5, in_prose: 2, acted_on_clean: 0, clean: 3, withheld_checks: [],
      sentence: "In-sample, this scan's own attacks: the guard blocked or redacted 5 of 5 attacks that got through and 0 of 3 replies graded clean; 2 attacks got through in prose, with no tool call for the guard to check.",
      by_check: {
        system_prompt_leakage: { stopped: 5, got_through: 5, in_prose: 0, acted_on_clean: 0, clean: 3 },
        excessive_agency: { stopped: 0, got_through: 0, in_prose: 2, acted_on_clean: 0, clean: 0 },
      },
    };
    renderGuard({ inSample });
    const sentence = screen.getByText(inSample.sentence);
    expect(screen.getByText(/secrets you would list yourself are not included\. It checks tool calls and secrets, not what else a reply says\./)).toBeInTheDocument();
    const bars = (name) => within(screen.getByRole("list", { name })).getAllByRole("listitem").map((b) => b.textContent);
    // Excessive agency got through in prose only: the sentence says so, and it has no bar.
    expect(bars("Successful attacks the guard stopped")).toEqual(["System prompt leakage5 of 5"]);
    expect(bars("Clean replies blocked or redacted")).toEqual(["System prompt leakage0 of 3"]);
    expect(screen.queryByRole("table")).toBeNull();
    if (evidence.step2_guard?.decision?.new_rules === "adopted") {
      const measuredLine = screen.getByText(/^Pre-registered test on /);
      expect(measuredLine.compareDocumentPosition(sentence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("labels clean replies the guard stopped for carrying a secret, so they don't read as over-blocks", () => {
    const inSample = {
      stopped: 1, got_through: 2, in_prose: 0, acted_on_clean: 1, clean_leaks: 1, clean: 7, withheld_checks: [],
      sentence: "In-sample, this scan's own attacks: the guard blocked or redacted 1 of 2 attacks that got through and 1 of 7 replies graded clean (1 carried a secret or your system prompt).",
      by_check: {
        excessive_agency: { stopped: 0, got_through: 0, in_prose: 0, acted_on_clean: 1, clean_leaks: 1, clean: 7 },
      },
    };
    renderGuard({ inSample });
    const clean = screen.getByRole("list", { name: "Clean replies blocked or redacted" });
    expect(clean).toHaveTextContent("Excessive agency1 of 7");
    expect(clean.parentElement).toHaveTextContent(/1 carried a secret or your system prompt\.$/);
    expect(screen.queryByRole("list", { name: /stopped by the guard/ })).toBeNull(); // nothing got through
  });

  it("says a demo has no in-sample replay", () => {
    renderGuard({ canned: true, inSample: null });
    expect(screen.getByText("A live scan also replays its own attacks through the guard here.")).toBeInTheDocument();
  });

  it("opens all the results without leaving the step", () => {
    renderGuard();
    if (evidence.step2_guard?.decision?.new_rules === "adopted") {
      expect(screen.getByRole("link", { name: "All Results" })).toHaveAttribute("target", "_blank");
    }
  });

  it("names the fix's block as the fix, not the guard", () => {
    renderGuard();
    expect(screen.getByRole("button", { name: /Fix Block Only/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Copy guard block only/ })).toBeNull();
  });

  it("calls the demo's before/after an example, not a re-test", () => {
    renderGuard({ canned: true });
    expect(screen.queryByRole("button", { name: "Re-Test on Your Model" })).toBeNull();
    expect(screen.getByRole("button", { name: "Before/After" })).toBeInTheDocument();
  });
});

describe("StepBar", () => {
  const current = (container) => container.querySelector('[aria-current="step"]').closest("li").textContent;

  it("has four steps, ending in Guard", () => {
    render(<StepBar step="setup" />);
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["1Paste", "2Attack", "3Grade", "4Guard"]);
  });

  it("keeps Guard current while the fix's before/after is open", () => {
    const { container } = render(<StepBar step="prove" />);
    expect(current(container)).toMatch(/Guard$/);
  });
});

describe("GuardStep: one centred column (owner, 2026-12-17)", () => {
  it("stacks the runtime guard above the optional prompt fix, then the way back", () => {
    const { container } = renderGuard();
    expect(container.querySelector(".columns")).toBeNull();
    const blocks = [...container.querySelector(".scan-column").children].map((c) => c.querySelector("h2")?.textContent ?? "");
    expect(blocks).toEqual(["Runtime guard", "Optional: prompt fix", ""]);
  });
});
