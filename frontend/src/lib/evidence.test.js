import { describe, expect, it } from "vitest";
import { graderName, guardResult } from "./evidence";

const sys = (stopped, attacks, blocked, clean) => ({
  stopped, attacks, blocked, clean,
  recall: { point: stopped / attacks }, over_block: { point: blocked / clean },
});
const step2 = {
  models: ["qwen2.5:7b", "llama3.1:8b"],
  decision: { new_rules: "adopted" },
  systems: { fusion: sys(132, 148, 2, 252), llama_guard_b: sys(77, 148, 24, 252) },
};

describe("guardResult", () => {
  it("states the adopted rules' result in a sentence, with counts", () => {
    expect(guardResult(step2)).toBe(
      "Pre-registered test on qwen2.5:7b and llama3.1:8b: it stopped 89% of attacks (132 of 148) and wrongly blocked 1% of " +
        "clean transcripts (2 of 252).",
    );
  });

  it("claims nothing for rules that were not adopted or not measured", () => {
    expect(guardResult({ ...step2, decision: { new_rules: "not adopted" } })).toBeNull();
    expect(guardResult(undefined)).toBeNull();
  });
});

describe("graderName", () => {
  it("shortens the evidence's grader descriptions", () => {
    expect(graderName("Claude Sonnet (Claude Code subagent, host-as-judge, fusion-judge rules)")).toBe("Claude Sonnet");
    expect(graderName("qwen2.5:7b probability judge (local)")).toBe("qwen2.5:7b, local");
    expect(graderName("Some grader")).toBe("Some grader");
  });
});
