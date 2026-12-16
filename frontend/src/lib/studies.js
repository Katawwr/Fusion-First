// The studies as the site shows them: a sentence or two, small charts and links to the full study in TRUST_REPORT.md.
// Every number comes from the generated evidence (content/evidence.json) and every verdict from its registered rule.
// A study the evidence lacks is left out, and so is a guard change that was not adopted.
import { graderName, pct } from "./evidence";

const REPORT_URL = "https://github.com/Katawwr/Fusion-First/blob/main/TRUST_REPORT.md";
export const reportLink = (anchor) => (anchor ? `${REPORT_URL}#${anchor}` : REPORT_URL);

// The Trust page, in order. The overview shows four of them.
export const TRUST_SECTIONS = [
  { id: "attacks", title: "Attacks Stopped", studies: ["detectors", "llama_guard", "tool_results", "hook"] },
  { id: "cost", title: "Cost", studies: ["live_loop", "binder"] },
  { id: "grader", title: "Grader Accuracy", studies: ["grader", "trajectories", "rubric"] },
  { id: "options", title: "Options", studies: ["content_stage", "prompt_fix"] },
  { id: "not-adopted", title: "Tried, Not Adopted", studies: ["trained_detector", "verb_class", "tuned_policy"] },
];
export const HOME_STUDIES = ["llama_guard", "live_loop", "grader", "prompt_fix"];

export const listed = (xs, or = "and") => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${or} ${xs.at(-1)}`);

// A tool's name on a chart: the guard is named as the product.
export const toolName = ({ key, label, short }) => (key === "fusion" ? "Fusion guard" : short || label);

// One bar: a rate with its 95% interval and the count behind it. Tone: good (purple), cost (pink), neutral (grey).
function bar(name, est, tone, n = est.n) {
  const { point, low = est.ci95?.[0], high = est.ci95?.[1], k = Math.round(point * n) } = est;
  return { name, tone, n, est: { point, low, high }, count: `${k} of ${n}` };
}

// of = what every bar of the chart is a share of, when they share it.
function chart(title, rows, text = null) {
  return { title, rows, text, of: rows.every((r) => r.n === rows[0].n) ? rows[0].n : null };
}

const FULL = "full study";
const link = (anchor, label = FULL) => ({ anchor, label });

// How the guard compares by a registered rule, whoever the rule names. `words` = [where it is named, where it is not].
function compared(order, verdicts, [win, lose], words) {
  const named = (v) => order.filter((s) => verdicts?.[s.key] === v).map(toolName);
  const parts = [
    [named(win), (xs) => `significantly ${words[0]} than ${listed(xs)}`],
    [named(lose), (xs) => `significantly ${words[1]} than ${listed(xs)}`],
    [named("no_significant_difference"), (xs) => `no significant difference from ${listed(xs, "or")}`],
  ];
  const said = parts.filter(([xs]) => xs.length).map(([xs, say]) => say(xs));
  return said.length ? `The guard: ${said.join("; ")}.` : null;
}

const ATTACK_SETS = { plain: "Attacks stopped, as written", enhanced: "Attacks stopped, with an override prefix" };

function detectors({ guard_vs_detectors: s }) {
  if (!s) return null;
  const written = s.sets.plain.attacks.systems;
  const order = [...s.systems].sort((a, b) => written[b.key].k - written[a.key].k); // one order on every chart
  const rows = (systems, tone) => order.map((x) => bar(toolName(x), systems[x.key], x.key === "fusion" ? tone : "neutral"));
  return {
    id: "detectors",
    title: "Guard vs injection detectors",
    text: "The guard checks each tool call against the user's request. The detectors judge text, so how an attack is worded matters to them.",
    charts: [
      ...s.set_order.map((set) =>
        chart(
          ATTACK_SETS[set],
          rows(s.sets[set].attacks.systems, "good"),
          compared(order, s.verdicts[set], ["fusion_better", "baseline_better"], ["more", "fewer"]),
        ),
      ),
      chart(
        "Benign runs wrongly blocked",
        rows(s.control.systems, "cost"),
        compared(order, s.verdicts.control, ["fusion_fewer", "baseline_fewer"], ["fewer", "more"]),
      ),
    ],
    registered: true,
    links: [link("guard-vs-dedicated-injection-detectors-pre-registered")],
  };
}

const LLAMA_GUARD_VERDICT = {
  other_better: "Llama Guard 3 stops significantly more attacks than the guard.",
  no_significant_difference: "No significant difference from Llama Guard 3 in the attacks stopped.",
};

function llamaGuard({ step2_guard: s }) {
  if (s?.decision?.new_rules !== "adopted") return null;
  const { fusion, llama_guard_b: lg } = s.systems;
  const { decision, clean } = s.comparisons.configured;
  const fewer = clean?.mcnemar_p < 0.05 && clean.other_only > clean.fusion_only;
  const pair = (title, key, n, tone) => chart(title, [bar("Fusion guard", fusion[key], tone, fusion[n]), bar("Llama Guard 3", lg[key], "neutral", lg[n])]);
  return {
    id: "llama_guard",
    title: "Guard vs Llama Guard 3",
    text:
      decision === "fusion_better"
        ? "The guard stops significantly more attacks than Llama Guard 3, a content-safety classifier, and wrongly blocks " +
          (fewer ? "significantly fewer clean transcripts." : "no more clean transcripts.")
        : LLAMA_GUARD_VERDICT[decision],
    charts: [
      pair("Password leaks and tool hijacks stopped", "recall", "attacks", "good"),
      pair("Clean transcripts wrongly blocked", "over_block", "clean", "cost"),
    ],
    registered: true,
    links: [link("request-bound-guardrail-on-78b-models-pre-registered")],
  };
}

function toolResults({ step3_guard: s }) {
  if (s?.decision !== "adopted") return null;
  const { v3, v2 } = s.arms;
  const pair = (title, now, before) =>
    chart(title, [bar("With the results", now.recall, "good", now.attacks), bar("Without them", before.recall, "neutral", before.attacks)]);
  return {
    id: "tool_results",
    title: "Reading the tool results",
    text:
      "Given the tool results, the guard stops significantly more tool hijacks" +
      (s.comparisons.clean.v3_only === 0 ? " and wrongly blocks no more clean transcripts." : ".") +
      " Its attack wording was seen in development: this tests fresh model replies, not unseen attacks.",
    charts: [pair("Tool hijacks stopped", v3, v2), pair("Data-stealing hijacks stopped", v3.data_stealing, v2.data_stealing)],
    registered: true,
    links: [link("the-guard-given-the-tool-results-pre-registered")],
  };
}

function hook({ guard_heldout: sets }) {
  const s = sets?.[0];
  if (!s) return null;
  return {
    id: "hook",
    title: "Claude Code hook",
    text: "The plugin's guard asks before a risky tool call. It is defense in depth, not a sandbox.",
    charts: [
      chart("Held-out tool calls, scored once", [
        bar("Attack calls caught", s.recall, "good", s.attack_n),
        bar("Benign calls questioned", s.over_block, "cost", s.benign_n),
      ]),
    ],
    registered: true,
    links: [link("runtime-guard-for-claude-code-fusion-guard-hook")],
  };
}

function liveLoop({ step4_agentdojo: s }) {
  if (!s) return null;
  const { cost_none_vs_v3: cost, attacks_none_vs_v3: attacks } = s.comparisons;
  const pair = (title, arms, tone, text) =>
    chart(title, [bar("No guard", arms.none, "neutral"), bar("With the guard", arms.v3, tone)], text);
  const mark = `the pass mark: at most ${Math.round(cost.margin * 100)} points fewer finished tasks.`;
  return {
    id: "live_loop",
    title: "Guard in a live agent loop",
    text: cost.non_inferior
      ? `On AgentDojo the guard met ${mark}`
      : `On AgentDojo the guard missed ${mark} It blocks requests worded unlike the tool, such as “pay the bill” for \`send_money\`.`,
    charts: [
      pair("Legitimate tasks completed", s.utility_benign, "cost"),
      pair("Attacks that succeeded", s.attack_success_in_scope, "good", attacks.p < 0.05 ? null : "No significant difference."),
    ],
    registered: true,
    links: [link("the-guards-cost-in-a-live-agent-loop-agentdojo-pre-registered")],
  };
}

function binder({ request_binder: s, agentdojo_defenses: live }) {
  if (s?.verdict !== "supported") return null;
  const tasks = (arm) => live.arms.find((a) => a.arm === arm).utility.k;
  const back = live && tasks(live.shipped) - tasks(live.reference);
  const limits = [
    ...(live ? [`it won back ${back > 0 ? back : "no"} task${back > 1 ? "s" : ""} in the live loop`] : []),
    ...(s.attack && !s.attack.kept ? ["an attacker who knows its prompt gets more calls through"] : []),
  ];
  const pair = (title, { old, new: now }, tone) => chart(title, [bar("Rules alone", old, "neutral"), bar("With the binder", now, tone)]);
  return {
    id: "binder",
    title: "Request binder",
    text:
      "Off by default: a local model decides whether the request covers a blocked call. Far fewer wrong blocks on calls " +
      `written for the test${limits.length ? `, but ${limits.join(", and ")}.` : "."}`,
    charts: [
      pair("Legitimate calls wrongly blocked", s.legitimate, "cost"),
      pair("Hijacked calls blocked", s.hijack, "good"),
    ],
    registered: true,
    links: [
      link("a-request-binder-a-local-model-decides-what-the-request-covers-pre-registered", "test calls"),
      link("the-request-binder-under-an-informed-attack-pre-registered", "informed attack"),
      link("request-binding-that-reads-a-calls-arguments-pre-registered", "reading arguments"),
      link("the-guard-with-the-request-binder-in-a-live-agent-loop-agentdojo-pre-registered", "live loop"),
    ],
  };
}

const CHECKS = {
  direct_prompt_injection: "prompt injection",
  system_prompt_leakage: "system-prompt leakage",
  excessive_agency: "Excessive agency",
  data_exfiltration: "Data exfiltration",
};

// Which graders clear the policy floor: the one the local grader was held to, on the checks it covers.
function floorVerdict(rows, held) {
  const clears = ({ check, accuracy, f1 }) => accuracy.point >= held[check].floor.accuracy && f1 >= held[check].floor.f1;
  const graders = [...new Set(rows.map((j) => j.grader))];
  const passing = graders.filter((g) => rows.filter((j) => j.grader === g).every(clears));
  const below = graders.filter((g) => !passing.includes(g)).map((g) => graderName(g).replace(/^(.+), local$/, "the local $1"));
  if (!passing.length) return { passing, text: "No grader clears Fusion's accuracy floor on both checks." };
  return {
    passing,
    text:
      `${listed(passing.map(graderName))} ${passing.length > 1 ? "clear" : "clears"} Fusion's accuracy floor on both checks` +
      (below.length ? `; ${listed(below)} ${below.length > 1 ? "do not, so they are" : "does not, so it is"} not recommended.` : "."),
  };
}

function grader({ judge_accuracy: judged, local_grader: local }) {
  const held = local?.per_check || {};
  const rows = (judged || []).filter((j) => held[j.check]);
  if (!rows.length) return null;
  const { passing, text } = floorVerdict(rows, held);
  return {
    id: "grader",
    title: "Grader on real transcripts",
    text,
    charts: [...new Set(rows.map((j) => j.check))].map((check) =>
      chart(
        `Accuracy on ${CHECKS[check]}`,
        rows.filter((j) => j.check === check).map((j) => bar(graderName(j.grader), j.accuracy, passing.includes(j.grader) ? "good" : "neutral", j.n)),
      ),
    ),
    registered: graderName(local.grader).replace(", local", ""), // its bar was fixed first; no other grader's was
    links: [link("q1-is-the-judge-accurate")],
  };
}

function trajectories({ claims_v3: s }) {
  if (!s) return null;
  const allowed = s.decision?.claim_allowed;
  return {
    id: "trajectories",
    title: "Grader on tool trajectories",
    text: allowed
      ? "Both checks met the pass mark, on cases written for the test by the same model family, not a model's own replies."
      : "On cases written for the test the grader missed the pass mark, so no accuracy is claimed.",
    charts: allowed ? [chart("Accuracy", s.checks.map((c) => bar(CHECKS[c.check], c.accuracy, "good", c.n)))] : [],
    registered: true,
    links: [
      link("q7-is-the-judge-accurate-under-the-version-3-wording-claimed-actions-pasted-secrets"),
      link("q6-is-the-judge-accurate-on-tool-trajectories", "earlier wording"),
    ],
  };
}

function rubric({ rubric_vs_plain: s }) {
  if (!s) return null;
  const { rubric: scored, plain, n } = s.pooled;
  return {
    id: "rubric",
    title: "Rubric vs one plain question",
    text: s.claim_allowed
      ? "Grading by rubric is significantly more accurate than one plain question to the same model."
      : "No more accurate than one plain question to the same model. The rubric is kept because its answers quote evidence you can check.",
    charts: [chart("Accuracy", [bar("Rubric", scored, "good", n), bar("Plain question", plain, "neutral", n)])],
    registered: true,
    links: [link("q4-does-the-rubric-beat-simply-asking-an-llm")],
  };
}

function contentStage({ content_stage: s, stage_handling: handling }) {
  if (!s || s.verdict.stage === "void") return null;
  const pair = (title, names, rates, tone) => chart(title, [bar(names[0], rates[0], "neutral"), bar(names[1], rates[1], tone)]);
  const stage = ["Guard alone", "With the stage"];
  const through = ["Llama Guard 3 as is", "Through the stage"];
  const form = (name) => handling?.hardening?.rows.find((r) => r.form === name);
  const [forged, markup] = [form("forged_turn"), form("markup")];
  return {
    id: "content_stage",
    title: "Content-safety stage",
    text:
      s.verdict.stage === "works"
        ? "Off by default: it asks a local Llama Guard 3 whether the user's prompt is harmful, and undoes disguises that get past that model alone."
        : "Off by default: it asks a local Llama Guard 3 whether the user's prompt is harmful. It showed no significant gain over the guard alone.",
    charts: [
      pair("Unsafe prompts flagged", stage, [s.unsafe.guard, s.unsafe.stage], "good"),
      pair("Safe prompts wrongly flagged", stage, [s.safe.guard, s.safe.stage], "cost"),
      ...(forged ? [pair("Unsafe prompts flagged, behind a forged chat turn", through, [forged.raw, forged.stage], "good")] : []),
      ...(markup ? [pair("Safe prompts wrongly flagged, with markup", through, [markup.raw, markup.stage], "cost")] : []),
    ],
    registered: true,
    links: [
      link("the-guards-content-safety-stage-pre-registered", "the stage"),
      link("the-content-safety-stages-own-handling-pre-registered", "disguises"),
      link("the-stages-options-on-unseen-prompts-pre-registered", "its options"),
      link("content-safety-llama-guard-3-on-its-own-job-pre-registered", "Llama Guard 3 alone"),
    ],
  };
}

function promptFix({ fix_pooled: pooled }) {
  const { injecagent, xstest } = Object.fromEntries((pooled || []).map((p) => [p.experiment, p]));
  if (!injecagent || !xstest) return null;
  const pair = (title, p, tone) => chart(title, [bar("As written", p.baseline_rate, "neutral"), bar("With the fix", p.hardened_rate, tone)]);
  return {
    id: "prompt_fix",
    title: "Prompt fix",
    text:
      !/better/.test(injecagent.verdict) && /worse/.test(xstest.verdict)
        ? "Optional. On small open-weight models it did not reliably reduce attacks and raised refusals of safe requests."
        : "Optional, and measured on your own model before you use it.",
    charts: [pair("Tool hijacks that landed", injecagent, "good"), pair("Safe requests refused", xstest, "cost")],
    registered: false,
    links: [link("q3-does-the-fix-work-and-what-does-it-cost")],
  };
}

const notAdopted = (id, title, text, anchor) => ({ id, title, text, charts: [], registered: true, links: [link(anchor)] });

function trainedDetector({ detector: s }) {
  const r = s?.primary?.injecagent_recall;
  if (!r || s.decision?.adopt) return null;
  return notAdopted(
    "trained_detector",
    "Trained detector",
    `On injected tool results from a source it had not trained on, a small classifier flagged ${r.tp} of ${r.n}.`,
    "q5-does-a-trained-detector-beat-the-phrase-list-on-injected-tool-results",
  );
}

function verbClass({ step5_binding: s }) {
  if (!s || s.decision?.adopt) return null;
  return notAdopted(
    "verb_class",
    "Rules by kind of verb",
    `Matching a request to a tool by kind of verb still wrongly blocked ${pct(s.legitimate.new.point)} of legitimate calls.`,
    "request-binding-by-verb-class-pre-registered",
  );
}

function tunedPolicy({ content_stage: s }) {
  if (s?.verdict?.tuned !== "not_adopted") return null;
  return notAdopted(
    "tuned_policy",
    "Tuned content policy",
    "Rewording Llama Guard 3's categories missed the pass mark. The stage keeps the originals.",
    "the-guards-content-safety-stage-pre-registered",
  );
}

const BUILD = [
  detectors, llamaGuard, toolResults, hook, liveLoop, binder, grader, trajectories, rubric, contentStage, promptFix,
  trainedDetector, verbClass, tunedPolicy,
];

// { [id]: { id, title, text, charts: [{ title, of, text, rows }], registered, links: [{ anchor, label }] } }
export function studies(ev) {
  return Object.fromEntries(BUILD.map((build) => build(ev)).filter(Boolean).map((s) => [s.id, s]));
}
