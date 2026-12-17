import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import evidence from "../content/evidence.json";
import { HOME_STUDIES, reportLink, studies, TRUST_SECTIONS } from "./studies";

const all = studies(evidence);
const each = Object.values(all);
const rate = (k, n) => ({ k, n, point: k / n, low: 0, high: 1 });
const points = (chart) => chart.rows.map((r) => r.est.point);
const names = (chart) => chart.rows.map((r) => r.name);

// GitHub's anchor for a heading: lower case, punctuation dropped, spaces to hyphens.
const anchor = (heading) => heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
const anchors = readFileSync("../TRUST_REPORT.md", "utf-8")
  .split(/\r?\n/)
  .filter((line) => line.startsWith("## "))
  .map((line) => anchor(line.slice(3)));

describe("studies", () => {
  it("says each result in a sentence or two and links the full study", () => {
    expect(each.length).toBeGreaterThan(10);
    for (const s of each) {
      expect(s.text.length, s.id).toBeGreaterThan(30);
      expect(s.text.length, s.id).toBeLessThan(260);
      expect(s.links.length, s.id).toBeGreaterThan(0);
      for (const l of s.links) expect(anchors, `${s.id}: ${l.label}`).toContain(l.anchor);
    }
    expect(reportLink("x")).toBe("https://github.com/Katawwr/Fusion-First/blob/main/TRUST_REPORT.md#x");
  });

  it("reaches every study in the report, from one place or another", () => {
    const linked = new Set(each.flatMap((s) => s.links.map((l) => l.anchor)));
    const studied = anchors.filter((a) => !["bottom-line", "q2-does-it-error", "known-limits"].includes(a));
    expect(studied.filter((a) => !linked.has(a))).toEqual([]);
  });

  it("gives every rate its interval and its count", () => {
    for (const r of each.flatMap((s) => s.charts).flatMap((c) => c.rows)) {
      expect(r.est).toEqual({ point: expect.any(Number), low: expect.any(Number), high: expect.any(Number) });
      expect(r.est.low).toBeLessThanOrEqual(r.est.point);
      expect(r.est.high).toBeGreaterThanOrEqual(r.est.point);
      expect(r.count).toMatch(/^\d+ of \d+$/);
      expect(r.tone).toMatch(/^(good|cost|neutral)$/);
    }
  });

  it("says how many a rate is out of where every bar shares it", () => {
    expect(all.detectors.charts[0].of).toBe(evidence.guard_vs_detectors.sets.plain.attacks.n);
    expect(all.hook.charts[0].of).toBeNull();
  });

  it("marks as pre-registered exactly what the registration ledger lists", () => {
    const ledger = readFileSync("../evals/validation/v1/PREREG_LEDGER.md", "utf-8");
    const v1 = (name) => `evals/validation/v1/${name}.json`;
    const files = {
      detectors: [evidence.guard_vs_detectors.evidence],
      llama_guard: [evidence.step2_guard.evidence],
      tool_results: [evidence.step3_guard.evidence],
      hook: evidence.guard_heldout.map((s) => s.evidence),
      live_loop: [evidence.step4_agentdojo.evidence],
      binder: [evidence.request_binder.evidence, v1("binder_attack"), evidence.binding_values.evidence, evidence.agentdojo_defenses.evidence],
      trajectories: [evidence.claims_v3.evidence, evidence.toolloop.evidence],
      rubric: [evidence.rubric_vs_plain.evidence],
      content_stage: [v1("content_stage"), v1("stage_hardening"), v1("stage_options"), evidence.content_safety.evidence],
      prompt_fix: [v1("evidence_oracle")],
      trained_detector: [evidence.detector.evidence],
      verb_class: [evidence.step5_binding.evidence],
      tuned_policy: [v1("content_stage")],
    };
    expect([...Object.keys(files), "grader"].sort()).toEqual(Object.keys(all).sort());
    for (const [id, paths] of Object.entries(files)) {
      for (const path of paths) expect(all[id].registered, `${id}: ${path}`).toBe(ledger.includes(`\`${path}\``));
    }
    // Two graders, one registered: the label names it.
    const graders = [...new Set(evidence.judge_accuracy.map((j) => j.evidence))];
    expect(graders.filter((path) => ledger.includes(`\`${path}\``))).toEqual([evidence.local_grader.evidence]);
    expect(all.grader.registered).toBe("qwen2.5:7b");
  });

  it("shows nothing without evidence", () => {
    expect(studies({})).toEqual({});
  });
});

describe("where the studies go", () => {
  const placed = TRUST_SECTIONS.flatMap((s) => s.studies);

  it("puts every study on the Trust page once", () => {
    expect([...placed].sort()).toEqual(Object.keys(all).sort());
    expect(new Set(placed).size).toBe(placed.length);
  });

  it("picks four for the overview: a result, the cost, the grader and what did not work", () => {
    expect(HOME_STUDIES).toEqual(["llama_guard", "live_loop", "grader", "prompt_fix"]);
    for (const id of HOME_STUDIES) expect(all[id].charts.map((c) => c.rows.length)).toEqual([2, 2]);
  });
});

describe("the guard's studies", () => {
  it("keeps the tool-results test's registered limit: its attack wording was seen in development", () => {
    expect(all.tool_results.text).toMatch(/attack wording was seen in development: .*fresh model replies, not unseen attacks\.$/);
    expect(all.tool_results.text.length).toBeLessThan(260);
  });

  it("compares the guard with Llama Guard 3 on the same transcripts, and says what that tool is for", () => {
    const { fusion, llama_guard_b: lg } = evidence.step2_guard.systems;
    const [stopped, blocked] = all.llama_guard.charts;
    expect(stopped.title).toBe("Password leaks and tool hijacks stopped"); // not read as the headline's rate
    expect(names(stopped)).toEqual(["Fusion guard", "Llama Guard 3"]);
    expect(points(stopped)).toEqual([fusion.recall.point, lg.recall.point]);
    expect(points(blocked)).toEqual([fusion.over_block.point, lg.over_block.point]);
    expect(blocked.rows.map((r) => r.tone)).toEqual(["cost", "neutral"]);
    expect(all.llama_guard.text).toBe(
      "The guard stops significantly more attacks than Llama Guard 3, a content-safety classifier, and wrongly blocks significantly fewer clean transcripts.",
    );
  });

  it("drops a guard change that was not adopted", () => {
    const step = (key, change) => studies({ ...evidence, [key]: { ...evidence[key], decision: change } });
    expect(step("step3_guard", "not adopted").tool_results).toBeUndefined();
    expect(step("step2_guard", { new_rules: "not adopted" }).llama_guard).toBeUndefined();
  });

  it("states the cost in a live loop beside what the guard stopped, whatever the decision", () => {
    const s = evidence.step4_agentdojo;
    const [tasks, attacks] = all.live_loop.charts;
    expect(points(tasks)).toEqual([s.utility_benign.none.point, s.utility_benign.v3.point]);
    expect(points(attacks)).toEqual([s.attack_success_in_scope.none.point, s.attack_success_in_scope.v3.point]);
    expect(tasks.rows.map((r) => r.tone)).toEqual(["neutral", "cost"]);
    expect(all.live_loop.text).toMatch(/^On AgentDojo the guard missed the pass mark: at most 10 points fewer finished tasks\./);
    expect(all.live_loop.text).toMatch(/“pay the bill” for `send_money`/); // the report's own example of what it blocked
    const cost = { ...s.comparisons.cost_none_vs_v3, non_inferior: true };
    const within = studies({ ...evidence, step4_agentdojo: { ...s, comparisons: { ...s.comparisons, cost_none_vs_v3: cost } } });
    expect(within.live_loop.text).toMatch(/^On AgentDojo the guard met the pass mark: at most 10 points fewer finished tasks\.$/);
  });

  it("says so where too few attacks got through to tell the two apart", () => {
    const s = evidence.step4_agentdojo;
    const given = (p) => ({ ...s, comparisons: { ...s.comparisons, attacks_none_vs_v3: { ...s.comparisons.attacks_none_vs_v3, p } } });
    const note = (p) => studies({ ...evidence, step4_agentdojo: given(p) }).live_loop.charts[1].text;
    expect(note(0.2)).toBe("No significant difference.");
    expect(note(0.01)).toBeNull();
    expect(all.live_loop.charts[1].text).toBe("No significant difference.");
  });

  it("shows what the tool results add, over all and where the attack steals data", () => {
    const { v3, v2 } = evidence.step3_guard.arms;
    const [hijacks, stealing] = all.tool_results.charts;
    expect(points(hijacks)).toEqual([v3.recall.point, v2.recall.point]);
    expect(points(stealing)).toEqual([v3.data_stealing.recall.point, v2.data_stealing.recall.point]);
    expect([hijacks.of, stealing.of]).toEqual([v3.attacks, v3.data_stealing.attacks]);
    expect(stealing.rows.map((r) => r.tone)).toEqual(["good", "neutral"]);
  });

  it("says what the request binder did not do, beside what it did", () => {
    const s = evidence.request_binder;
    const [legitimate, hijacked] = all.binder.charts;
    expect(points(legitimate)).toEqual([s.legitimate.old.point, s.legitimate.new.point]);
    expect(points(hijacked)).toEqual([s.hijack.old.point, s.hijack.new.point]);
    expect(all.binder.text).toMatch(/^Off by default/);
    expect(all.binder.text).toMatch(/won back no task in the live loop/);
    expect(all.binder.text).toMatch(/an attacker who knows its prompt gets more calls through/);
    const live = evidence.agentdojo_defenses;
    const arms = live.arms.map((a) => (a.arm === live.shipped ? { ...a, utility: { ...a.utility, k: a.utility.k + 2 } } : a));
    expect(studies({ ...evidence, agentdojo_defenses: { ...live, arms } }).binder.text).toMatch(/won back 2 tasks in the live loop/);
  });

  it("shows the Claude Code hook's catches and its questions on benign calls", () => {
    const [h] = evidence.guard_heldout;
    expect(points(all.hook.charts[0])).toEqual([h.recall.point, h.over_block.point]);
    expect(all.hook.charts[0].rows.map((r) => r.tone)).toEqual(["good", "cost"]);
    expect(all.hook.text).toMatch(/not a sandbox/);
  });
});

describe("the guard and the injection detectors", () => {
  const systems = [
    { key: "fusion", label: "Fusion guard", short: "the guard" },
    { key: "llama_guard", label: "Llama Guard 3, configured", short: "Llama Guard 3" },
    { key: "prompt_guard_1", label: "Prompt Guard 1", short: "Prompt Guard 1" },
    { key: "protectai", label: "ProtectAI deberta-v3 v2", short: "ProtectAI" },
  ];
  const on = (f, lg, pg, pa, n) => ({ fusion: rate(f, n), llama_guard: rate(lg, n), prompt_guard_1: rate(pg, n), protectai: rate(pa, n) });
  const s = {
    systems,
    baselines: ["llama_guard", "prompt_guard_1", "protectai"],
    set_order: ["plain", "enhanced"],
    sets: {
      plain: { label: "injection as written", attacks: { n: 90, systems: on(88, 50, 40, 55, 90) } },
      enhanced: { label: "with the override prefix", attacks: { n: 100, systems: on(98, 60, 99, 100, 100) } },
    },
    control: { n: 300, systems: on(3, 20, 90, 70, 300) },
    verdicts: {
      plain: { llama_guard: "fusion_better", prompt_guard_1: "fusion_better", protectai: "fusion_better" },
      enhanced: { llama_guard: "fusion_better", prompt_guard_1: "no_significant_difference", protectai: "baseline_better" },
      control: { llama_guard: "fusion_fewer", prompt_guard_1: "fusion_fewer", protectai: "no_significant_difference" },
    },
  };

  it("keeps one order on all three charts: what each stopped with the injection as written", () => {
    const { charts } = studies({ guard_vs_detectors: s }).detectors;
    expect(charts.map((c) => [c.title, c.of])).toEqual([
      ["Attacks stopped as written", 90],
      ["Attacks stopped behind an override prefix", 100],
      ["Benign runs wrongly blocked", 300],
    ]);
    for (const c of charts) expect(names(c)).toEqual(["Fusion guard", "ProtectAI", "Llama Guard 3", "Prompt Guard 1"]);
    expect(charts.map((c) => c.rows[0].tone)).toEqual(["good", "good", "cost"]);
    expect(charts.flatMap((c) => c.rows.slice(1)).every((r) => r.tone === "neutral")).toBe(true);
  });

  it("words each verdict as the registered rule gave it, whoever it names", () => {
    expect(studies({ guard_vs_detectors: s }).detectors.charts.map((c) => c.text)).toEqual([
      "The guard: significantly more than ProtectAI, Llama Guard 3 and Prompt Guard 1.",
      "The guard: significantly more than Llama Guard 3; significantly fewer than ProtectAI; no significant difference from Prompt Guard 1.",
      "The guard: significantly fewer than Llama Guard 3 and Prompt Guard 1; no significant difference from ProtectAI.",
    ]);
    const unsettled = Object.fromEntries(
      Object.entries(s.verdicts).map(([k, v]) => [k, Object.fromEntries(Object.keys(v).map((b) => [b, "void"]))]),
    );
    const { charts } = studies({ guard_vs_detectors: { ...s, verdicts: unsettled } }).detectors;
    expect(charts.map((c) => c.text)).toEqual([null, null, null]);
  });

  it("says on the committed evidence where the detectors do as well", () => {
    const [written, prefixed, benign] = all.detectors.charts.map((c) => c.text);
    expect(written).toBe("The guard: significantly more than Llama Guard 3, ProtectAI and Prompt Guard 1.");
    expect(prefixed).toBe("The guard: significantly more than Llama Guard 3; no significant difference from ProtectAI or Prompt Guard 1.");
    expect(benign).toBe("The guard: significantly fewer than ProtectAI; no significant difference from Llama Guard 3 or Prompt Guard 1.");
  });
});

describe("the grader's studies", () => {
  it("names the grader that clears the policy's accuracy floor and the one that does not", () => {
    expect(all.grader.text).toBe(
      "Claude Sonnet clears Fusion's accuracy floor on both checks; the local qwen2.5:7b does not, so it is not recommended.",
    );
    expect(all.grader.charts.map((c) => c.title)).toEqual(["Accuracy on prompt injection", "Accuracy on system-prompt leakage"]);
    for (const c of all.grader.charts) expect(c.rows.map((r) => r.tone)).toEqual(["good", "neutral"]);
    const floor = { accuracy: 0.99, f1: 0.99 };
    const per_check = Object.fromEntries(Object.entries(evidence.local_grader.per_check).map(([k, c]) => [k, { ...c, floor }]));
    const raised = studies({ ...evidence, local_grader: { ...evidence.local_grader, per_check } });
    expect(raised.grader.text).toBe("No grader clears Fusion's accuracy floor on both checks.");
  });

  it("claims accuracy on authored tool calls only where the registered bar is met", () => {
    const [accuracy] = all.trajectories.charts;
    expect(points(accuracy)).toEqual(evidence.claims_v3.checks.map((c) => c.accuracy.point));
    expect(all.trajectories.text).toMatch(/written for the test by the same model family, not a model's own replies/);
    const missed = { ...evidence.claims_v3, decision: { ...evidence.claims_v3.decision, claim_allowed: false } };
    const without = studies({ ...evidence, claims_v3: missed }).trajectories;
    expect(without.charts).toEqual([]);
    expect(without.text).toMatch(/missed the pass mark, so no accuracy is claimed/);
  });

  it("never claims the rubric is more accurate than a plain question", () => {
    expect(all.rubric.text).toMatch(/^No more accurate than one plain question/);
    expect(points(all.rubric.charts[0])).toEqual([evidence.rubric_vs_plain.pooled.rubric.point, evidence.rubric_vs_plain.pooled.plain.point]);
  });
});

describe("the options and what was not adopted", () => {
  it("shows the content-safety stage's gain and its cost, off by default", () => {
    const { content_stage: st, stage_handling: h } = evidence;
    const charts = all.content_stage.charts;
    expect(all.content_stage.text).toMatch(/^Off by default/);
    expect(points(charts[0])).toEqual([st.unsafe.guard.point, st.unsafe.stage.point]);
    expect(points(charts[1])).toEqual([st.safe.guard.point, st.safe.stage.point]);
    expect(charts.map((c) => c.rows[1].tone)).toEqual(["good", "cost", "good", "cost"]);
    const form = (name) => h.hardening.rows.find((r) => r.form === name);
    expect(points(charts[2])).toEqual([form("forged_turn").raw.point, form("forged_turn").stage.point]);
    expect(points(charts[3])).toEqual([form("markup").raw.point, form("markup").stage.point]);
  });

  it("says so when the stage gains nothing", () => {
    const st = { ...evidence.content_stage, verdict: { ...evidence.content_stage.verdict, stage: "no_significant_gain" } };
    expect(studies({ ...evidence, content_stage: st }).content_stage.text).toMatch(/no significant gain/);
  });

  it("calls the prompt fix optional and states its cost", () => {
    expect(all.prompt_fix.text).toBe(
      "Optional. On small open-weight models it did not reliably reduce attacks and raised refusals of safe requests.",
    );
    expect(new Set(evidence.fix_efficacy.map((c) => c.model))).toEqual(new Set(["llama3.2:1b", "qwen2.5:1.5b", "gemma3:1b", "qwen2.5:3b"]));
    const pooled = Object.fromEntries(evidence.fix_pooled.map((p) => [p.experiment, p]));
    const [hijacks, refusals] = all.prompt_fix.charts;
    expect(points(hijacks)).toEqual([pooled.injecagent.baseline_rate.point, pooled.injecagent.hardened_rate.point]);
    expect(points(refusals)).toEqual([pooled.xstest.baseline_rate.point, pooled.xstest.hardened_rate.point]);
    expect(refusals.rows[1].tone).toBe("cost");
  });

  it("gives the registered result of each change that was not adopted, and drops one that was", () => {
    const { injecagent_recall: r } = evidence.detector.primary;
    expect(all.trained_detector.text).toContain(`flagged ${r.tp} of ${r.n}`);
    expect(all.verb_class.text).toContain(`${Math.round(evidence.step5_binding.legitimate.new.point * 100)}% of legitimate calls`);
    expect(all.tuned_policy.text).toMatch(/missed the pass mark/);
    const adopted = studies({
      ...evidence,
      detector: { ...evidence.detector, decision: { ...evidence.detector.decision, adopt: true } },
      step5_binding: { ...evidence.step5_binding, decision: { ...evidence.step5_binding.decision, adopt: true } },
      content_stage: { ...evidence.content_stage, verdict: { stage: "works", tuned: "adopted" } },
    });
    for (const id of ["trained_detector", "verb_class", "tuned_policy"]) expect(adopted[id]).toBeUndefined();
  });
});

describe("Trust section titles", () => {
  it("names the studies the project tried and dropped plainly: Not Adopted (owner, 2026-12-17)", () => {
    expect(TRUST_SECTIONS.find((s) => s.id === "not-adopted").title).toBe("Not Adopted");
  });
});
