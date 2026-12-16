// Formatting for generated evidence (frontend/src/content/evidence.json). Rates are in [0, 1].

export function pct(x) {
  return x === null || x === undefined ? "–" : `${Math.round(x * 100)}%`;
}

// "Claude Sonnet (Claude Code subagent, ...)" -> the model, plus ", local" for a local grader.
export function graderName(g) {
  if (!g) return g;
  const local = /probability judge/.test(g);
  const name = g.replace(/\s*\(.*?\)\s*/g, " ").replace(/\s*probability judge\s*/, " ").trim();
  return local ? `${name}, local` : name;
}

// The Scan page's Guard step: the adopted rules' pre-registered result, with counts. Unadopted or unmeasured rules
// claim nothing.
export function guardResult(step2) {
  if (step2?.decision?.new_rules !== "adopted") return null;
  const { fusion: f } = step2.systems;
  return (
    `Pre-registered test on ${step2.models.join(" and ")}: it stopped ${pct(f.recall.point)} of attacks ` +
    `(${f.stopped} of ${f.attacks}) and wrongly blocked ${pct(f.over_block.point)} of clean transcripts (${f.blocked} of ${f.clean}).`
  );
}
