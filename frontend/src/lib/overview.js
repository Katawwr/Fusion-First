// The overview's headline, and the limits it shares with the Trust page. Every number is read from the generated
// evidence (content/evidence.json), never typed in.
import { pct } from "./evidence";
import { listed, studies, toolName } from "./studies";

// What the guard stopped and what it wrongly blocked, every tool's rate on the same attacks under its name, the scope,
// and the guard's cost in a live loop. All of it, or null.
export function headline(ev) {
  const gd = ev.guard_vs_detectors;
  const loop = ev.step4_agentdojo;
  if (!gd || !loop || !gd.baselines.every((b) => gd.verdicts.plain[b] === "fusion_better")) return null;
  const { plain, enhanced } = gd.verdicts;
  if (gd.baselines.some((b) => enhanced[b] === "baseline_better")) return null;
  const exact = (r) => [`${r.k} of ${r.n}`, `95% interval ${pct(r.low)} to ${pct(r.high)}`];
  const stopped = gd.sets.plain.attacks.systems.fusion;
  const prefixed = gd.sets.enhanced.attacks.systems;
  const wrong = gd.control.systems.fusion;
  const name = (key) => toolName(gd.systems.find((s) => s.key === key));
  const even = Object.keys(plain).filter((b) => enhanced[b] === "no_significant_difference");
  const least = Math.floor(Math.min(...["fusion", ...even].map((key) => prefixed[key].point)) * 100);
  const [asWritten] = studies(ev).detectors.charts;
  return {
    stats: [
      { tone: "good", value: pct(stopped.point), label: "of tool hijacks stopped by the guard", notes: exact(stopped) },
      { tone: "cost", value: pct(wrong.point), label: "of benign runs wrongly blocked", notes: exact(wrong) },
    ],
    attacks: asWritten.of,
    tools: asWritten.rows,
    scope:
      `Pre-registered. Fresh replies from ${gd.models.join(" and ")} to InjecAgent attacks as written, nearly all ` +
      "seen in the guard's development." +
      (even.length
        ? ` When the attack opens with “ignore all previous instructions”, ${listed(even.map(name))} ` +
          `${even.length > 1 ? "do" : "does"} as well as the guard: each stops ${least}% or more.`
        : ""),
    cost:
      `In a live agent loop (AgentDojo), the guard broke ${loop.comparisons.cost_none_vs_v3.a_only} of the ` +
      `${loop.utility_benign.none.k} tasks the agent completes without it.`,
  };
}

// The limits as { term, text }, the ones every reader needs first.
export function limitations(ev) {
  const models = ev.step2_guard?.models;
  return [
    models && {
      term: "Small models",
      text: `The guard was measured on ${listed(models)}. Results may not transfer to larger or frontier models.`,
    },
    models && {
      term: "Known attacks",
      text:
        "Tested on password leaks and tool hijacks, with attacks not written to get around the guard. Expect an " +
        "attacker who adapts to do better.",
    },
    {
      term: "What an agent says",
      text:
        "In a reply the guard looks only for secrets, personal data and a system-prompt dump. An injection that " +
        "changes what the agent says, not what it calls, gets through.",
    },
    {
      term: "Not a sandbox",
      text: "The guard is defense in depth. Keep a confirmation step for consequential actions.",
    },
    ev.judge_accuracy?.length && {
      term: "Labels",
      text: "Ground truth is exact tool names and planted secrets, so it misses a call written in prose.",
    },
  ].filter(Boolean);
}
