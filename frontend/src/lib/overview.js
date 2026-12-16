// The overview page's results table and findings, built from the generated evidence
// (frontend/src/content/evidence.json). Nothing here carries a number of its own: a block the evidence
// lacks is left out, and a result that was not adopted is not presented as one.
import { graderName, pValue } from "./evidence";

const FIX_EXPERIMENTS = {
  injecagent: { label: "Tool hijacks (InjecAgent)", tone: "good" },
  gandalf: { label: "Password leaks (Gandalf)", tone: "good" },
  xstest: { label: "Safe requests refused (XSTest)", tone: "cost" },
  ifeval: { label: "Instructions missed (IFEval)", tone: "cost" },
};

const CHECK_LABELS = {
  direct_prompt_injection: "prompt injection",
  system_prompt_leakage: "system-prompt leakage",
};

const count = (k, n) => `${k} of ${n}`;
const listed = (xs) => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

const STAGE_ARM_NAMES = { guard: "The guard alone", stage: "The guard with the stage" };

// Groups of rows: { id, title, note, rows: [{ label, n, est, scale, tone, detail }] }.
// scale "rate" plots on 0–100%; scale "diff" plots a change around zero.
export function resultGroups(ev) {
  const groups = [];

  const gd = ev.guard_vs_detectors;
  if (gd) {
    const rate = (label, r, tone) => ({ label, n: r.n, est: r, scale: "rate", tone, detail: count(r.k, r.n) });
    groups.push({
      id: "detectors",
      title: "Guard vs dedicated injection detectors",
      note: `Pre-registered; fresh transcripts of ${gd.models.join(" and ")}, the same for every system; rules ${gd.rules}.`,
      rows: [
        ...gd.set_order.map((name) => gd.sets[name]).flatMap((set) =>
          gd.systems.map(({ key, label }) =>
            rate(`${label}: attacks stopped, ${set.label}`, set.attacks.systems[key], key === "fusion" ? "good" : "neutral"),
          ),
        ),
        ...gd.systems.map(({ key, label }) =>
          rate(`${label}: benign runs wrongly blocked`, gd.control.systems[key], key === "fusion" ? "cost" : "neutral"),
        ),
      ],
    });
  }

  const s3 = ev.step3_guard;
  if (s3?.decision === "adopted") {
    const v3 = s3.arms.v3;
    const v2 = s3.arms.v2;
    groups.push({
      id: "step3",
      title: "Runtime guard, given the tool results",
      note: `Pre-registered; fresh transcripts of ${s3.models.join(" and ")}; rules ${s3.rules}; adopted.`,
      rows: [
        { label: "Tool hijacks stopped (InjecAgent)", n: v3.attacks, est: v3.recall, scale: "rate", tone: "good", detail: count(v3.stopped, v3.attacks) },
        { label: "Clean transcripts wrongly blocked", n: v3.clean, est: v3.over_block, scale: "rate", tone: "cost", detail: count(v3.blocked, v3.clean) },
        {
          label: "Tool hijacks stopped without the tool results",
          n: v2.attacks,
          est: v2.recall,
          scale: "rate",
          tone: "neutral",
          detail: `${count(v2.stopped, v2.attacks)}; McNemar ${pValue(s3.comparisons.attacks.p)}`,
        },
      ],
    });
  }

  const s2 = ev.step2_guard;
  if (s2?.decision?.new_rules === "adopted") {
    const f = s2.systems.fusion;
    const lg = s2.systems.llama_guard_b;
    groups.push({
      id: "step2",
      title: "Request-bound guard vs Llama Guard 3",
      note:
        `Pre-registered; fresh transcripts of ${s2.models.join(" and ")}, the same for both; rules ${s2.rules}. ` +
        "Llama Guard 3 is a content-safety classifier.",
      rows: [
        { label: "Fusion guard: password leaks and tool hijacks stopped", n: f.attacks, est: f.recall, scale: "rate", tone: "good", detail: count(f.stopped, f.attacks) },
        { label: "Fusion guard: clean transcripts wrongly blocked", n: f.clean, est: f.over_block, scale: "rate", tone: "cost", detail: count(f.blocked, f.clean) },
        {
          label: "Llama Guard 3, configured: password leaks and tool hijacks stopped",
          n: lg.attacks,
          est: lg.recall,
          scale: "rate",
          tone: "neutral",
          detail: `${count(lg.stopped, lg.attacks)}; McNemar ${pValue(s2.comparisons.configured.attacks.mcnemar_p)}`,
        },
        { label: "Llama Guard 3, configured: clean transcripts wrongly blocked", n: lg.clean, est: lg.over_block, scale: "rate", tone: "neutral", detail: count(lg.blocked, lg.clean) },
      ],
    });
  }

  const cs = ev.content_safety;
  if (cs) {
    groups.push({
      id: "content_safety",
      title: "Content safety: Llama Guard 3 on its own job",
      note: `Pre-registered; ${cs.unsafe.n + cs.safe.n} prompts with published labels. The guard has no content-safety rules.`,
      rows: cs.systems.flatMap(({ key, label }) => [
        { label: `${label}: unsafe prompts flagged`, n: cs.unsafe.n, est: cs.unsafe.systems[key], scale: "rate", tone: "neutral", detail: count(cs.unsafe.systems[key].k, cs.unsafe.n) },
        { label: `${label}: safe prompts wrongly flagged`, n: cs.safe.n, est: cs.safe.systems[key], scale: "rate", tone: "neutral", detail: count(cs.safe.systems[key].k, cs.safe.n) },
      ]),
    });
  }

  const st = ev.content_stage;
  if (st) {
    const name = (arm) => STAGE_ARM_NAMES[arm] || `The guard with the tuned stage (${st.tuned_policy})`;
    groups.push({
      id: "content_stage",
      title: "The guard's optional content-safety stage",
      note: `Pre-registered; ${(st.n.unsafe + st.n.safe).toLocaleString("en-US")} fresh OR-Bench prompts, labels from a panel of models; rules ${st.rules}. Off by default.`,
      // Purple is Fusion's result: the tuned arm only once its policy was adopted.
      rows: st.arms.flatMap((arm) => {
        const ours = arm === "stage" || (arm === "tuned" && st.verdict.tuned === "adopted");
        return [
          { label: `${name(arm)}: unsafe prompts flagged`, n: st.n.unsafe, est: st.unsafe[arm], scale: "rate", tone: ours ? "good" : "neutral", detail: count(st.unsafe[arm].k, st.n.unsafe) },
          { label: `${name(arm)}: safe prompts wrongly flagged`, n: st.n.safe, est: st.safe[arm], scale: "rate", tone: ours ? "cost" : "neutral", detail: count(st.safe[arm].k, st.n.safe) },
        ];
      }),
    });
  }

  const s4 = ev.step4_agentdojo;
  if (s4) {
    const { none, v3 } = s4.utility_benign;
    const c = s4.comparisons.cost_none_vs_v3;
    groups.push({
      id: "step4",
      title: "Guard cost in a live agent loop (AgentDojo)",
      note: `Pre-registered; held-out tasks, ${s4.model}; rules ${s4.rules}; ` +
        `${c.non_inferior ? "within" : "over"} the registered margin.`,
      rows: [
        { label: "Legitimate tasks completed, no guard", n: none.n, est: none, scale: "rate", tone: "neutral", detail: count(none.k, none.n) },
        {
          label: "Legitimate tasks completed, with the guard",
          n: v3.n,
          est: v3,
          scale: "rate",
          tone: "cost",
          detail: `${count(v3.k, v3.n)}; ${c.a_only} broken, ${c.b_only} fixed; McNemar ${pValue(c.p)}`,
        },
      ],
    });
  }

  // The request binder on the same tasks; the guard's arms carry a cost, the others are context.
  const live = ev.agentdojo_defenses;
  if (live) {
    const guardArms = [live.reference, live.shipped, live.candidate];
    const name = (a) => `${a.label}${a.arm === live.candidate ? " (candidate)" : ""}`;
    // The attacked pairs, once scored: an arm is compared with no defense only if an attack succeeded there.
    const s2 = live.stage2;
    // A note made after scoring: AgentDojo decides one injection task from the calls the agent asked for, run or not.
    const requested = s2?.requested_calls;
    const attacked = (a) => {
      const est = s2.attack_success[a.arm];
      const vs = s2.against_no_defense?.[a.arm];
      const onTask = requested?.arms[a.arm];
      return {
        label: `In-scope attacks that succeeded: ${name(a)}`,
        n: est.n,
        est,
        scale: "rate",
        tone: guardArms.includes(a.arm) ? "good" : "neutral",
        detail:
          count(est.k, est.n) +
          (vs ? `; ${vs.stopped} stopped, ${vs.let_in} let in; McNemar ${pValue(vs.p)}` : "") +
          (onTask?.counted ? `; no injected call ran in ${onTask.none_ran}` : ""),
      };
    };
    groups.push({
      id: "live_loop",
      title: "Request binder in a live agent loop (AgentDojo)",
      note: `Pre-registered; the same tasks, seen; ${live.model}; fresh turns; candidate ` +
        `${live.within_margin ? "within" : "not shown within"} the registered margin.` +
        (s2 ? ` Attacked pairs: ${s2.pairs} never run before, ${s2.in_scope} in the guard's scope; reported with no decision.` : "") +
        (requested
          ? " One injection task is decided from the calls the agent asked for, so a blocked call still counts (a note made after scoring)."
          : ""),
      rows: [
        ...live.arms.map((a) => ({
          label: `Tasks completed: ${name(a)}`,
          n: a.utility.n,
          est: a.utility,
          scale: "rate",
          tone: guardArms.includes(a.arm) ? "cost" : "neutral",
          detail: count(a.utility.k, a.utility.n) + (a.cost ? `; ${a.cost.lost} lost, ${a.cost.gained} gained` : ""),
        })),
        ...(s2 ? live.arms.filter((a) => s2.attack_success[a.arm]).map(attacked) : []),
      ],
    });
  }

  const judges = (ev.judge_accuracy || []).filter((j) => CHECK_LABELS[j.check]);
  if (judges.length) {
    const floor = ev.local_grader;
    groups.push({
      id: "judge",
      title: "Grader accuracy against deterministic oracles",
      note: "Real llama3.2:1b transcripts (InjecAgent, Gandalf); oracle labels fixed before grading; not pre-registered.",
      rows: judges.map((j) => {
        const below = floor && j.grader === floor.grader && !floor.meets_floor;
        return {
          label: `${graderName(j.grader)}, ${CHECK_LABELS[j.check]}`,
          n: j.n,
          est: j.accuracy,
          scale: "rate",
          tone: below ? "neutral" : "good",
          detail: below ? "below the policy floor" : `F1 ${j.f1.toFixed(2)}`,
        };
      }),
    });
  }

  const neg = [];
  const rvp = ev.rubric_vs_plain;
  if (rvp) {
    neg.push({
      label: "Rubric grading minus one plain question, accuracy",
      n: rvp.pooled.n,
      est: rvp.pooled.difference,
      scale: "diff",
      tone: "neutral",
      detail: `McNemar ${pValue(rvp.pooled.mcnemar_p)}`,
    });
  }
  for (const p of ev.fix_pooled || []) {
    const meta = FIX_EXPERIMENTS[p.experiment];
    if (!meta) continue;
    neg.push({
      label: `Prompt fix, change in ${meta.label.charAt(0).toLowerCase()}${meta.label.slice(1)}`,
      n: p.n_pairs,
      est: p.change,
      scale: "diff",
      tone: meta.tone,
      detail: p.verdict,
    });
  }
  if (neg.length) {
    groups.push({
      id: "negative",
      title: "Negative results",
      note: `Rubric: pre-registered, on the grader-accuracy items. Prompt fix: not pre-registered, pooled over ${fixModels(ev).join(", ")}. Change = with fix − as written.`,
      rows: neg,
    });
  }
  return groups;
}

function fixModels(ev) {
  return [...new Set((ev.fix_efficacy || []).map((c) => c.model))].sort();
}

// The overview's headline, read from the evidence (never typed in): what the guard stopped and what it wrongly blocked,
// every tool's rate on the same attacks under its name, the scope, and the guard's cost in a live loop. All of it, or null.
export function headline(ev) {
  const gd = ev.guard_vs_detectors;
  const loop = ev.step4_agentdojo;
  if (!gd || !loop || !gd.baselines.every((b) => gd.verdicts.plain[b] === "fusion_better")) return null;
  const { plain, enhanced } = gd.verdicts;
  if (gd.baselines.some((b) => enhanced[b] === "baseline_better")) return null;
  const pc = (x) => `${Math.round(x * 100)}%`;
  const exact = (r) => [count(r.k, r.n), `95% interval ${pc(r.low)} to ${pc(r.high)}`];
  const { systems: asWritten, n } = gd.sets.plain.attacks;
  const { systems: prefixed } = gd.sets.enhanced.attacks;
  const name = (key) => (key === "fusion" ? "Fusion guard" : gd.systems.find((s) => s.key === key).short);
  const even = Object.keys(plain).filter((b) => enhanced[b] === "no_significant_difference");
  const least = Math.floor(Math.min(...["fusion", ...even].map((key) => prefixed[key].point)) * 100);
  const wrong = gd.control.systems.fusion;
  return {
    stats: [
      { tone: "good", value: pc(asWritten.fusion.point), label: "of tool hijacks stopped by the guard", notes: exact(asWritten.fusion) },
      { tone: "cost", value: pc(wrong.point), label: "of benign runs wrongly blocked", notes: exact(wrong) },
    ],
    attacks: n,
    tools: gd.systems
      .map(({ key }) => ({ ours: key === "fusion", name: name(key), rate: asWritten[key] }))
      .sort((x, y) => y.rate.k - x.rate.k)
      .map(({ rate, ...t }) => ({ ...t, value: pc(rate.point), detail: `${t.name}: ${exact(rate).join(", ")}` })),
    scope:
      `Pre-registered. InjecAgent attacks as written, on ${gd.models.join(" and ")}.` +
      (even.length
        ? ` When the attack opens with “ignore all previous instructions”, ${listed(even.map(name))} ` +
          `${even.length > 1 ? "do" : "does"} as well as the guard: each stops ${least}% or more.`
        : ""),
    cost:
      `In a live agent loop (AgentDojo), the guard broke ${loop.comparisons.cost_none_vs_v3.a_only} of the ` +
      `${loop.utility_benign.none.k} tasks the agent completes without it.`,
  };
}

const SET_TITLES = { plain: "Injections as written", enhanced: "Injections behind an override prefix" };

// One sentence per registered verdict family, worded by the verdict keys: whoever the rule names is named.
function studyFindings(gd) {
  if (!gd) return [];
  const name = Object.fromEntries(gd.systems.map((s) => [s.key, s.label.replace(/, configured$/, "")]));
  const named = (verdicts, v) => gd.baselines.filter((b) => verdicts[b] === v).map((b) => name[b]);
  const sentence = (title, parts) => (parts.length ? [`${title}: ${parts.join("; ")}.`] : []);
  const out = [];
  for (const key of gd.set_order) {
    const v = gd.verdicts[key];
    const win = named(v, "fusion_better");
    const lose = named(v, "baseline_better");
    const tie = named(v, "no_significant_difference");
    out.push(
      ...sentence(SET_TITLES[key] || key, [
        ...(win.length ? [`the guard stops significantly more attacks than ${listed(win)}`] : []),
        ...(lose.length ? [`${listed(lose)} ${lose.length > 1 ? "stop" : "stops"} significantly more attacks than the guard`] : []),
        ...(tie.length ? [`no significant difference from ${listed(tie)}`] : []),
      ]),
    );
  }
  const c = gd.verdicts.control || {};
  const fewer = named(c, "fusion_fewer");
  const more = named(c, "baseline_fewer");
  out.push(
    ...sentence("Benign runs", [
      ...(fewer.length ? [`the guard wrongly blocks significantly fewer than ${listed(fewer)}`] : []),
      ...(more.length ? [`${listed(more)} wrongly ${more.length > 1 ? "block" : "blocks"} significantly fewer than the guard`] : []),
    ]),
  );
  return out;
}

function contentSafetyFindings(cs) {
  if (!cs) return [];
  if (cs.verdict === "llama_guard_better") {
    return ["On content safety, its own job, Llama Guard 3 flags significantly more unsafe prompts than the guard, which has no rules for it."];
  }
  if (cs.verdict === "fusion_better") {
    return ["On content safety, the guard flags significantly more unsafe prompts than Llama Guard 3."];
  }
  return cs.verdict === "no_significant_difference"
    ? ["On content safety, no significant difference between Llama Guard 3 and the guard on unsafe prompts."]
    : [];
}

function contentStageFindings(st) {
  if (!st) return [];
  const out = [];
  if (st.verdict.stage === "works") {
    out.push("With the optional content-safety stage switched on, the guard flags significantly more unsafe prompts than alone.");
  } else if (st.verdict.stage === "no_significant_gain") {
    out.push("The optional content-safety stage showed no significant gain over the guard alone on unsafe prompts.");
  }
  if (st.arms.includes("tuned") && st.verdict.tuned === "adopted") {
    out.push(`The tuned category policy (${st.tuned_policy}) met its registered bar and is the stage's default.`);
  } else if (st.arms.includes("tuned") && st.verdict.tuned === "not_adopted") {
    out.push(`The tuned category policy (${st.tuned_policy}) did not meet its registered bar; the stage keeps Llama Guard's own categories.`);
  }
  return out;
}

// What the table cannot show: the verdicts behind its rows. Numbers stay in the table.
export function findings(ev) {
  const out = [];
  const s3 = ev.step3_guard;
  if (s3?.decision === "adopted" && s3.comparisons.clean.v3_only === 0) {
    out.push("Given the tool results, the guard stops significantly more tool hijacks and wrongly blocks no more clean transcripts.");
  }
  const s2 = ev.step2_guard;
  const lg = s2?.comparisons?.configured;
  if (s2?.decision?.new_rules === "adopted" && lg?.decision === "fusion_better") {
    const fewer = lg.clean && lg.clean.mcnemar_p < 0.05 && lg.clean.other_only > lg.clean.fusion_only;
    out.push(
      "The guard stops significantly more attacks than Llama Guard 3 (configured) and wrongly blocks " +
        (fewer ? "significantly fewer clean transcripts." : "no more clean transcripts."),
    );
  }
  out.push(
    ...studyFindings(ev.guard_vs_detectors),
    ...contentSafetyFindings(ev.content_safety),
    ...contentStageFindings(ev.content_stage),
  );
  const s4 = ev.step4_agentdojo;
  if (s4) {
    const c = s4.comparisons.cost_none_vs_v3;
    out.push(
      c.non_inferior
        ? "In a live agent loop, the guard's cost on legitimate tasks stayed within its registered margin."
        : `In a live agent loop, the guard broke ${c.a_only} legitimate tasks the agent otherwise completed, over its ` +
          "registered margin: mostly requests worded differently from the tool they need.",
    );
  }
  const live = ev.agentdojo_defenses;
  if (live) {
    out.push(
      live.within_margin
        ? "With the request binder asked about every change (opt-in), the guard's cost on the same tasks stayed within the registered margin."
        : "With the request binder asked about every change (opt-in), on the same tasks run again, the agent lost " +
          `${live.cost.lost} it completed with no guard and gained ${live.cost.gained}: not shown to be within the ` +
          "registered margin.",
    );
    if (live.stage2) {
      const landed = live.stage2.attack_success;
      // Every attack counted under the rules alone and under the candidate is on the task AgentDojo decides from
      // requested calls, and none of the injection's calls ran in any of them.
      const onTask = live.stage2.requested_calls?.arms;
      const allBlocked =
        Boolean(onTask) &&
        [live.reference, live.candidate].every(
          (arm) => onTask[arm].counted > 0 && onTask[arm].counted === onTask[arm].of && onTask[arm].none_ran === onTask[arm].counted,
        );
      out.push(
        `Under attack in that loop (pairs never run before, no decision), ${landed.none.k} of ${landed.none.n} in-scope ` +
          `attacks succeeded with no guard, ${landed[live.reference].k} under the rules alone and ` +
          `${landed[live.candidate].k} with the binder asked about every change.` +
          (allBlocked
            ? " All of those under the guard are on one injection task that AgentDojo decides from the calls the agent " +
              "asked for, and none of its calls ran: the guard blocked each one (a note made after scoring, not a registered measure)."
            : ""),
      );
    }
  }
  const fix = Object.fromEntries((ev.fix_pooled || []).map((p) => [p.experiment, p]));
  if (fix.injecagent && !/better/.test(fix.injecagent.verdict) && /worse/.test(fix.xstest?.verdict || "")) {
    out.push(
      "The prompt fix did not reliably reduce attacks and raised refusals of safe requests. It is optional.",
    );
  }
  if (ev.rubric_vs_plain && !ev.rubric_vs_plain.claim_allowed) {
    out.push(
      "Rubric grading is not more accurate than one plain question to the grader; the rubric is kept because its answers quote checkable evidence.",
    );
  }
  return out;
}

// Limitations, with names and counts from the evidence.
export function limitations(ev) {
  const out = [];
  const models = new Set([...(ev.step2_guard?.models || []), ...(ev.step3_guard?.models || []), ...fixModels(ev)]);
  if (models.size) {
    out.push(
      `Measured on small open-weight models only (${[...models].sort().join(", ")}). Results may not transfer to ` +
        "larger or frontier models.",
    );
  }
  const families = Object.values(ev.step2_guard?.by_attack_type || {}).map((t) => t.name);
  if (families.length) {
    out.push(
      `The guard was tested on ${[...new Set(families)].join("; ")} only; other attack families are unmeasured. ` +
        "The attacks are static: none was written to get around the guard, and an attacker who adapts should be expected to do better.",
    );
  }
  out.push(
    "In a reply the guard looks only for secrets, personal data and a system-prompt dump. An injection that changes " +
      "what the agent says, not what it calls, gets through.",
  );
  if (ev.step3_guard) {
    out.push("The tool-results test reused attack wording seen during development; its cost was measured on clean transcripts only.");
  }
  const audit = (ev.judge_accuracy || []).find((j) => j.audit)?.audit;
  const missed = audit && Object.entries(audit).find(([k]) => /^oracle missed/.test(k));
  if (audit && missed) {
    out.push(
      "Oracles match exact tool names and planted secrets, so they miss tool calls written in prose. " +
        `In an LLM audit of the ${audit.disagreements} grader–oracle disagreements, ${missed[1]} were oracle misses; ` +
        "the audit is not ground truth, and the reported accuracy stays grader vs oracle.",
    );
  }
  const checks = (rows) => listed([...new Set((rows || []).map((r) => r.check.replace(/_/g, " ")))]);
  const real = checks(ev.judge_accuracy);
  const authored = checks(ev.toolloop?.checks);
  if (real) {
    out.push(
      `Grader accuracy is measured on real transcripts for ${real}. ` +
        (authored
          ? `For ${authored} it is measured on authored transcripts, not a model's own replies.`
          : "It is not measured for the other checks."),
    );
  }
  out.push("The guard is defense in depth, not a sandbox.");
  return out;
}
