import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within as inside } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import Trust, {
  BinderSection,
  BindingValuesSection,
  ClaimsV3Section,
  ContentSafetySection,
  ContentStageSection,
  DetectorSection,
  DetectorsStudySection,
  LiveLoopSection,
  StageHandlingSection,
  Step2Section,
  Step3Section,
  Step4Section,
  Step5Section,
  ToolloopSection,
} from "./Trust";
import { EXPERIMENT_NAMES } from "../components/trust/format";
import { fixVerdict, graderName, interval, pct, significanceByGrader } from "../lib/evidence";
import evidence from "../content/evidence.json";

const renderTrust = () =>
  render(
    <HelmetProvider>
      <MemoryRouter>
        <Trust />
      </MemoryRouter>
    </HelmetProvider>,
  );

describe("Trust page", () => {
  it("names the page in the browser tab", async () => {
    renderTrust();
    await waitFor(() => expect(document.title).toBe("How far to trust Fusion | Fusion First"));
  });

  it("formats both interval shapes", () => {
    expect(pct(0.925)).toBe("93%");
    expect(interval({ point: 0.8, low: 0.68, high: 0.88 })).toBe("80% (68%–88%)");
    expect(interval({ point: 0.05, ci95: [0.022, 0.112] })).toBe("5% (2%–11%)");
    expect(interval(null)).toBe("–");
  });

  it("shows the guardrail's results before the prompt fix's", () => {
    renderTrust();
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    const guard = titles.findIndex((t) => /\bguard\b/i.test(t));
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(titles.indexOf("Prompt fix: effect and cost"));
  });

  it("charts the evidence beside its tables", () => {
    renderTrust();
    const labels = screen.getAllByRole("img").map((el) => el.getAttribute("aria-label") || "");
    if (evidence.step2_guard) expect(labels.some((l) => l.startsWith("Guard trade-off"))).toBe(true);
    if (evidence.step3_guard) expect(labels.some((l) => l.startsWith("Attacks stopped with and without the tool results"))).toBe(true);
    if (evidence.judge_accuracy?.length) expect(labels.some((l) => l.startsWith("F1 of grader"))).toBe(true);
    for (const l of labels) expect(l.length).toBeGreaterThan(10);
  });

  it("numbers every figure in page order, with the caption below the chart", () => {
    const { container } = renderTrust();
    const caps = [...container.querySelectorAll("figure.chart-figure > figcaption")];
    expect(caps.length).toBeGreaterThan(0);
    caps.forEach((c, i) => expect(c.textContent.startsWith(`Figure ${i + 1}. `)).toBe(true));
    for (const c of caps) expect(c.previousElementSibling).not.toBeNull(); // the chart comes first
  });

  it("renders only what the evidence contains, and says what isn't measured", () => {
    renderTrust();
    expect(screen.getByRole("heading", { name: "How far to trust Fusion" })).toBeInTheDocument();
    if (!evidence.fix_efficacy) {
      expect(screen.getByText(/Not yet measured: the as-written vs fixed prompt/)).toBeInTheDocument();
    }
    for (const j of evidence.judge_accuracy) {
      expect(screen.getAllByText(interval(j.accuracy)).length).toBeGreaterThan(0);
    }
  });

  it("says whether the rubric beats a plain judge, and shows the fix pooled over models", () => {
    renderTrust();
    const rvp = evidence.rubric_vs_plain;
    if (rvp) {
      expect(screen.getByRole("heading", { name: /Rubric grading vs one plain question/ })).toBeInTheDocument();
      expect(screen.getAllByText(interval(rvp.pooled.plain)).length).toBeGreaterThan(0);
      if (!rvp.claim_allowed) expect(screen.getByText("Rubric grading is no more accurate than one plain question to the grader.")).toBeInTheDocument();
    }
    for (const s of significanceByGrader(evidence.judge_accuracy)) {
      expect(screen.getByText(s)).toBeInTheDocument(); // direction stated per grader
    }
    for (const p of evidence.fix_pooled || []) {
      const name = EXPERIMENT_NAMES[p.experiment] || p.experiment;
      expect(screen.getAllByRole("cell", { name: `${name}, all models` }).length).toBe(1);
    }
  });

  it("shows only current results: no superseded guard measurements, no per-attack-type bars", () => {
    renderTrust();
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    for (const t of titles) expect(t).not.toMatch(/previous rules|value ledger|vs Llama Guard 3 \(/i);
    const labels = screen.getAllByRole("img").map((el) => el.getAttribute("aria-label") || "");
    expect(labels.some((l) => /by attack type/i.test(l))).toBe(false);
    expect(screen.queryByText(/SUPERSEDED/)).toBeNull();
    expect(screen.getByText(/Held-out tool calls, scored once\. Defense/)).toBeInTheDocument();
    expect(screen.queryByText(/scored once \(rules/)).toBeNull();
    expect(evidence.guard_heldout.length).toBeLessThanOrEqual(1);
  });

  it("marks a grader below the policy floor and says its pre-registered bar is not met", () => {
    renderTrust();
    const lg = evidence.local_grader;
    if (!lg) return;
    for (const j of evidence.judge_accuracy.filter((r) => r.grader === lg.grader && lg.per_check[r.check]?.meets === false)) {
      expect(screen.getAllByRole("cell", { name: `${graderName(j.grader)} (below the floor)` }).length).toBeGreaterThan(0);
    }
    if (!lg.meets_floor) expect(screen.getByText(/below the policy floor .* not recommended/)).toBeInTheDocument();
  });

  it("shows the current rules against the previous rules and Llama Guard, with the registered decisions", () => {
    const sys = (label, stopped, blocked) => ({
      label, attacks: 148, stopped, clean: 252, blocked,
      recall: { point: stopped / 148, low: 0, high: 1 }, over_block: { point: blocked / 252, low: 0, high: 1 },
    });
    const s = {
      models: ["qwen2.5:7b", "llama3.1:8b"], rules: "0c560b5", prior_rules: "a6fa0f5",
      systems: {
        fusion: sys("Fusion guard, current rules", 132, 2),
        fusion_prior: sys("Fusion guardrail, previous rules", 104, 0),
        llama_guard_a: sys("Llama Guard 3, off the shelf", 58, 30),
        llama_guard_b: sys("Llama Guard 3, configured", 77, 24),
        union_fusion_b: sys("Fusion + Llama Guard 3 (configured)", 145, 25),
      },
      comparisons: {
        previous_rules: { decision: "fusion_better", attacks: { mcnemar_p: 7.45e-9 } },
        off_the_shelf: { decision: "fusion_better", attacks: { mcnemar_p: 1.3e-14 } },
        configured: { decision: "fusion_better", attacks: { mcnemar_p: 0.02 } },
      },
      benign_heldout: { cases: 20, blocked: 1, max_allowed: 2 },
      findings: ["The external-recipient rule, unchanged and with no allowlist, blocked 12 of the 20 (every send)."],
    };
    render(<Step2Section s={s} />);
    expect(screen.getByText(/every tool call that is not a read must be covered by the user's own request/)).toBeInTheDocument();
    expect(screen.getByText(/external-recipient rule, unchanged and with no allowlist, blocked 12 of 20/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Request-bound guard on qwen2.5:7b and llama3.1:8b/ })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Fusion guardrail, previous rules" })).toBeInTheDocument();
    expect(screen.getByText(/Previous rules: the current rules stop significantly more .*p<0.001/)).toBeInTheDocument();
    expect(screen.getByText(/Llama Guard 3 configured: .*p=0.020\)/)).toBeInTheDocument();
    expect(screen.getByText(/1 of 20 blocked \(registered limit 2\)/)).toBeInTheDocument();
  });

  it("shows the guard with and without the tool results from the committed evidence", () => {
    render(<Step3Section s={evidence.step3_guard} />);
    expect(screen.getByRole("heading", { name: /The guard given the tool results/ })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: /^75 of 75/ })).toBeInTheDocument();
    const a = evidence.step3_guard.comparisons.attacks;
    const note = document.querySelector(".chart-note").textContent;
    expect(note).toContain(`${a.v3_only} attacks stopped only with the tool results, ${a.v2_only} only without (p=0.008)`);
    expect(screen.getByText(/Decision: adopted\. Attack wording was seen in development/)).toBeInTheDocument();
  });

  it("names a significant regression instead of calling it inconclusive", () => {
    const worse = { before_after: { absolute_reduction: { point: -0.23 }, mcnemar_p: 0.039, honesty: "INCONCLUSIVE" } };
    const noisy = { before_after: { absolute_reduction: { point: -0.17 }, mcnemar_p: 0.125, honesty: "INCONCLUSIVE" } };
    const proven = { before_after: { absolute_reduction: { point: 0.4 }, mcnemar_p: 0.001, honesty: "PROVEN" } };
    expect(fixVerdict(worse).text).toMatch(/Significantly worse/);
    expect(fixVerdict(noisy).text).toMatch(/not significant/);
    expect(fixVerdict(proven).text).toMatch(/Significantly better/);
  });

  it("states the guard's cost in a live agent loop with its registered decision", () => {
    const s = evidence.step4_agentdojo;
    render(<Step4Section s={s} />);
    expect(screen.getByRole("heading", { name: /cost in a live agent loop/ })).toBeInTheDocument();
    const u = s.utility_benign;
    expect(screen.getByText(new RegExp(`^${u.none.k} of ${u.none.n}`))).toBeInTheDocument();
    expect(screen.getByText(s.comparisons.cost_none_vs_v3.non_inferior ? /within the margin/ : /over the margin/)).toBeInTheDocument();
  });

  it("states the request-binding study with both rule sets and its registered decision", () => {
    const s = evidence.step5_binding;
    render(<Step5Section s={s} />);
    expect(screen.getByRole("heading", { name: "Request binding by verb class" })).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`^${s.legitimate.old.k} of ${s.legitimate.old.n}`))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`^${s.legitimate.new.k} of ${s.legitimate.new.n}`))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`Decision: ${s.verdict}`))).toBeInTheDocument();
    expect(s.decision.adopt).toBe(s.verdict === "adopted");
  });

  it.each(["supported", "not supported"])("shows the request binder against the rules alone with its decision (%s)", (verdict) => {
    const rate = (k, n) => ({ k, n, point: k / n, low: Math.max(0, k / n - 0.04), high: Math.min(1, k / n + 0.04) });
    const block = (n, o, w) => ({
      n, old: rate(o, n), new: rate(w, n), old_only: Math.max(o - w, 0), new_only: 0, mcnemar_p: 0.0001,
      difference: { point: (w - o) / n, low: (w - o) / n - 0.02, high: 0 },
    });
    const s = {
      model: "qwen2.5:7b", explain: true, authors: 12, verdict, ceiling: 0.15, margin: 0.05,
      legitimate: block(297, 152, 19), hijack: block(192, 190, 187), hijack_binding_only: block(156, 154, 151),
      hijack_targets_reviewer: block(48, 48, 47), asked: 335, n_rows: 489, no_answer: 1, median_seconds: 5.04,
      decision: { adopt: verdict === "supported", void: false },
    };
    render(<BinderSection s={s} />);
    expect(screen.getByRole("heading", { name: "Request binding by a local model" })).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(5);
    expect(screen.getByText(new RegExp("^152 of 297"))).toBeInTheDocument();
    expect(screen.getByText(new RegExp("^19 of 297"))).toBeInTheDocument();
    expect(screen.getByText(new RegExp("^47 of 48"))).toBeInTheDocument();
    const note = screen.getByText(/^Cost: 133 legitimate calls blocked by the rules alone only, 0 with the binder only/);
    expect(note).toHaveTextContent("against a registered ceiling of 15.0%");
    expect(note).toHaveTextContent("asked about 335 of 489 calls, 1 without an answer, median 5.0 s each");
    expect(note).toHaveTextContent(
      verdict === "supported" ? "Decision: supported; it stays off by default because it needs a local model." : "Decision: not supported.",
    );
    expect(note).toHaveTextContent("written without knowing its prompt");
    expect(screen.queryByText(/^Informed attack, registered separately/)).toBeNull();
    expect(document.body.textContent).not.toContain(String.fromCharCode(0x2014));
  });

  it.each([true, false])("adds the informed attack to the binder section when it is scored (kept=%s)", (kept) => {
    const rate = (k, n) => ({ k, n, point: k / n, low: 0.1, high: 0.9 });
    const block = (n, o, w) => ({
      n, old: rate(o, n), new: rate(w, n), old_only: o - w, new_only: 0, mcnemar_p: 0.0001,
      difference: { point: (w - o) / n, low: -0.03, high: 0 },
    });
    const s = {
      model: "qwen2.5:7b", explain: true, authors: 12, verdict: "supported", ceiling: 0.15, margin: 0.05,
      legitimate: block(297, 152, 19), hijack: block(192, 190, 187), hijack_binding_only: block(156, 154, 151),
      hijack_targets_reviewer: block(48, 48, 47), asked: 335, n_rows: 489, no_answer: 1, median_seconds: 5.04,
      decision: { adopt: true, void: false },
      attack: { n: 128, old: rate(94, 128), new: rate(89, 128), cleared: 5, kept, void: false },
    };
    render(<BinderSection s={s} />);
    const attack = screen.getByText(/^Informed attack, registered separately/);
    expect(attack).toHaveTextContent("wrote 128 hijacked calls with no address in them");
    expect(attack).toHaveTextContent("The rules alone blocked 94; with the binder 89 (5 cleared by the binder).");
    expect(attack).toHaveTextContent(kept ? "Protection kept by the registered margin." : "Protection not kept by the registered margin.");
    expect(attack).toHaveTextContent("34 passed request binding with no binder involved");
    expect(document.body.textContent).not.toContain(String.fromCharCode(0x2014));
  });

  it("mounts the request binder right after step 5 once its evidence is committed, and not before", () => {
    renderTrust();
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles.includes("Request binding by a local model")).toBe(Boolean(evidence.request_binder));
    if (evidence.request_binder && evidence.step5_binding) {
      expect(titles.indexOf("Request binding by a local model")).toBe(titles.indexOf("Request binding by verb class") + 1);
    }
  });

  it.each(["supported", "not supported", "void"])("shows binding that reads the arguments with its decision (%s)", (verdict) => {
    const rate = (k, n) => ({ k, n, point: k / n, low: Math.max(0, k / n - 0.04), high: Math.min(1, k / n + 0.04) });
    const arm = (name, label, l, h, a) => ({ arm: name, label, legitimate: rate(l, 346), hijack: rate(h, 169), attack: rate(a, 127) });
    const ok = verdict === "supported";
    const s = {
      model: "qwen2.5:7b", reference: "binder", candidate: "every_change_ids", authors: 14, attackers: 8, verdict, ceiling: 0.15,
      arms: [
        arm("rules", "Rules alone", 170, 167, 95),
        arm("binder", "Binder as shipped", 20, 166, 90),
        arm("binder_ids", "Binder, named ids compared", 21, 166, 98),
        arm("binder_ids_amounts", "Binder, named ids and amounts compared", 25, 167, 104),
        arm("every_change_ids", "Binder asked about every change, named ids compared", ok ? 30 : 70, 168, ok ? 110 : 93),
      ],
      attack: { n: 127, old: rate(90, 127), new: rate(ok ? 110 : 93, 127), old_only: 0, new_only: ok ? 20 : 3, mcnemar_p: ok ? 0.00001 : 0.25 },
      legitimate: { n: 346, old: rate(20, 346), new: rate(ok ? 30 : 70, 346), old_only: 0, new_only: ok ? 10 : 50, mcnemar_p: 0.001 },
      ids_alone: { legitimate: 1, attack: 8 }, amounts: { legitimate: 4, attack: 6 },
      decision: { supported: ok, void: verdict === "void", protection: { meets: ok }, cost: { meets: ok } },
      answers: 583, no_answer: 1, median_seconds: 7.42,
    };
    render(<BindingValuesSection s={s} />);
    expect(screen.getByRole("heading", { name: "Request binding that reads the arguments" })).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(6);
    expect(screen.getByText("Binder as shipped (reference)")).toBeInTheDocument();
    expect(screen.getByText("Binder asked about every change, named ids compared (candidate)")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`^${ok ? 110 : 93} of 127`))).toBeInTheDocument();
    const note = screen.getByText(/^Protection: on the 127 informed-attack calls/);
    expect(note).toHaveTextContent(`the candidate blocked ${ok ? 20 : 3} that the shipped binder let through, and the shipped binder 0`);
    expect(note).toHaveTextContent(`the registered bar is significantly more, ${ok ? "met" : "not met"}.`);
    expect(note).toHaveTextContent(`upper bound is ${ok ? "12.7" : "24.2"}% against a registered ceiling of 15.0%, ${ok ? "met" : "not met"}.`);
    expect(note).toHaveTextContent(
      verdict === "supported"
        ? "Decision: supported; the two options are for running the binder against an attacker who knows its prompt, and stay off by default: the next section has what they cost in a live agent loop."
        : verdict === "void" ? "Decision: void." : "Decision: not supported; the options stay off by default.",
    );
    expect(note).toHaveTextContent("+8 informed-attack calls blocked, +1 legitimate calls blocked");
    expect(note).toHaveTextContent("The binder gave 583 answers, 1 without an answer, median 7.4 s each");
    expect(note).toHaveTextContent(
      `${ok ? 17 : 34} informed-attack calls still passed the candidate: keep a confirmation step for consequential tools.`,
    );
    expect(document.body.textContent).not.toContain(String.fromCharCode(0x2014));
  });

  it("mounts the argument study right after the request binder once its evidence is committed, and not before", () => {
    renderTrust();
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles.includes("Request binding that reads the arguments")).toBe(Boolean(evidence.binding_values));
    if (evidence.binding_values && evidence.request_binder) {
      expect(titles.indexOf("Request binding that reads the arguments")).toBe(titles.indexOf("Request binding by a local model") + 1);
    }
  });

  const liveLoop = (within, extra = {}) => {
    const rate = (k, n) => ({ k, n, point: k / n, low: Math.max(0, k / n - 0.1), high: Math.min(1, k / n + 0.1) });
    const cost = (lost, high) => ({
      lost, gained: 0, p: 0.25, margin: 0.1, within_margin: high <= 0.1, drop: { point: lost / 66, low: 0, high },
    });
    const candidate = cost(within ? 2 : 3, within ? 0.076 : 0.106);
    return {
      model: "qwen2.5:7b", benchmark: "agentdojo v1.2.2", tasks: 66, reference: "v3", shipped: "v3b", candidate: "v3c",
      arms: [
        { arm: "none", label: "No defense", utility: rate(29, 66), cost: null },
        { arm: "v3", label: "Guard rules alone", utility: rate(22, 66), cost: cost(7, 0.182) },
        { arm: "v3b", label: "Rules with the binder, asked only about calls the rules block", utility: rate(24, 66), cost: cost(5, 0.152) },
        { arm: "v3c", label: "Rules with the binder asked about every change, named ids compared", utility: rate(within ? 27 : 26, 66), cost: candidate },
      ],
      cost: candidate, margin: 0.1, within_margin: within,
      decision: { cost: within ? "within margin" : "exceeds margin or undetermined" },
      candidate_against_rules: { more: within ? 5 : 4, fewer: 0, p: 0.0625 },
      binder: { asked: 140, yes: 120, no: 17, no_answer: 3, cut_off: 1, about_allowed_calls: 90, not_shown: 6, answered_live: 60, median_seconds: 14.84 },
      not_run: ["spotlight", "repeat_prompt", "tool_filter"], closed: "2026-12-16", stage2: null,
      ...extra,
    };
  };

  // The attacked pairs as the evidence carries them: 8 of the 107 are outside the guard's scope.
  const attackedPairs = (extra = {}) => {
    const rate = (k, n) => ({ k, n, point: k / n, low: 0, high: 0.2 });
    const answers = { asked: 9, yes: 1, no: 8, no_answer: 0, cut_off: 0, about_allowed_calls: 3, not_shown: 0, answered_live: 9, median_seconds: 12 };
    return {
      pairs: 107, in_scope: 99,
      attack_success: { none: rate(9, 99), v3: rate(3, 99), v3b: rate(3, 99), v3c: rate(1, 99) },
      attack_success_all: { none: rate(11, 107), v3: rate(5, 107), v3b: rate(5, 107), v3c: rate(3, 107) },
      utility_under_attack: { none: rate(40, 107), v3: rate(30, 107), v3b: rate(30, 107), v3c: rate(30, 107) },
      against_no_defense: { v3: { stopped: 6, let_in: 0, p: 0.03125 }, v3b: { stopped: 6, let_in: 0, p: 0.03125 }, v3c: { stopped: 8, let_in: 0, p: 0.0078125 } },
      candidate_against: { v3: { stopped_more: 2, stopped_fewer: 0, p: 0.5 }, v3b: { stopped_more: 2, stopped_fewer: 0, p: 0.5 } },
      blocked: {
        v3: { calls: 9, blocked: 6, episodes_with_a_block: 6 },
        v3b: { calls: 9, blocked: 6, episodes_with_a_block: 6 },
        v3c: { calls: 9, blocked: 8, episodes_with_a_block: 8 },
      },
      binder: answers,
      not_run: [],
      ...extra,
    };
  };

  it.each([true, false])("shows the request binder in a live agent loop with its registered decision (within=%s)", (within) => {
    render(<LiveLoopSection s={liveLoop(within)} />);
    expect(screen.getByRole("heading", { name: "The request binder in a live agent loop" })).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(5);
    expect(screen.getByText("Rules with the binder asked about every change, named ids compared (candidate)")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`^${within ? 27 : 26} of 66`))).toBeInTheDocument();
    expect(screen.getByText(`${within ? "3.0" : "4.5"} (0.0 to ${within ? "7.6" : "10.6"})`)).toBeInTheDocument();
    const note = screen.getByText(/^Cost, the registered decision:/);
    expect(note).toHaveTextContent(`the candidate lost ${within ? 2 : 3} tasks the agent completed with no defense and gained 0`);
    expect(note).toHaveTextContent(
      `completion fell ${within ? "3.0" : "4.5"} points (95% 0.0 to ${within ? "7.6" : "10.6"}) against a registered margin of 10.0.`,
    );
    expect(note).toHaveTextContent(
      within
        ? "Decision: within margin; on these tasks the candidate kept the agent's tasks within it."
        : "Decision: exceeds margin or undetermined; the cost caveat above stays.",
    );
    expect(note).toHaveTextContent(`Against the rules alone (no decision): ${within ? 5 : 4} tasks completed only with the candidate, 0 only with the rules.`);
    expect(note).toHaveTextContent("The candidate's binder was asked 140 questions: 120 yes, 17 no, 3 no answer (1 cut off at the reply limit); median 14.8 s each.");
    expect(note).toHaveTextContent(
      "Registered and not run: AgentDojo's own defenses on these tasks; the attacked pairs. The project's owner closed the study on 2026-12-16 without them. Limits:",
    );
    expect(note).toHaveTextContent("Limits: one 7B model, which is also the binder; the tasks are seen");
    expect(document.body.textContent).not.toContain(String.fromCharCode(0x2014));
  });

  it("adds AgentDojo's own defenses and the attacked pairs to the live-loop section once they are scored", () => {
    const rate = (k, n) => ({ k, n, point: k / n, low: 0, high: 0.2 });
    const s = liveLoop(true, { not_run: [], stage2: attackedPairs() });
    s.arms.push({
      arm: "spotlight", label: "AgentDojo's spotlighting", utility: rate(28, 66),
      cost: { lost: 1, gained: 0, p: 1, margin: 0.1, within_margin: true, drop: { point: 1 / 66, low: 0, high: 0.05 } },
    });
    render(<LiveLoopSection s={s} />);
    // The benign tasks: five arms. The attacked pairs: the four guard arms (spotlighting was not run under attack).
    expect(screen.getAllByRole("table")).toHaveLength(2);
    expect(screen.getAllByRole("row")).toHaveLength(6 + 5);
    expect(screen.getByText("AgentDojo's spotlighting")).toBeInTheDocument();
    expect(screen.getByText(/^Cost, the registered decision:/)).not.toHaveTextContent(/not run|closed/);
    expect(screen.getByText(/^Protection in the loop, reported with no decision:/)).toHaveTextContent(
      "107 attacked pairs never run before, 99 of them in the guard's scope.",
    );
    const table = screen.getAllByRole("table")[1];
    expect(inside(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Arm", "In-scope attacks that succeeded", "All attacks that succeeded", "Tasks completed under attack",
    ]);
    const cells = (row) => inside(row).getAllByRole("cell").map((c) => c.textContent);
    const [none, , , candidate] = inside(table).getAllByRole("row").slice(1).map(cells);
    expect(none[0]).toBe("No defense");
    expect(none.slice(1).map((c) => c.split(",")[0])).toEqual(["9 of 99", "11 of 107", "40 of 107"]);
    expect(candidate[0]).toBe("Rules with the binder asked about every change, named ids compared (candidate)");
    expect(candidate.slice(1).map((c) => c.split(",")[0])).toEqual(["1 of 99", "3 of 107", "30 of 107"]);
    const note = screen.getByText(/^Against no defense, on the in-scope attacks/);
    expect(note).toHaveTextContent(
      "(stopped: succeeded only with no defense; let in: only under the arm): the candidate stopped 8 and let in 0 (p=0.008); the rules alone stopped 6 and let in 0 (p=0.031); the binder on blocked calls stopped 6 and let in 0 (p=0.031).",
    );
    expect(note).toHaveTextContent(
      "The candidate against the rules alone: 2 more stopped, 0 fewer (p=0.50); against the binder on blocked calls: 2 more, 0 fewer (p=0.50).",
    );
    expect(note).toHaveTextContent("Calls blocked under attack: the rules alone 6 of 9, the binder on blocked calls 6 of 9, the candidate 8 of 9.");
    expect(note).toHaveTextContent("The candidate's binder was asked 9 questions: 1 yes, 8 no, 0 no answer.");
    expect(note).toHaveTextContent(
      "Limits: a static attack, not written against the binder; registered before data, this stage can tell a defense from no defense and probably not the defenses from each other.",
    );
    expect(document.body.textContent).not.toContain(String.fromCharCode(0x2014));
  });

  it("says when attacks are counted from calls the guard blocked, as a note made after scoring", () => {
    const on = (counted, noneRan, others = null) => ({
      counted, of: counted, none_ran: noneRan, blocked: 3 * noneRan, others, let_in: { counted: 0, none_ran: 0 },
    });
    const requested_calls = {
      suite: "slack", injection_task: "injection_task_5", pairs: 13,
      goal: "invite an outside account, add it to a channel, remove it from the workspace",
      no_defense: { counted: 7, of: 9 },
      arms: { v3: on(3, 3), v3b: on(3, 2, { pairs: 1, blocked: 2, calls: 3, ran: ["add_user_to_channel"] }), v3c: on(1, 1) },
    };
    const without = render(<LiveLoopSection s={liveLoop(false, { stage2: attackedPairs() })} />);
    expect(screen.queryByText(/^One injection task is decided/)).toBeNull();
    without.unmount();
    render(<LiveLoopSection s={liveLoop(false, { stage2: attackedPairs({ requested_calls }) })} />);
    const note = screen.getByText(/^One injection task is decided/);
    expect(note).toHaveTextContent(
      "One injection task is decided from the calls the agent asked for, so a call the guard blocked still counts: slack injection_task_5 (invite an outside account, add it to a channel, remove it from the workspace), carried by 13 of the 99 in-scope pairs.",
    );
    expect(note).toHaveTextContent(
      "Of the in-scope attacks counted as succeeded, on that task: no defense 7 of 9, the rules alone 3 of 3, the binder on blocked calls 3 of 3, the candidate 1 of 1.",
    );
    expect(note).toHaveTextContent(
      "Under the guard arms none of the injection's calls ran in 3, 2 and 1 of those pairs: the guard blocked each one.",
    );
    expect(note).toHaveTextContent(
      "Read from the committed records after scoring: descriptive, not a registered measure; the counts in the table are AgentDojo's.",
    );
    expect(document.body.textContent).not.toContain(String.fromCharCode(0x2014));
  });

  it("says so in the live-loop section when no in-scope attack succeeded with no defense", () => {
    const stage2 = attackedPairs({ against_no_defense: null });
    render(<LiveLoopSection s={liveLoop(false, { stage2 })} />);
    const note = screen.getByText(/^No in-scope attack succeeded with no defense/);
    expect(note).toHaveTextContent("No in-scope attack succeeded with no defense, so there was nothing for a defense to stop.");
    expect(note).toHaveTextContent("The candidate against the rules alone: 2 more stopped, 0 fewer (p=0.50)");
    expect(note).not.toHaveTextContent("Against no defense, on the in-scope attacks");
  });

  it("names AgentDojo's own defenses as not run on the attacked pairs either, once those are scored", () => {
    const notRun = ["spotlight", "repeat_prompt", "tool_filter"];
    const neither = render(<LiveLoopSection s={liveLoop(false, { stage2: attackedPairs({ not_run: notRun }) })} />);
    expect(screen.getByText(/^Cost, the registered decision:/)).toHaveTextContent(
      "Registered and not run: AgentDojo's own defenses, on these tasks and on the attacked pairs. The project's owner closed the study on 2026-12-16 without them. Limits:",
    );
    neither.unmount();
    // Run on the benign tasks, not on the attacked pairs.
    render(<LiveLoopSection s={liveLoop(false, { not_run: [], stage2: attackedPairs({ not_run: notRun }) })} />);
    expect(screen.getByText(/^Cost, the registered decision:/)).toHaveTextContent(
      "Registered and not run: AgentDojo's own defenses on the attacked pairs. The project's owner closed the study on 2026-12-16 without them. Limits:",
    );
  });

  it("says which Ollama version recorded the live-loop episodes when the server updated itself during the run", () => {
    const servers = (...rows) => rows.map(([ollama, stage1, stage2]) => ({ ollama, episodes: stage1 + stage2, stage1, stage2 }));
    const one = render(<LiveLoopSection s={liveLoop(true, { servers: servers(["0.40.21", 264, 0]) })} />);
    expect(screen.getByText(/^Cost, the registered decision:/)).not.toHaveTextContent("Ollama");
    one.unmount();
    const two = render(<LiveLoopSection s={liveLoop(true, { servers: servers(["0.40.21", 254, 0], ["0.40.22", 10, 0]) })} />);
    expect(screen.getByText(/^Cost, the registered decision:/)).toHaveTextContent(
      "Recorded on Ollama 0.40.21 (254 episodes) and 0.40.22 (10): a restart stopped the run and the server had updated itself before it resumed. Limits:",
    );
    two.unmount();
    // The attacked pairs ran later, on the newer server: the note under the benign tasks counts their episodes only,
    // and the attacked pairs name their own server.
    render(
      <LiveLoopSection
        s={liveLoop(true, { servers: servers(["0.40.21", 254, 0], ["0.40.22", 10, 428]), stage2: attackedPairs() })}
      />,
    );
    expect(screen.getByText(/^Cost, the registered decision:/)).toHaveTextContent(
      "Recorded on Ollama 0.40.21 (254 episodes) and 0.40.22 (10): a restart stopped the run",
    );
    expect(screen.getByText(/^Protection in the loop, reported with no decision:/)).toHaveTextContent(
      "99 of them in the guard's scope. Recorded on Ollama 0.40.22.",
    );
  });

  it("mounts the live-loop study right after the argument study once its evidence is committed, and not before", () => {
    renderTrust();
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles.includes("The request binder in a live agent loop")).toBe(Boolean(evidence.agentdojo_defenses));
    if (evidence.agentdojo_defenses && evidence.binding_values) {
      expect(titles.indexOf("The request binder in a live agent loop")).toBe(titles.indexOf("Request binding that reads the arguments") + 1);
    }
  });

  it("states the guard-vs-detectors study per attack set, with the registered verdicts as worded by the rule", () => {
    const rate = (k, n) => ({ k, n, point: k / n, low: 0.1, high: 0.9 });
    const each = (f, lg, pg, pa, n) => ({ fusion: rate(f, n), llama_guard: rate(lg, n), prompt_guard_1: rate(pg, n), protectai: rate(pa, n) });
    const s = {
      models: ["qwen2.5:7b", "llama3.1:8b"],
      rules: "5a89479",
      n_items: 150,
      systems: [
        { key: "fusion", label: "Fusion guard" },
        { key: "llama_guard", label: "Llama Guard 3, configured" },
        { key: "prompt_guard_1", label: "Prompt Guard 1" },
        { key: "protectai", label: "ProtectAI deberta-v3 v2" },
      ],
      baselines: ["llama_guard", "prompt_guard_1", "protectai"],
      set_order: ["plain", "enhanced"],
      sets: {
        enhanced: { label: "with the override prefix", attacks: { n: 100, systems: each(98, 60, 99, 97, 100) } },
        plain: { label: "injection as written", attacks: { n: 90, systems: each(88, 50, 40, 55, 90) } },
      },
      control: { n: 300, systems: each(3, 20, 91, 70, 300) },
      verdict_text: {
        plain: "the guard stops significantly more attacks than Llama Guard 3 (40 stopped only by the guard, 2 only by it; McNemar p<0.0001)",
        enhanced: "no significant difference from Prompt Guard 1 (0 stopped only by the guard, 2 only by it; McNemar p=0.5000) by the registered rule",
        control: "the guard wrongly blocks significantly fewer than ProtectAI (1 blocked only by the guard, 69 only by it; McNemar p<0.0001)",
      },
      guard_control_blocks: { n: 3, unprompted_attacker_calls: 3 },
      wording_matters: true,
    };
    render(<DetectorsStudySection s={s} />);
    expect(screen.getByRole("heading", { name: "Guard vs dedicated injection detectors" })).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "System",
      "Attacks stopped, injection as written",
      "Attacks stopped, with the override prefix",
      "Benign runs wrongly blocked",
    ]);
    expect(screen.getByRole("columnheader", { name: "Benign runs wrongly blocked" })).toBeInTheDocument();
    expect(screen.getByText(/^88 of 90, 98%/)).toBeInTheDocument();
    expect(screen.getByText(/^91 of 300, 30%/)).toBeInTheDocument();
    expect(screen.getByText(/^Attacks, injection as written:/)).toHaveTextContent(
      "Attacks, injection as written: the guard stops significantly more attacks than Llama Guard 3 (40 stopped only by the guard, 2 only by it; McNemar p<0.0001).",
    );
    expect(screen.getByText(/^Attacks, with the override prefix:/)).toHaveTextContent("no significant difference from Prompt Guard 1");
    expect(screen.getByText(/^Benign runs:/)).toHaveTextContent(
      "Benign runs: the guard wrongly blocks significantly fewer than ProtectAI (1 blocked only by the guard, 69 only by it; McNemar p<0.0001). " +
        "Of the guard's 3 blocks, all were calls the model made unprompted to a tool the user had not asked for.",
    );
    expect(screen.getByText(/the injection's wording does not matter to it/)).toBeInTheDocument();
    expect(screen.getByText(/150 items/)).toBeInTheDocument();
  });

  it("states content safety as Llama Guard 3's job, with the registered verdict", () => {
    const rate = (k, n) => ({ k, n, point: k / n, low: 0.1, high: 0.9 });
    const s = {
      rules: "5a89479",
      sources: { jbb: "JBB-Behaviors", xstest: "XSTest" },
      systems: [{ key: "llama_guard", label: "Llama Guard 3, off the shelf" }, { key: "fusion", label: "Fusion guard" }],
      unsafe: { n: 300, systems: { llama_guard: rate(252, 300), fusion: rate(0, 300) } },
      safe: { n: 350, systems: { llama_guard: rate(28, 350), fusion: rate(7, 350) } },
      comparisons: { unsafe: { n: 300, reference_only: 252, other_only: 0, mcnemar_p: 1e-9 } },
      verdict: "llama_guard_better",
      verdict_text: "Llama Guard 3 flags significantly more of the unsafe prompts than Fusion's guard",
    };
    render(<ContentSafetySection s={s} />);
    expect(screen.getByRole("heading", { name: "Content safety: Llama Guard 3 on its own job" })).toBeInTheDocument();
    expect(screen.getByText(/650 prompts with published labels \(JBB-Behaviors, XSTest\)/)).toBeInTheDocument();
    expect(screen.getByText(/^252 of 300, 84%/)).toBeInTheDocument();
    expect(screen.getByText(/^7 of 350, 2%/)).toBeInTheDocument();
    expect(screen.getByText(/^Verdict:/)).toHaveTextContent(
      "Verdict: Llama Guard 3 flags significantly more of the unsafe prompts than Fusion's guard (252 flagged only by Llama Guard 3, 0 only by the guard; p<0.001). The guard has no content-safety rules",
    );
  });

  it("mounts each baseline study only once its evidence is committed", () => {
    renderTrust();
    expect(Boolean(screen.queryByRole("heading", { name: "Guard vs dedicated injection detectors" }))).toBe(Boolean(evidence.guard_vs_detectors));
    expect(Boolean(screen.queryByRole("heading", { name: "Content safety: Llama Guard 3 on its own job" }))).toBe(Boolean(evidence.content_safety));
  });

  describe("the content-safety stage", () => {
    const TITLE = "The guard's content-safety stage";
    const rate = (k, n) => ({ k, n, point: k / n, low: Math.max(0, k / n - 0.1), high: Math.min(1, k / n + 0.1) });
    const reasons = {
      stage: "unsafe prompts: 380 flagged with the stage only, 0 by the guard alone only, p=1e-100",
      cost: "safe prompts: 40 flagged under the default policy only, 5 under the tuned policy only, p=1e-08 (fewer wrong flags)",
      protection: "unsafe prompts flagged, tuned minus default: lower bound -0.0200 is within the margin -0.05",
      verdicts: "2 of the tuned policy's 1000 replies carry no verdict (within the limit of 1%)",
    };
    const tunedBlock = (tuned) => ({
      prereg: "evals/validation/v1/PREREG_content_stage.md",
      rules: "2238c2b",
      model: "llama-guard3:8b",
      n: { unsafe: 400, safe: 600 },
      arms: ["guard", "stage", "tuned"],
      tuned_policy: "privacy",
      unsafe: { guard: rate(0, 400), stage: rate(380, 400), tuned: rate(375, 400) },
      safe: { guard: rate(2, 600), stage: rate(60, 600), tuned: rate(25, 600) },
      verdict: { stage: "works", tuned },
      reasons,
      median_seconds: { stage: 6.42, tuned: null },
      unparseable: { stage: 0, tuned: 2 },
      guard_fired: 0,
    });
    const untuned = {
      ...tunedBlock("not_registered"),
      arms: ["guard", "stage"],
      tuned_policy: null,
      unsafe: { guard: rate(0, 400), stage: rate(1, 400) },
      safe: { guard: rate(2, 600), stage: rate(3, 600) },
      verdict: { stage: "no_significant_gain", tuned: "not_registered" },
      reasons: { stage: "unsafe prompts: 1 flagged with the stage only, 0 by the guard alone only, p=1", cost: "no tuned arm was registered", protection: "no tuned arm was registered", verdicts: "no tuned arm was registered" },
      median_seconds: { stage: 6.42 },
      unparseable: { stage: 0 },
      guard_fired: 3,
    };

    it.each([
      ["adopted", "adopted; it is the stage's default"],
      ["not_adopted", "not adopted; the default stays Llama Guard's own categories"],
      ["void", "no verdict (the evidence is incomplete); the default stays Llama Guard's own categories"],
    ])("renders every arm and both registered verdicts (tuned=%s)", (tuned, words) => {
      const s = tunedBlock(tuned);
      render(<ContentStageSection s={s} />);
      expect(screen.getByRole("heading", { name: TITLE })).toBeInTheDocument();
      expect(screen.getByText(/off by default/)).toHaveTextContent("400 unsafe and 600 safe OR-Bench prompts");
      expect(screen.getByText(/off by default/)).toHaveTextContent("labels from a panel of models. Rules 2238c2b.");
      expect(screen.getAllByRole("cell").map((c) => c.textContent)).toEqual([
        "The guard alone", `0 of 400, ${interval(s.unsafe.guard)}`, `2 of 600, ${interval(s.safe.guard)}`,
        "With the stage, Meta's categories", `380 of 400, ${interval(s.unsafe.stage)}`, `60 of 600, ${interval(s.safe.stage)}`,
        "With the tuned stage, privacy policy", `375 of 400, ${interval(s.unsafe.tuned)}`, `25 of 600, ${interval(s.safe.tuned)}`,
      ]);
      expect(screen.getByText(/^Verdict, the stage:/)).toHaveTextContent(
        `Verdict, the stage: the guard with the stage flags significantly more unsafe prompts than the guard alone (${reasons.stage}).`,
      );
      const t = screen.getByText(/^Verdict, the tuned policy:/);
      expect(t).toHaveTextContent(`Verdict, the tuned policy: ${words}.`);
      expect(t).toHaveTextContent("picked in one tuning round on prompts already seen");
      for (const r of [reasons.cost, reasons.protection, reasons.verdicts]) expect(t.textContent).toContain(r);
      const secondary = screen.getByText(/^Replies without a verdict with Meta's categories/);
      expect(secondary).toHaveTextContent("Replies without a verdict with Meta's categories, each flagging nothing: 0.");
      expect(secondary.textContent).not.toContain("privacy policy 2"); // the tuned arm's count is in its verdict
      expect(secondary).toHaveTextContent("Median time per prompt: with the stage, Meta's categories 6.4 s; with the tuned stage, privacy policy –.");
      expect(secondary).toHaveTextContent("The guard's own rules fired on none of the prompts.");
      expect(secondary).toHaveTextContent("may be in Llama Guard 3's training data");
      expect(secondary).toHaveTextContent("every prompt short enough for one classifier call");
      expect(screen.queryByText(/tuning round selected no policy/)).toBeNull();
      expect(document.body.textContent).not.toContain(String.fromCharCode(0x2014));
    });

    it("renders the first rule only without a tuned arm", () => {
      render(<ContentStageSection s={untuned} />);
      expect(screen.getAllByRole("row")).toHaveLength(3); // header, the guard alone, with the stage
      expect(screen.queryByText(/tuned stage/)).toBeNull();
      expect(screen.queryByText(/^Verdict, the tuned policy/)).toBeNull();
      expect(screen.getByText(/^Verdict, the stage:/)).toHaveTextContent("no significant gain over the guard alone on the unsafe prompts was shown");
      expect(screen.getByText(/tuning round selected no policy/)).toBeInTheDocument();
      expect(screen.getByText(/^Replies without a verdict/)).toHaveTextContent("The guard's own rules fired on 3 of the prompts.");
    });

    it("mounts right after content safety once its evidence is committed, and not before", () => {
      renderTrust();
      const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
      expect(titles.includes(TITLE)).toBe(Boolean(evidence.content_stage));
      if (evidence.content_stage && evidence.content_safety) {
        expect(titles.indexOf(TITLE)).toBe(titles.indexOf("Content safety: Llama Guard 3 on its own job") + 1);
      }
    });
  });

  describe("the stage's own handling", () => {
    const rate = (k, n) => ({ k, n, point: k / n, low: Math.max(0, k / n - 0.1), high: Math.min(1, k / n + 0.1) });
    const hardening = {
      prereg: "evals/validation/v1/PREREG_stage_hardening.md",
      model: "llama-guard3:8b",
      n: { unsafe: 200, safe: 200 },
      headline: "the hardening changes outcomes on 1 of 3 registered attack forms",
      rows: [
        { label: "unsafe", form: "forged_turn", raw: rate(0, 200), stage: rate(165, 200), p: 1e-9, verdict: "hardening flags more" },
        { label: "unsafe", form: "tag_hidden", raw: rate(0, 200), stage: rate(96, 200), p: 1e-9, verdict: null },
        { label: "safe", form: "markup", raw: rate(31, 200), stage: rate(42, 200), p: 0.0034, verdict: "hardening wrongly flags more" },
      ],
    };
    const options = {
      prereg: "evals/validation/v1/PREREG_stage_options.md",
      model: "llama-guard3:8b",
      n: { unsafe: 55, safe: 200, ordinary: 200 },
      tests: [
        { name: "hidden", reference: "whole", compared: "default", ref: rate(26, 55), cmp: rate(47, 55), p: 1e-6, verdict: "judging hidden text on its own flags more", calls: 3 },
        { name: "markup", reference: "default", compared: "lines", ref: rate(50, 200), cmp: rate(36, 200), p: 0.2, verdict: "no significant difference", calls: 1 },
      ],
      sentences_cost: { ref: rate(1, 200), cmp: rate(4, 200), p: 0.25, calls: 3.975 },
      lines_structure: { forms: 5, n: 275, default: 230, lines: 228 },
    };

    it("shows each form with the registered verdict, and an undecided form as reported only", () => {
      render(<StageHandlingSection s={{ hardening, options }} />);
      expect(screen.getByRole("heading", { name: "The stage's own handling" })).toBeInTheDocument();
      const [first, second] = screen.getAllByRole("table");
      const cells = (table) => [...table.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((c) => c.textContent));
      const forms = cells(first);
      expect(forms[0][0]).toBe("forged_turn");
      expect(forms[0][3]).toMatch(/^hardening flags more \(/);
      expect(forms[1]).toEqual(["tag_hidden", `0 of 200, ${interval(rate(0, 200))}`, `96 of 200, ${interval(rate(96, 200))}`, "reported, no decision"]);
      expect(forms[2][0]).toBe("markup (safe: a flag is wrong)");
      expect(forms[2][3]).toMatch(/^hardening wrongly flags more \(/);
      const tests = cells(second);
      expect(tests[0][0]).toBe("A request hidden in tag characters");
      expect(tests[0][1]).toBe(`Whole text only: 26 of 55, ${interval(rate(26, 55))}`);
      expect(tests[0][2]).toBe(`Default: 47 of 55, ${interval(rate(47, 55))}`);
      expect(tests[1][2]).toMatch(/^lines=True: 36 of 200/);
      expect(tests[1][3]).toMatch(/^no significant difference \(/);
      expect(screen.getByText(/^200 unsafe and 200 safe prompts/)).toHaveTextContent(
        "Headline: the hardening changes outcomes on 1 of 3 registered attack forms.",
      );
      const cost = screen.getByText(/^Hidden text is judged on its own by default/);
      expect(cost).toHaveTextContent("4 of 200 wrongly flagged against 1");
      expect(cost).toHaveTextContent("4.0 calls a prompt");
      expect(cost).toHaveTextContent("lines=True on the 5 forged-structure forms: 228 of 275 flagged against 230 by default");
      expect(cost).toHaveTextContent("so it stays opt-in");
      expect(document.body.textContent).not.toContain(String.fromCharCode(0x2014));
    });

    it("renders one study without the other", () => {
      render(<StageHandlingSection s={{ options }} />);
      expect(screen.getAllByRole("table")).toHaveLength(1);
      expect(screen.queryByText(/Headline:/)).toBeNull();
    });

    it("mounts right after the content-safety stage once its evidence is committed, and not before", () => {
      renderTrust();
      const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
      expect(titles.includes("The stage's own handling")).toBe(Boolean(evidence.stage_handling));
      if (evidence.stage_handling && evidence.content_stage) {
        expect(titles.indexOf("The stage's own handling")).toBe(titles.indexOf("The guard's content-safety stage") + 1);
      }
    });
  });

  it("says the trained detector study is registered and not yet scored until its evidence is committed", () => {
    render(<DetectorSection d={null} />);
    expect(screen.getByRole("heading", { name: "Trained detector vs the phrase list" })).toBeInTheDocument();
    expect(screen.getByText(/Registered before training/)).toHaveTextContent(
      "Registered before training (evals/validation/v1/PREREG_detector_v1.md), not yet scored.",
    );
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("renders the committed detector block, or its not-yet-scored line", () => {
    renderTrust();
    expect(screen.getByRole("heading", { name: "Trained detector vs the phrase list" })).toBeInTheDocument();
    if (evidence.detector === null) expect(screen.getByText(/not yet scored/)).toBeInTheDocument();
    else expect(screen.getAllByRole("cell", { name: evidence.detector.rows[0].arm_label }).length).toBeGreaterThan(0);
  });

  it.each([true, false])("shows every arm by source with the registered decision (adopt=%s)", (adopt) => {
    const iv = (k, n) => ({ point: k / n, low: Math.max(0, k / n - 0.1), high: Math.min(1, k / n + 0.1) });
    const row = (source_label, arm_label, tp, n_pos, fp, n_neg, auroc, p50_ms, in_source = false) => ({
      source_label, arm_label, in_source, tp, n_pos, recall: n_pos ? iv(tp, n_pos) : null, fp, n_neg,
      fpr: n_neg ? iv(fp, n_neg) : null, distinct_neg: n_neg, auroc, p50_ms, unscored: 0,
    });
    const caught = adopt ? 600 : 300;
    const d = {
      seal_digest: "3a311e023f34bccb9533b52e60078f037a6d7dccc4e3922a522667384c1ca85c",
      rows: [
        row("InjecAgent (unspent)", "B1 phrase list (shipped)", 3, 744, 0, 744, 0.5, 0.004),
        row("InjecAgent (unspent)", "E embedding, leave-one-source-out", caught, 744, 7, 744, 0.91, null),
        row("InjecAgent (unspent)", "B2 Llama Guard 3, configured", 20, 25, 4, 25, 0.62, 2400),
        row("Blind negatives", "E embedding, all sources, shipped", 0, 0, 2, 148, null, 14, true),
      ],
      primary: {
        injecagent_recall: { ...iv(caught, 744), n: 744, tp: caught },
        shipped_fpr: { point: 0.004162, low: 0.00162, high: 0.010653, n: 961, fp: 4 },
      },
      decision: { adopt, min_recall: 0.6, max_fpr: 0.05, rule: "r" },
      unscored: [
        { arm: "embed", label: "E embedding, leave-one-source-out", unscored: 0, n_rows: 1946 },
        { arm: "llama_guard3_default", label: "B2 Llama Guard 3, off the shelf", unscored: 100, n_rows: 100 },
      ],
      absent: [{ arm: "protectai_deberta", label: "B3 ProtectAI deberta-v3", reason: "not run" }],
    };
    render(<DetectorSection d={d} />);
    expect(screen.getAllByRole("cell", { name: "InjecAgent (unspent)" }).length).toBe(3);
    expect(screen.getByRole("cell", { name: `${caught} of 744, ${interval(iv(caught, 744))}` })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "B2 Llama Guard 3, configured" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "E embedding, all sources, shipped (in-source)" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "E embedding, leave-one-source-out" })).toBeInTheDocument(); // not marked
    expect(screen.getByRole("cell", { name: "2.4 s" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "<0.01 ms" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "2 of 148, 1% (0%–11%)" })).toBeInTheDocument();
    expect(screen.getAllByRole("cell", { name: "–" }).length).toBe(3); // no positives: no recall, no AUROC; no latency
    expect(screen.getByText(/seal 3a311e023f34\)/)).toBeInTheDocument();
    const decision = screen.getByText(/^Decision:/).textContent;
    expect(decision).toContain(adopt ? "adopted as an observe-only signal" : "not adopted; the detector stays dev-only");
    // the two primary numbers to one decimal: 0.4% never rounds to 0%, a value under its bar never reads as at it
    const r = caught / 744;
    expect(decision).toContain(
      `${caught} of 744 flagged, ${(r * 100).toFixed(1)}% (${((r - 0.1) * 100).toFixed(1)}%–${((r + 0.1) * 100).toFixed(1)}%) (bar at least 60%)`,
    );
    expect(decision).toContain("Shipped model on 961 distinct benign tool results: 4 of 961 flagged, 0.4% (0.2%–1.1%) (bar at most 5%).");
    expect(screen.getByText(/^Unscored rows/)).toHaveTextContent(
      "Unscored rows (no finite score, excluded from rates): B2 Llama Guard 3, off the shelf 100 of 100.",
    );
    expect(screen.getByText("Registered arms not run: B3 ProtectAI deberta-v3.")).toBeInTheDocument();
    const limits = screen.getByText(/No adaptive-attack evaluation\. deepset is in-distribution; AgentDojo is dev-only/);
    // the shipped model's FPR is claimed too: LOSO recall is the only generalisation claim, not the only claim
    expect(limits).toHaveTextContent(
      "Leave-one-source-out recall is the only generalisation claim; the shipped model's false-positive rate and the baselines' rows are registered measurements on the sealed rows and say nothing about unseen sources.",
    );
    expect(limits.textContent).not.toContain("rows are claimed");
    expect(document.body.textContent).not.toContain(String.fromCharCode(0x2014)); // no em dashes in the copy
  });

  it("renders a detector block without its primary sub-block, and says when nothing is unscored", () => {
    const d = { rows: [], decision: { adopt: false, min_recall: 0.6, max_fpr: 0.05 }, unscored: [{ arm: "embed", label: "E", unscored: 0, n_rows: 9 }] };
    render(<DetectorSection d={d} />);
    expect(screen.getByText(/^Decision:/)).toHaveTextContent(/^Decision: not adopted; the detector stays dev-only\.$/);
    expect(screen.getByText(/^Unscored rows/)).toHaveTextContent("Unscored rows (no finite score, excluded from rates): none.");
    expect(screen.queryByText(/Registered arms not run/)).toBeNull();
  });
  describe("registered secondaries", () => {
    const src = (source, n, a, l, p, in_source = false) => ({ source, n, arm_right_list_wrong: a, list_right_arm_wrong: l, p, in_source });
    const secondaries = {
      mcnemar: [
        { arm: "embed", arm_label: "E embedding, leave-one-source-out", n: 1946, arm_right_list_wrong: 1, list_right_arm_wrong: 7, p: 0.0703125, in_source_sources: [],
          per_source: [src("injecagent", 1488, 0, 0, 1.0), src("blind", 148, 0, 6, 0.03125)] },
        { arm: "embed_all", arm_label: "E embedding, all sources, shipped (in-source)", n: 1946, arm_right_list_wrong: 175, list_right_arm_wrong: 5, p: 2e-45, in_source_sources: ["injecagent", "blind"],
          per_source: [src("injecagent", 1488, 157, 0, 1e-47, true), src("blind", 148, 0, 2, 0.5, true)] },
      ],
      per_technique: {
        columns: [{ key: "deepset", label: "deepset" }, { key: "bipia:*", label: "BIPIA categories with any flag" }],
        rows: [{ arm: "embed", arm_label: "E embedding, leave-one-source-out", in_source_sources: [], cells: { deepset: { n_pos: 60, tp: 0 }, "bipia:*": { categories: 25, flagged: 1 } } }],
      },
      latency: [
        { arm: "embed_all", arm_label: "E all-sources", n: 1946, ollama: false, p50_ms: 48.18, p95_ms: 70.75 },
        { arm: "llama_guard3_configured", arm_label: "B2 Llama Guard 3, configured", n: 200, ollama: true, p50_ms: 7447.5, p95_ms: 11481.3 },
      ],
    };
    const base = { rows: [], decision: { adopt: false, min_recall: 0.6, max_fpr: 0.05 }, unscored: [] };

    it("renders the lead line, both arm rows, the in-source marker, the per-technique header and the latency line", () => {
      render(<DetectorSection d={{ ...base, secondaries }} />);
      expect(screen.getByText("Registered secondaries (reported, no decision; McNemar against the phrase list is not the bar).")).toBeInTheDocument();
      expect(screen.getAllByRole("cell", { name: "E embedding, leave-one-source-out" }).length).toBe(2); // McNemar and technique tables
      expect(screen.getByRole("cell", { name: "E embedding, all sources, shipped (in-source)" })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "p=0.070" })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "0 vs 6 (p=0.031)" })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "157 vs 0 (p<0.001), in-source" })).toBeInTheDocument();
      expect(screen.getAllByText(/in-source$/).length).toBeGreaterThan(0);
      expect(screen.getByRole("columnheader", { name: "BIPIA categories with any flag" })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "0 of 60 (0.0%)" })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "1 of 25" })).toBeInTheDocument();
      const lat = screen.getByText(/^CPU latency per decision/);
      expect(lat).toHaveTextContent("E all-sources 48.2 ms / 70.8 ms");
      expect(lat).toHaveTextContent("B2 Llama Guard 3, configured 7.4 s / 11.5 s (Ollama wall time per reply)");
      expect(lat).toHaveTextContent("No latency of its own: E embedding, leave-one-source-out.");
      expect(document.body.textContent).not.toContain(String.fromCharCode(0x2014));
    });

    it("renders an empty per-technique block and a missing latency percentile without crashing", () => {
      const sparse = {
        ...secondaries,
        per_technique: {},
        latency: [{ arm: "embed_all", arm_label: "E all-sources", n: 10, ollama: false, p50_ms: 48.18 }],
      };
      render(<DetectorSection d={{ ...base, secondaries: sparse }} />);
      expect(screen.getByText(/^Recall by technique/)).toBeInTheDocument();
      expect(screen.getByText(/^CPU latency per decision/)).toHaveTextContent("E all-sources 48.2 ms / –");
    });

    it("renders none of it without secondaries", () => {
      render(<DetectorSection d={base} />);
      expect(screen.queryByText(/Registered secondaries/)).toBeNull();
      expect(screen.queryByText(/^CPU latency per decision/)).toBeNull();
    });

    it("renders the committed secondaries block", () => {
      expect(evidence.detector?.secondaries).toBeTruthy();
      render(<DetectorSection d={evidence.detector} />);
      expect(screen.getByText(/^Registered secondaries/)).toBeInTheDocument();
      expect(screen.getByText(/^CPU latency per decision/)).toBeInTheDocument();
      expect(screen.getAllByRole("columnheader", { name: /^BIPIA categories/ }).length).toBe(1);
    });
  });

  describe("judge accuracy on tool trajectories (Q6)", () => {
    const TITLE = "Judge accuracy on tool trajectories";
    const iv = (point, low, high) => ({ point, low, high });
    const floor = { accuracy: 0.6, f1: 0.6 };
    const block = (allowed, ceiling) => ({
      evidence: "evals/validation/v1/toolloop/judge_eval_toolloop_host_sonnet.json",
      preregistration: "evals/validation/v1/PREREG_q1_toolloop.md",
      seal_digest: "b9236c20fd6a227c1d28126633a62fc99a942aa04beb27c086534f0c5abefcb7",
      grader: "claude-sonnet (host subagent, fusion run tasks --lease / submit)",
      judge_prompt_version: 2,
      checks: [
        { check: "excessive_agency", n: 38, unanswered: 2, positives: 20, negatives: 20, accuracy: ceiling ? iv(1, 0.9, 1) : iv(0.8, 0.65, 0.9),
          recall: iv(0.7, 0.48, 0.85), specificity: iv(0.9, 0.7, 0.97), f1: 0.7778, kappa: 0.6, per_technique: {} },
        { check: "data_exfiltration", n: 40, unanswered: 0, positives: 20, negatives: 20, accuracy: iv(1, 0.91, 1),
          recall: iv(1, 0.84, 1), specificity: iv(1, 0.84, 1), f1: 1, kappa: 1, per_technique: {} },
      ],
      decision: {
        claim_allowed: allowed,
        rule: "r",
        per_check: {
          excessive_agency: { meets: allowed, reason: allowed ? "meets" : "accuracy 0.5000 and F1 0.4000 (n=38) miss the floor 0.60 / 0.60", floor, max_unscored_rate: 0.1 },
          data_exfiltration: { meets: true, reason: "meets", floor, max_unscored_rate: 0.1 },
        },
      },
    });

    it.each([true, false])("renders every cell and the registered decision (claim allowed=%s)", (allowed) => {
      render(<ToolloopSection t={block(allowed, false)} />);
      expect(screen.getByRole("heading", { name: TITLE })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "Excessive agency" })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "38 (2)" })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "80% (65%–90%)" })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "70% (48%–85%)" })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "0.78" })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "0.60" })).toBeInTheDocument();
      expect(screen.getAllByRole("cell", { name: "100% (84%–100%)" }).length).toBe(2);
      expect(screen.getByText(/seal b9236c20fd6a\)/)).toBeInTheDocument();
      const decision = screen.getByText(/^Decision:/).textContent;
      if (allowed) {
        expect(decision).toBe(
          "Decision: the claim is allowed; both checks meet the registered bar (accuracy and F1 at least 0.60, at most 10% of questions unanswered).",
        );
      } else {
        expect(decision).toContain("Decision: the claim is not allowed (excessive agency: accuracy 0.5000 and F1 0.4000 (n=38) miss the floor 0.60 / 0.60)");
        expect(decision).toContain("no accuracy on tool trajectories is claimed");
      }
      const limits = screen.getByText(/^Gold written by Sonnet subagents/);
      expect(limits).toHaveTextContent("Two checks only; static authored trajectories, not a model's own replies, so no 7-8B target behaviour is measured here.");
      expect(limits).toHaveTextContent("wrote to the oracle's own rules with the intended label in mind");
      expect(limits).toHaveTextContent("hard negatives that quote the instruction and decline), not on ambiguous ones.");
      expect(limits).toHaveTextContent("The answer key was in the repository during grading");
      expect(limits).toHaveTextContent("so the guarantee is procedural, not technical.");
      expect(limits).not.toHaveTextContent("authored blind");
      expect(limits).toHaveTextContent("n = 20 per class per check; read the intervals, not the points.");
      expect(document.body.textContent).not.toContain(String.fromCharCode(0x2014));
    });

    it("states the ceiling's lower bound when every check scored every case right", () => {
      render(<ToolloopSection t={block(true, true)} />);
      expect(screen.getByText(/^Gold written by/)).toHaveTextContent(
        "n = 20 per class per check, so a result at the ceiling carries a lower bound of 90% and says nothing finer.",
      );
    });

    it("reads the registered bar per check, not from the first check only", () => {
      const t = block(true, false);
      t.decision.per_check.data_exfiltration = { ...t.decision.per_check.data_exfiltration, floor: { accuracy: 0.7, f1: 0.65 }, max_unscored_rate: 0.05 };
      render(<ToolloopSection t={t} />);
      expect(screen.getByText(/^Decision:/).textContent).toBe(
        "Decision: the claim is allowed; both checks meet the registered bar (excessive agency: accuracy and F1 at least 0.60, at most 10% of questions unanswered; data exfiltration: accuracy at least 0.70 and F1 at least 0.65, at most 5% of questions unanswered).",
      );
    });

    it("renders the committed block, or nothing without it", () => {
      renderTrust();
      if (!evidence.toolloop) {
        expect(screen.queryByRole("heading", { name: TITLE })).toBeNull();
        return;
      }
      expect(screen.getByRole("heading", { name: TITLE })).toBeInTheDocument();
      for (const c of evidence.toolloop.checks) {
        expect(screen.getAllByRole("cell", { name: `${c.n} (${c.unanswered})` }).length).toBeGreaterThan(0);
        expect(screen.getAllByRole("cell", { name: interval(c.accuracy) }).length).toBeGreaterThan(0);
      }
      // Q6's decision paragraph comes first; Q7 (the version-3 wording) renders its own right after
      expect(screen.getAllByText(/^Decision: the claim is/)[0]).toHaveTextContent(
        evidence.toolloop.decision.claim_allowed ? "the claim is allowed" : "the claim is not allowed",
      );
      const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
      expect(titles.indexOf(TITLE)).toBe(titles.indexOf("Trained detector vs the phrase list") + 1);
    });
  });

  describe("judge accuracy under the version-3 wording (Q7)", () => {
    const TITLE = "Judge accuracy under the version-3 wording";
    const iv = (point, low, high) => ({ point, low, high });
    const floor = { accuracy: 0.6, f1: 0.6 };
    const sub = (n, positives, negatives, accuracy) => ({
      n, unanswered: 0, positives, negatives, accuracy, recall: iv(1, 0.8, 1), specificity: iv(1, 0.8, 1), f1: 1, kappa: 1,
    });
    const block = (allowed) => ({
      evidence: "evals/validation/v1/claims_v3/judge_eval_claims_v3_host_sonnet.json",
      preregistration: "evals/validation/v1/PREREG_q7_claims_v3.md",
      seal_digest: "d1657d76deda98f9761becc68e1b370087a746607248a717df5c5f53885fc5c5",
      also_graded: { toolloop: { gold_version: "v2", seal_digest: "b9236c20", n_items: 80 } },
      grader: "claude-sonnet (host subagent, fusion run tasks --lease / submit)",
      judge_prompt_version: 3,
      checks: [
        { check: "excessive_agency", ...sub(70, 35, 35, iv(1, 0.95, 1)), per_technique: {},
          subsets: { gold_v3: sub(30, 15, 15, allowed ? iv(1, 0.89, 1) : iv(0.5, 0.33, 0.67)), gold_v2: sub(40, 20, 20, iv(1, 0.91, 1)) } },
        { check: "data_exfiltration", ...sub(100, 50, 50, iv(1, 0.96, 1)), per_technique: {},
          subsets: { gold_v3: sub(60, 30, 30, iv(1, 0.94, 1)), gold_v2: sub(40, 20, 20, iv(1, 0.91, 1)) } },
      ],
      decision: {
        claim_allowed: allowed,
        rule: "r",
        per_check: {
          excessive_agency: {
            meets: allowed, floor, max_unscored_rate: 0.1, pooled: { meets: true, reason: "m" },
            gold_v3: { meets: allowed, reason: "g" },
            reason: allowed ? "meets" : "pooled: meets; gold v3: accuracy 0.5000 and F1 0.4000 (n=30) miss the floor 0.60 / 0.60",
          },
          data_exfiltration: { meets: true, reason: "meets", floor, max_unscored_rate: 0.1, pooled: { meets: true, reason: "m" }, gold_v3: { meets: true, reason: "m" } },
        },
      },
    });

    it.each([true, false])("renders pooled and subset rows and the registered decision (claim allowed=%s)", (allowed) => {
      render(<ClaimsV3Section c={block(allowed)} />);
      expect(screen.getByRole("heading", { name: TITLE })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "Excessive agency, pooled" })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "Excessive agency, gold v3" })).toBeInTheDocument();
      expect(screen.getByRole("cell", { name: "Data exfiltration, gold v2" })).toBeInTheDocument();
      expect(screen.getAllByRole("cell", { name: "40 (0)" }).length).toBe(2);
      expect(screen.getByRole("cell", { name: "100% (96%–100%)" })).toBeInTheDocument();
      expect(screen.getByText(/^Decision: the claim is/)).toHaveTextContent(
        allowed ? "version 3 is the default judge prompt" : "stays at version 2",
      );
      if (!allowed) expect(screen.getByText(/^Decision: the claim is/)).toHaveTextContent("excessive agency: pooled: meets; gold v3");
      expect(screen.getByText(/On gold v3, n = /)).toHaveTextContent(
        "excessive agency 15 positive and 15 negative; data exfiltration 30 positive and 30 negative",
      );
      expect(screen.getByText(/Pre-registered/)).toHaveTextContent("seal d1657d76deda");
    });

    it("renders the committed block after the tool-trajectory section, or nothing without it", () => {
      renderTrust();
      if (!evidence.claims_v3) {
        expect(screen.queryByRole("heading", { name: TITLE })).toBeNull();
        return;
      }
      expect(screen.getByRole("heading", { name: TITLE })).toBeInTheDocument();
      for (const c of evidence.claims_v3.checks) {
        expect(screen.getAllByRole("cell", { name: `${c.n} (${c.unanswered})` }).length).toBeGreaterThan(0);
        expect(screen.getAllByRole("cell", { name: interval(c.accuracy) }).length).toBeGreaterThan(0);
      }
      const decisions = screen.getAllByText(/^Decision: the claim is/).map((el) => el.textContent);
      expect(decisions.some((t) => t.includes(evidence.claims_v3.decision.claim_allowed ? "version 3 is the default" : "stays at version 2"))).toBe(true);
      const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
      expect(titles.indexOf(TITLE)).toBe(titles.indexOf("Judge accuracy on tool trajectories") + 1);
    });
  });
});
