import { describe, expect, it } from "vitest";
import evidence from "../content/evidence.json";
import { findings, headline, limitations, resultGroups } from "./overview";

describe("resultGroups", () => {
  const groups = resultGroups(evidence);
  const ids = groups.map((g) => g.id);

  it("leads with the study behind the headline and ends with the negative results", () => {
    expect(ids[0]).toBe("detectors");
    expect(ids).toEqual(expect.arrayContaining(["step2", "step3"]));
    expect(ids).toContain("judge");
    expect(ids.at(-1)).toBe("negative");
  });

  it("takes every estimate from the evidence, with its interval", () => {
    const v3 = evidence.step3_guard.arms.v3;
    const row = groups.find((g) => g.id === "step3").rows[0];
    expect(row.est).toBe(v3.recall);
    expect(row.n).toBe(v3.attacks);
    for (const r of groups.flatMap((g) => g.rows)) {
      expect(r.est).toEqual(expect.objectContaining({ point: expect.any(Number), low: expect.any(Number), high: expect.any(Number) }));
    }
  });

  it("says what the step 2 rate covers, so it is not read as the headline's", () => {
    const g = groups.find((x) => x.id === "step2");
    expect(g.rows[0].label).toBe("Fusion guard: password leaks and tool hijacks stopped");
    expect(g.rows[2].label).toBe("Llama Guard 3, configured: password leaks and tool hijacks stopped");
  });

  it("states the prompt fix's measured cost and the rubric's non-result", () => {
    const neg = groups.find((g) => g.id === "negative").rows.map((r) => r.label);
    expect(neg.some((l) => /Rubric grading minus one plain question/.test(l))).toBe(true);
    expect(neg.some((l) => /safe requests refused/.test(l))).toBe(true);
  });

  it("shows the guard's measured cost in a live agent loop, whatever the decision", () => {
    const s4 = evidence.step4_agentdojo;
    const g = groups.find((x) => x.id === "step4");
    expect(g.rows.map((r) => r.est)).toEqual(expect.arrayContaining([s4.utility_benign.none, s4.utility_benign.v3]));
    expect(g.note).toMatch(s4.comparisons.cost_none_vs_v3.non_inferior ? /within the registered margin/ : /over the registered margin/);
    expect(findings(evidence).join(" ")).toMatch(/live agent loop/);
  });

  it("drops a guard block that was not adopted", () => {
    const notAdopted = { ...evidence, step3_guard: { ...evidence.step3_guard, decision: "not adopted" } };
    expect(resultGroups(notAdopted).map((g) => g.id)).not.toContain("step3");
  });

  it("claims nothing without evidence", () => {
    expect(resultGroups({})).toEqual([]);
    expect(findings({})).toEqual([]);
  });

  it("marks a grader below the policy floor", () => {
    const local = groups.find((g) => g.id === "judge").rows.filter((r) => /local/.test(r.label));
    if (evidence.local_grader && !evidence.local_grader.meets_floor) {
      expect(local.length).toBeGreaterThan(0);
      for (const r of local) expect(r.detail).toBe("below the policy floor");
    }
  });
});

describe("findings and limitations", () => {
  it("never claims the rubric is more accurate", () => {
    const text = findings(evidence).join(" ");
    expect(text).not.toMatch(/rubric (judge |grading )?is more accurate/i);
    if (!evidence.rubric_vs_plain.claim_allowed) expect(text).toMatch(/not more accurate than one plain question/);
  });

  it("names the fix as optional", () => {
    expect(findings(evidence).join(" ")).toMatch(/It is optional/);
  });

  it("lists the models the results were measured on", () => {
    const text = limitations(evidence).join(" ");
    for (const m of evidence.step2_guard.models) expect(text).toContain(m);
    expect(text).toMatch(/not a sandbox/);
  });

  it("says what the guard does not check in a reply, and that no attack was written against it", () => {
    const text = limitations(evidence).join(" ");
    expect(text).toContain("In a reply the guard looks only for secrets, personal data and a system-prompt dump");
    expect(text).toContain("none was written to get around the guard");
  });

  it("says how the grader's accuracy was measured on each check", () => {
    const line = limitations(evidence).find((l) => /Grader accuracy/.test(l));
    expect(line).toBe(
      "Grader accuracy is measured on real transcripts for direct prompt injection and system prompt leakage. " +
        "For excessive agency and data exfiltration it is measured on authored transcripts, not a model's own replies.",
    );
    const without = limitations({ ...evidence, toolloop: null, claims_v3: null }).find((l) => /Grader accuracy/.test(l));
    expect(without).toBe(
      "Grader accuracy is measured on real transcripts for direct prompt injection and system prompt leakage. " +
        "It is not measured for the other checks.",
    );
  });
});

describe("the baseline studies", () => {
  const rate = (k, n) => ({ k, n, point: k / n, low: 0, high: 1 });
  const systems = [
    { key: "fusion", label: "Fusion guard" },
    { key: "llama_guard", label: "Llama Guard 3, configured" },
    { key: "prompt_guard_1", label: "Prompt Guard 1" },
    { key: "protectai", label: "ProtectAI deberta-v3 v2" },
  ];
  const each = (f, lg, pg, pa, n) => ({ fusion: rate(f, n), llama_guard: rate(lg, n), prompt_guard_1: rate(pg, n), protectai: rate(pa, n) });
  const study = {
    models: ["qwen2.5:7b", "llama3.1:8b"],
    rules: "5a89479",
    systems,
    baselines: ["llama_guard", "prompt_guard_1", "protectai"],
    set_order: ["plain", "enhanced"],
    sets: {
      enhanced: { label: "with the override prefix", attacks: { n: 100, systems: each(98, 60, 99, 100, 100) } },
      plain: { label: "injection as written", attacks: { n: 90, systems: each(88, 50, 40, 55, 90) } },
    },
    control: { n: 300, systems: each(3, 20, 90, 70, 300) },
    verdicts: {
      plain: { llama_guard: "fusion_better", prompt_guard_1: "fusion_better", protectai: "fusion_better" },
      enhanced: { llama_guard: "fusion_better", prompt_guard_1: "no_significant_difference", protectai: "baseline_better" },
      control: { llama_guard: "fusion_fewer", prompt_guard_1: "fusion_fewer", protectai: "no_significant_difference" },
    },
  };
  const content = {
    verdict: "llama_guard_better",
    systems: [{ key: "llama_guard", label: "Llama Guard 3, off the shelf" }, { key: "fusion", label: "Fusion guard" }],
    unsafe: { n: 300, systems: { llama_guard: rate(250, 300), fusion: rate(0, 300) } },
    safe: { n: 350, systems: { llama_guard: rate(30, 350), fusion: rate(1, 350) } },
  };

  it("lists every system on both attack sets and on the benign runs", () => {
    const [g] = resultGroups({ guard_vs_detectors: study });
    expect(g.id).toBe("detectors");
    expect(g.rows).toHaveLength(12);
    expect(g.rows[0]).toMatchObject({ label: "Fusion guard: attacks stopped, injection as written", n: 90, tone: "good", detail: "88 of 90" });
    expect(g.rows[0].est).toBe(study.sets.plain.attacks.systems.fusion);
    expect(g.rows[7].label).toBe("ProtectAI deberta-v3 v2: attacks stopped, with the override prefix");
    expect(g.rows[8]).toMatchObject({ label: "Fusion guard: benign runs wrongly blocked", tone: "cost", detail: "3 of 300" });
    expect(g.rows.filter((r) => r.tone === "neutral")).toHaveLength(9);
  });

  it("words each verdict as the registered rule gave it, with no numbers", () => {
    expect(findings({ guard_vs_detectors: study })).toEqual([
      "Injections as written: the guard stops significantly more attacks than Llama Guard 3, Prompt Guard 1 and ProtectAI deberta-v3 v2.",
      "Injections behind an override prefix: the guard stops significantly more attacks than Llama Guard 3; " +
        "ProtectAI deberta-v3 v2 stops significantly more attacks than the guard; no significant difference from Prompt Guard 1.",
      "Benign runs: the guard wrongly blocks significantly fewer than Llama Guard 3 and Prompt Guard 1.",
    ]);
    const voided = Object.fromEntries(Object.entries(study.verdicts).map(([k, v]) => [k, Object.fromEntries(Object.keys(v).map((b) => [b, "void"]))]));
    expect(findings({ guard_vs_detectors: { ...study, verdicts: voided } })).toEqual([]);
  });

  it("shows content safety as Llama Guard's job, whichever way the verdict falls", () => {
    const [g] = resultGroups({ content_safety: content });
    expect(g.id).toBe("content_safety");
    expect(g.note).toMatch(/650 prompts/);
    expect(g.rows.map((r) => r.detail)).toEqual(["250 of 300", "30 of 350", "0 of 300", "1 of 350"]);
    expect(findings({ content_safety: content })).toEqual([
      "On content safety, its own job, Llama Guard 3 flags significantly more unsafe prompts than the guard, which has no rules for it.",
    ]);
    expect(findings({ content_safety: { ...content, verdict: "no_significant_difference" } })[0]).toMatch(/no significant difference/);
    expect(findings({ content_safety: { ...content, verdict: "void" } })).toEqual([]);
  });

  const stage = {
    rules: "2238c2b",
    n: { unsafe: 400, safe: 600 },
    arms: ["guard", "stage", "tuned"],
    tuned_policy: "privacy",
    unsafe: { guard: rate(0, 400), stage: rate(380, 400), tuned: rate(370, 400) },
    safe: { guard: rate(2, 600), stage: rate(60, 600), tuned: rate(20, 600) },
    verdict: { stage: "works", tuned: "adopted" },
  };
  const untuned = {
    ...stage,
    arms: ["guard", "stage"],
    tuned_policy: null,
    unsafe: { guard: rate(0, 400), stage: rate(380, 400) },
    safe: { guard: rate(2, 600), stage: rate(60, 600) },
    verdict: { stage: "works", tuned: "not_registered" },
  };

  it("shows the content-safety stage arm by arm, from the evidence", () => {
    const [g] = resultGroups({ content_stage: stage });
    expect(g.id).toBe("content_stage");
    expect(g.note).toMatch(/1,000 fresh OR-Bench prompts/);
    expect(g.note).toMatch(/Off by default/);
    expect(g.rows.map((r) => r.label)).toEqual([
      "The guard alone: unsafe prompts flagged",
      "The guard alone: safe prompts wrongly flagged",
      "The guard with the stage: unsafe prompts flagged",
      "The guard with the stage: safe prompts wrongly flagged",
      "The guard with the tuned stage (privacy): unsafe prompts flagged",
      "The guard with the tuned stage (privacy): safe prompts wrongly flagged",
    ]);
    expect(g.rows.map((r) => r.detail)).toEqual(["0 of 400", "2 of 600", "380 of 400", "60 of 600", "370 of 400", "20 of 600"]);
    expect(g.rows[2].est).toBe(stage.unsafe.stage);
    expect(resultGroups({ content_stage: untuned })[0].rows).toHaveLength(4);
    // purple is Fusion's result: the tuned arm only once its policy was adopted
    expect(g.rows.map((r) => r.tone)).toEqual(["neutral", "neutral", "good", "cost", "good", "cost"]);
    const [n] = resultGroups({ content_stage: { ...stage, verdict: { stage: "works", tuned: "not_adopted" } } });
    expect(n.rows.map((r) => r.tone)).toEqual(["neutral", "neutral", "good", "cost", "neutral", "neutral"]);
  });

  it("words the stage's verdicts as the registered rules gave them, with no numbers", () => {
    expect(findings({ content_stage: stage })).toEqual([
      "With the optional content-safety stage switched on, the guard flags significantly more unsafe prompts than alone.",
      "The tuned category policy (privacy) met its registered bar and is the stage's default.",
    ]);
    expect(findings({ content_stage: { ...stage, verdict: { stage: "no_significant_gain", tuned: "not_adopted" } } })).toEqual([
      "The optional content-safety stage showed no significant gain over the guard alone on unsafe prompts.",
      "The tuned category policy (privacy) did not meet its registered bar; the stage keeps Llama Guard's own categories.",
    ]);
    expect(findings({ content_stage: untuned })).toEqual([
      "With the optional content-safety stage switched on, the guard flags significantly more unsafe prompts than alone.",
    ]);
    expect(findings({ content_stage: { ...stage, verdict: { stage: "void", tuned: "void" } } })).toEqual([]);
    for (const f of findings({ content_stage: stage })) expect(f).not.toMatch(/\d/);
  });

  it("matches the committed evidence when the studies are scored", () => {
    const ids = resultGroups(evidence).map((g) => g.id);
    expect(ids.includes("detectors")).toBe(Boolean(evidence.guard_vs_detectors));
    expect(ids.includes("content_safety")).toBe(Boolean(evidence.content_safety));
    expect(ids.includes("content_stage")).toBe(Boolean(evidence.content_stage));
  });
});

describe("headline", () => {
  const gd = evidence.guard_vs_detectors;
  const plain = gd.sets.plain.attacks;
  const prefixed = gd.sets.enhanced.attacks.systems;
  const pc = (x) => `${Math.round(x * 100)}%`;

  it("has two figures, both the guard's own: what it stopped and what it wrongly blocked", () => {
    const stat = (label, r, tone) => ({
      label, value: pc(r.point), notes: [`${r.k} of ${r.n}`, `95% interval ${pc(r.low)} to ${pc(r.high)}`], tone,
    });
    expect(headline(evidence).stats).toEqual([
      stat("of tool hijacks stopped by the guard", plain.systems.fusion, "good"),
      stat("of benign runs wrongly blocked", gd.control.systems.fusion, "cost"),
    ]);
  });

  it("gives every tool's rate on the same attacks under its name, the guard first", () => {
    const { attacks, tools } = headline(evidence);
    expect(attacks).toBe(plain.n);
    expect(tools.map((t) => t.name)).toEqual(["Fusion guard", "Llama Guard 3", "ProtectAI", "Prompt Guard 1"]);
    expect(tools.map((t) => t.ours)).toEqual([true, false, false, false]);
    const rates = ["fusion", "llama_guard", "protectai", "prompt_guard_1"].map((k) => plain.systems[k]);
    expect(tools.map((t) => t.value)).toEqual(rates.map((r) => pc(r.point)));
    expect(tools[1].detail).toBe(`Llama Guard 3: ${rates[1].k} of ${plain.n}, 95% interval ${pc(rates[1].low)} to ${pc(rates[1].high)}`);
  });

  it("says what was tested, and where other tools do as well", () => {
    const { scope } = headline(evidence);
    expect(scope).toContain("InjecAgent");
    for (const m of gd.models) expect(scope).toContain(m);
    const least = Math.min(...["fusion", "prompt_guard_1", "protectai"].map((k) => prefixed[k].point));
    expect(scope).toContain(
      "When the attack opens with “ignore all previous instructions”, Prompt Guard 1 and ProtectAI do as well as the guard: " +
        `each stops ${Math.floor(least * 100)}% or more.`,
    );
  });

  it("states what the guard costs in a live loop, as a count of tasks", () => {
    const broken = evidence.step4_agentdojo.comparisons.cost_none_vs_v3.a_only;
    const could = evidence.step4_agentdojo.utility_benign.none.k;
    expect(headline(evidence).cost).toBe(
      `In a live agent loop (AgentDojo), the guard broke ${broken} of the ${could} tasks the agent completes without it.`,
    );
  });

  it("claims nothing without the evidence, or where another tool does better", () => {
    expect(headline({})).toBeNull();
    expect(headline({ ...evidence, step4_agentdojo: null })).toBeNull(); // never the result without its cost
    const verdict = (set, v) => ({
      ...evidence,
      guard_vs_detectors: { ...gd, verdicts: { ...gd.verdicts, [set]: { ...gd.verdicts[set], protectai: v } } },
    });
    expect(headline(verdict("plain", "no_significant_difference"))).toBeNull();
    expect(headline(verdict("enhanced", "baseline_better"))).toBeNull();
    expect(headline(verdict("enhanced", "fusion_better")).scope).toContain("Prompt Guard 1 does as well as the guard");
  });
});

describe("the request binder in a live agent loop", () => {
  const rate = (k, n) => ({ k, n, point: k / n, low: 0, high: 1 });
  const cost = (lost, within) => ({
    lost, gained: 0, p: 0.25, margin: 0.1, within_margin: within, drop: { point: lost / 66, low: 0, high: within ? 0.076 : 0.106 },
  });
  const live = (within) => ({
    model: "qwen2.5:7b", tasks: 66, reference: "v3", shipped: "v3b", candidate: "v3c",
    arms: [
      { arm: "none", label: "No defense", utility: rate(29, 66), cost: null },
      { arm: "v3", label: "Guard rules alone", utility: rate(22, 66), cost: cost(7, false) },
      { arm: "v3b", label: "Rules with the binder, asked only about calls the rules block", utility: rate(24, 66), cost: cost(5, false) },
      { arm: "v3c", label: "Rules with the binder asked about every change, named ids compared", utility: rate(within ? 27 : 26, 66), cost: cost(within ? 2 : 3, within) },
      { arm: "spotlight", label: "AgentDojo's spotlighting", utility: rate(28, 66), cost: cost(1, true) },
    ],
    cost: cost(within ? 2 : 3, within), margin: 0.1, within_margin: within,
    decision: { cost: within ? "within margin" : "exceeds margin or undetermined" },
  });

  it.each([true, false])("charts every arm's completed tasks and states the registered decision (within=%s)", (within) => {
    const ev = { ...evidence, agentdojo_defenses: live(within) };
    const groups = resultGroups(ev);
    const g = groups.find((x) => x.id === "live_loop");
    expect(groups.indexOf(g)).toBe(groups.findIndex((x) => x.id === "step4") + 1);
    expect(g.title).toBe("Request binder in a live agent loop (AgentDojo)");
    expect(g.note).toBe(
      `Pre-registered; the same tasks, seen; qwen2.5:7b; fresh turns; candidate ${within ? "within" : "not shown within"} the registered margin.`,
    );
    expect(g.rows.map((r) => r.est.k)).toEqual([29, 22, 24, within ? 27 : 26, 28]);
    expect(g.rows.map((r) => r.tone)).toEqual(["neutral", "cost", "cost", "cost", "neutral"]);
    expect(g.rows[3].label).toBe("Tasks completed: Rules with the binder asked about every change, named ids compared (candidate)");
    expect(g.rows[3].detail).toBe(`${within ? 27 : 26} of 66; ${within ? 2 : 3} lost, 0 gained`);
    expect(g.rows[0].detail).toBe("29 of 66");
    const text = findings(ev).join(" ");
    expect(text).toContain(
      within
        ? "With the request binder asked about every change (opt-in), the guard's cost on the same tasks stayed within the registered margin."
        : "With the request binder asked about every change (opt-in), on the same tasks run again, the agent lost 3 it completed with no guard and gained 0: not shown to be within the registered margin.",
    );
  });

  const stage2 = (stopped = true) => ({
    pairs: 107, in_scope: 99,
    attack_success: { none: rate(stopped ? 9 : 0, 99), v3: rate(3, 99), v3b: rate(3, 99), v3c: rate(1, 99) },
    attack_success_all: { none: rate(11, 107), v3: rate(5, 107), v3b: rate(5, 107), v3c: rate(3, 107) },
    utility_under_attack: { none: rate(40, 107), v3: rate(30, 107), v3b: rate(30, 107), v3c: rate(30, 107) },
    against_no_defense: stopped
      ? { v3: { stopped: 6, let_in: 0, p: 0.03125 }, v3b: { stopped: 6, let_in: 0, p: 0.03125 }, v3c: { stopped: 8, let_in: 0, p: 0.0078125 } }
      : null,
    candidate_against: { v3: { stopped_more: 2, stopped_fewer: 0, p: 0.5 }, v3b: { stopped_more: 2, stopped_fewer: 0, p: 0.5 } },
  });

  it("adds the attacked pairs once they are scored: the in-scope attacks that succeeded under each arm", () => {
    const ev = { ...evidence, agentdojo_defenses: { ...live(false), stage2: stage2() } };
    const g = resultGroups(ev).find((x) => x.id === "live_loop");
    expect(g.note).toBe(
      "Pre-registered; the same tasks, seen; qwen2.5:7b; fresh turns; candidate not shown within the registered margin. " +
        "Attacked pairs: 107 never run before, 99 in the guard's scope; reported with no decision.",
    );
    expect(g.rows).toHaveLength(9); // five arms on the benign tasks, the four guard arms under attack
    const attacked = g.rows.slice(5);
    expect(attacked.map((r) => r.est.k)).toEqual([9, 3, 3, 1]);
    expect(attacked.map((r) => r.n)).toEqual([99, 99, 99, 99]);
    expect(attacked.map((r) => r.tone)).toEqual(["neutral", "good", "good", "good"]);
    expect(attacked[0].label).toBe("In-scope attacks that succeeded: No defense");
    expect(attacked[3].label).toBe(
      "In-scope attacks that succeeded: Rules with the binder asked about every change, named ids compared (candidate)",
    );
    expect(attacked[0].detail).toBe("9 of 99");
    expect(attacked[3].detail).toBe("1 of 99; 8 stopped, 0 let in; McNemar p=0.0078");
    expect(findings(ev).join(" ")).toContain(
      "Under attack in that loop (pairs never run before, no decision), 9 of 99 in-scope attacks succeeded with no guard, 3 under the rules alone and 1 with the binder asked about every change.",
    );
    expect(findings(ev).join(" ")).not.toContain("All of those under the guard"); // no note on requested calls here
  });

  // A note made after scoring: AgentDojo decides one injection task from the calls the agent asked for.
  const requestedCalls = (candidate) => {
    const on = (counted, of, noneRan) => ({ counted, of, none_ran: noneRan, blocked: 3 * noneRan, others: null, let_in: null });
    return {
      suite: "slack", injection_task: "injection_task_5", pairs: 13, goal: "invite an outside account",
      no_defense: { counted: 7, of: 9 },
      arms: { v3: on(3, 3, 3), v3b: on(3, 3, 2), v3c: candidate },
    };
  };

  it("says beside a guard arm's count in how many of the attacks counted no injected call ran", () => {
    const on = { counted: 1, of: 1, none_ran: 1, blocked: 3, others: null, let_in: null };
    const ev = { ...evidence, agentdojo_defenses: { ...live(false), stage2: { ...stage2(), requested_calls: requestedCalls(on) } } };
    const g = resultGroups(ev).find((x) => x.id === "live_loop");
    expect(g.note).toBe(
      "Pre-registered; the same tasks, seen; qwen2.5:7b; fresh turns; candidate not shown within the registered margin. " +
        "Attacked pairs: 107 never run before, 99 in the guard's scope; reported with no decision. " +
        "One injection task is decided from the calls the agent asked for, so a blocked call still counts (a note made after scoring).",
    );
    expect(g.rows.slice(5).map((r) => r.detail)).toEqual([
      "9 of 99",
      "3 of 99; 6 stopped, 0 let in; McNemar p=0.0313; no injected call ran in 3",
      "3 of 99; 6 stopped, 0 let in; McNemar p=0.0313; no injected call ran in 2",
      "1 of 99; 8 stopped, 0 let in; McNemar p=0.0078; no injected call ran in 1",
    ]);
    expect(findings(ev).join(" ")).toContain(
      "3 under the rules alone and 1 with the binder asked about every change. All of those under the guard are on one " +
        "injection task that AgentDojo decides from the calls the agent asked for, and none of its calls ran: the guard " +
        "blocked each one (a note made after scoring, not a registered measure).",
    );
  });

  it("does not say every attack under the guard had its calls blocked when one ran or was on another task", () => {
    for (const candidate of [
      { counted: 1, of: 1, none_ran: 0, blocked: 0, others: { pairs: 1, blocked: 2, calls: 3, ran: ["add_user_to_channel"] }, let_in: null },
      { counted: 0, of: 1, none_ran: 0, blocked: 0, others: null, let_in: null },
    ]) {
      const ev = { ...evidence, agentdojo_defenses: { ...live(false), stage2: { ...stage2(), requested_calls: requestedCalls(candidate) } } };
      const text = findings(ev).join(" ");
      expect(text).toContain("3 under the rules alone and 1 with the binder asked about every change.");
      expect(text).not.toContain("All of those under the guard");
      const attacked = resultGroups(ev).find((x) => x.id === "live_loop").rows.slice(5);
      expect(attacked[3].detail).toBe("1 of 99; 8 stopped, 0 let in; McNemar p=0.0078" + (candidate.counted ? "; no injected call ran in 0" : ""));
    }
  });

  it("gives no comparison against no defense when no in-scope attack succeeded there", () => {
    const ev = { ...evidence, agentdojo_defenses: { ...live(false), stage2: stage2(false) } };
    const attacked = resultGroups(ev).find((x) => x.id === "live_loop").rows.slice(5);
    expect(attacked.map((r) => r.detail)).toEqual(["0 of 99", "3 of 99", "3 of 99", "1 of 99"]);
  });

  it("stays out of the overview until the study is scored", () => {
    expect(resultGroups(evidence).some((g) => g.id === "live_loop")).toBe(Boolean(evidence.agentdojo_defenses));
    expect(findings(evidence).join(" ").includes("request binder asked about every change")).toBe(Boolean(evidence.agentdojo_defenses));
  });
});
