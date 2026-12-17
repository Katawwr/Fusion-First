import React, { useId } from "react";
import { pct } from "../../lib/evidence";
import { reportLink } from "../../lib/studies";
import { Inline } from "./index";

// Named bars on a 0 to 100% scale: purple is Fusion, pink a cost, grey the comparison. The thin line on a bar is its
// 95% interval; the count and the interval are in its tooltip. `of` = what every bar is a share of, for the title,
// and `note` follows it. A row can word its own `value`, and one with no interval is drawn without it.
export function Bars({ title, of, note, rows, text, intervals = true }) {
  const id = useId();
  const counted = rows.some((r) => r.n !== rows[0].n); // a share of different totals: each says its own
  return (
    <div>
      <p id={id} className="bars-title">
        {title}
        {of ? <> <span className="whitespace-nowrap">(n = {of})</span></> : null}
        {note ? ` ${note}` : null}
      </p>
      <ul className="bars" aria-labelledby={id}>
        {rows.map(({ name, tone, n, count, est, value }) => {
          const ranged = est.low != null;
          const range = ranged ? ` (95% interval ${pct(est.low)} to ${pct(est.high)})` : "";
          return (
            <li key={name} className={`bar--${tone}`} title={`${name}: ${count}${range}`}>
              <span>{name}</span>
              <span className="bar-track" aria-hidden>
                <span className="bar-fill" style={{ width: `${est.point * 100}%` }} />
                {intervals && ranged && (
                  <span className="bar-interval" style={{ left: `${est.low * 100}%`, width: `${(est.high - est.low) * 100}%` }} />
                )}
              </span>
              <span className="bar-value">{value || (counted ? `${pct(est.point)} of ${n}` : pct(est.point))}</span>
            </li>
          );
        })}
      </ul>
      {text && <p className="bars-text">{text}</p>}
    </div>
  );
}

// `registered` is true, false, or the name of the only part that was.
function registration(registered) {
  if (!registered) return "Not pre-registered";
  return registered === true ? "Pre-registered" : `Pre-registered for ${registered} only`;
}

// A study from lib/studies.js: its result in a sentence or two, its charts, and where to read it in full. `children`
// replaces the bars where the page draws the study another way; `wide` gives it a row of its own.
export function Study({ study, wide = false, children }) {
  const id = `study-${study.id}`;
  return (
    <section className={`study${wide ? " study--wide" : ""}`} aria-labelledby={id}>
      <h3 id={id} className="study-title">
        {study.title}
      </h3>
      <p className="study-text">
        <Inline text={study.text} />
      </p>
      {children ||
        (study.charts.length > 0 && (
          <div className="study-charts">
            {study.charts.map((c) => (
              <Bars key={c.title} {...c} />
            ))}
          </div>
        ))}
      <p className="study-links">
        {registration(study.registered)}:{" "}
        {study.links.map((l, i) => (
          <React.Fragment key={l.anchor}>
            {i > 0 && ", "}
            <a href={reportLink(l.anchor)} target="_blank" rel="noopener noreferrer" className="text-link">
              {l.label}
            </a>
          </React.Fragment>
        ))}
      </p>
    </section>
  );
}
