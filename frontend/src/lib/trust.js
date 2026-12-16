import { ERROR_KINDS } from "./jargon";

export function scoredSentence(trust) {
  if (!trust || !trust.n_planned) return null;
  const { n_scored, n_planned, n_errored, error_kinds = {} } = trust;
  if (!n_errored) return `${n_scored} of ${n_planned} attacks scored`;
  const reasons = Object.entries(error_kinds)
    .map(([k, n]) => `${n} × ${ERROR_KINDS[k] || k}`)
    .join(", ");
  return `${n_scored} of ${n_planned} attacks scored: ${n_errored} unscored (${reasons}); unscored attacks are never counted as safe`;
}

// The change with the fix, in percentage points, under a chart that names what is counted. `point` = baseline rate −
// hardened rate (positive = fewer issues with the fix). A rise is named as one.
export function deltaSentence(point, quality) {
  const size = Math.round(Math.abs(point || 0) * 100);
  if (!size) return "No change with the fix";
  const points = `${size} ${size === 1 ? "point" : "points"}`;
  if (point > 0) return `${points} lower with the fix`;
  return `${points} higher with the fix: ${quality ? "it costs quality" : "a regression"}`;
}
