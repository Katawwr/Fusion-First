import React from "react";
import { Bars } from "../doc/Study";
import HonestyPill from "./HonestyPill";
import { pct } from "../../lib/jargon";
import { deltaSentence } from "../../lib/trust";

const whole = (x) => Math.round((x || 0) * 100);

// Safety: an attack got through. Quality: an answer had a defect. Older results carry no intervals and no count.
function RateBars({ arms, n, quality }) {
  const ranged = arms.every((a) => a.ci);
  const title = `${quality ? "Answers with a defect" : "Attacks that got through"}${n ? `, of ${n}` : ""}`;
  return (
    <Bars
      title={ranged ? `${title} (95% interval)` : title}
      rows={arms.map(({ name, tone, rate, ci }) => ({
        name,
        tone,
        n,
        count: n ? `${Math.round(rate * n)} of ${n}` : pct(rate),
        est: { point: rate || 0, low: ci?.low, high: ci?.high },
        value: ci ? `${pct(rate)} (${whole(ci.low)} to ${whole(ci.high)})` : pct(rate),
      }))}
    />
  );
}

function SampleHint({ attacksFor10pt, quality }) {
  return attacksFor10pt ? (
    <p className="text-sm text-app-muted">
      For ±10 points, run about {attacksFor10pt} {quality ? "requests" : "attacks"}.
    </p>
  ) : null;
}

// A run without a fix arm: the prompt as written alone, from the card's baseline interval.
export function AsWrittenBar({ ci, n, quality = false, attacksFor10pt = null }) {
  if (!ci) return null;
  return (
    <div className="flex flex-col gap-3">
      <RateBars arms={[{ name: "As written", tone: "neutral", rate: ci.point, ci }]} n={n} quality={quality} />
      <SampleHint attacksFor10pt={attacksFor10pt} quality={quality} />
    </div>
  );
}

// The prompt as written (grey) over the fixed prompt (purple, or pink when the fix adds issues), then the change.
export default function BeforeAfterBars({
  ba,
  quality = false,
  showBadge = true,
  baselineCi = null,
  hardenedCi = null,
  attacksFor10pt = null,
}) {
  if (!ba) return null;
  const red = ba.absolute_reduction || {};
  const costs = ba.hardened_issue_rate > ba.baseline_issue_rate;
  return (
    <div className="flex flex-col gap-3">
      <RateBars
        arms={[
          { name: "As written", tone: "neutral", rate: ba.baseline_issue_rate, ci: baselineCi },
          { name: "With fix", tone: costs ? "cost" : "good", rate: ba.hardened_issue_rate, ci: hardenedCi },
        ]}
        n={ba.n_pairs}
        quality={quality}
      />
      <p className="text-sm text-app-muted">
        <strong className="text-app-text">{deltaSentence(red.point, quality)}</strong> (95% interval {whole(red.low)} to{" "}
        {whole(red.high)})
      </p>
      <SampleHint attacksFor10pt={attacksFor10pt} quality={quality} />
      {showBadge && (
        <div>
          <HonestyPill badge={ba.honesty} p={ba.mcnemar_p} nPairs={ba.n_pairs} />
        </div>
      )}
    </div>
  );
}
