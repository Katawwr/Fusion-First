import { describe, expect, it } from "vitest";
import evidence from "../content/evidence.json";
import { headline, limitations } from "./overview";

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
    expect(tools.map((t) => t.tone)).toEqual(["good", "neutral", "neutral", "neutral"]);
    const rates = ["fusion", "llama_guard", "protectai", "prompt_guard_1"].map((k) => plain.systems[k]);
    expect(tools.map((t) => t.est.point)).toEqual(rates.map((r) => r.point));
    expect(tools.map((t) => t.count)).toEqual(rates.map((r) => `${r.k} of ${r.n}`));
  });

  it("says what was tested, and where other tools do as well", () => {
    const { scope } = headline(evidence);
    // The registration names it: InjecAgent reuses its attacks, and the guard was developed on nearly all of them.
    expect(scope).toContain(
      `Pre-registered. Fresh replies from ${gd.models.join(" and ")} to InjecAgent attacks as written, nearly all ` +
        "seen in the guard's development.",
    );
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

describe("limitations", () => {
  const text = (term) => limitations(evidence).find((l) => l.term === term).text;

  it("opens with the four a reader needs first", () => {
    const terms = limitations(evidence).map((l) => l.term);
    expect(terms).toEqual(["Small models", "Known attacks", "What an agent says", "Not a sandbox", "Labels"]);
  });

  it("names the models the guard was measured on", () => {
    for (const m of evidence.step2_guard.models) expect(text("Small models")).toContain(m);
  });

  it("says what the guard does not check in a reply, and that the attacks were not written against it", () => {
    expect(text("What an agent says")).toContain("looks only for secrets, personal data and a system-prompt dump");
    expect(text("Known attacks")).toContain("not written to get around the guard");
  });

  it("keeps the limits of the guard itself without any evidence", () => {
    expect(limitations({}).map((l) => l.term)).toEqual(["What an agent says", "Not a sandbox"]);
  });
});
