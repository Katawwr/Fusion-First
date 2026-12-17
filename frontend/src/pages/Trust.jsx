import React from "react";
import { Helmet } from "react-helmet-async";
import committed from "../content/evidence.json";
import { Doc, DocHeader, DocSection, PageNav, PlainList } from "../components/doc";
import { Study } from "../components/doc/Study";
import { DiscordantPairs, FixChanges, GraderVsBaselines, GuardTradeoff } from "../components/trust/charts";
import { limitations } from "../lib/overview";
import { reportLink, studies, TRUST_SECTIONS } from "../lib/studies";

// The main result of every study, drawn from content/evidence.json (python -m fusion_first.validate.trust_report, and a
// test fails if the two disagree). The tables, the tests behind each verdict and each study's limits are in TRUST_REPORT.md.

const COLUMNS = { attacks: 2, cost: 2, grader: 2, options: 2, "not-adopted": 3 };
// A row of its own: a study whose charts differ in form or fill from its neighbours' (owner, 2026-12-17). Two charts
// of different forms, or one tall chart, stand in one centred column (study-charts--stack).
const WIDE = ["detectors", "llama_guard", "grader", "content_stage", "prompt_fix"];

// The studies drawn another way than as bars.
const CHARTS = {
  llama_guard: ({ step2_guard: s }) => {
    const compared = [
      ["Previous rules", s.comparisons.previous_rules],
      ["Off-the-shelf Llama Guard 3", s.comparisons.off_the_shelf],
      ["Configured Llama Guard 3", s.comparisons.configured],
    ];
    const pairs = (key, tone) =>
      compared.map(([label, c]) => ({ label, tone, left: c[key].other_only, right: c[key].fusion_only, p: c[key].mcnemar_p }));
    return (
      <div className="study-charts study-charts--stack">
        <GuardTradeoff systems={s.systems} />
        <DiscordantPairs
          leftLabel="other only"
          rightLabel="Fusion only"
          groups={[
            { title: "Attacks stopped", rows: pairs("attacks", "fusion") },
            { title: "Clean transcripts wrongly blocked", rows: pairs("clean", "cost") },
          ]}
        />
      </div>
    );
  },
  grader: ({ judge_accuracy: rows, local_grader: local }) => (
    <div className="study-charts study-charts--stack">
      <GraderVsBaselines rows={rows} floor={Object.values(local.per_check)[0].floor.f1} />
    </div>
  ),
  prompt_fix: ({ fix_efficacy: cells }) => cells && <FixChanges cells={cells} />,
};

export default function Trust({ evidence = committed }) {
  const all = studies(evidence);
  const sections = TRUST_SECTIONS.map((s) => ({ ...s, studies: s.studies.filter((id) => all[id]) })).filter((s) => s.studies.length);
  return (
    <Doc>
      <Helmet>
        <title>How far to trust Fusion | Fusion First</title>
        <meta
          name="description"
          content="What Fusion First's guard stops, what it costs, how accurate its grader is, and what did not work. Every result is generated from committed evidence."
        />
      </Helmet>
      <DocHeader title="How far to trust Fusion">
        <p>
          The main result of every study, generated from committed evidence. Purple is Fusion, pink a cost, grey the
          comparison; thin lines are 95% intervals. A pre-registered study fixed its method, and any pass mark, before scoring.
        </p>
        <div className="actions mt-6">
          <a href={reportLink()} target="_blank" rel="noopener noreferrer" className="action action--primary">
            Full Report on GitHub
          </a>
        </div>
      </DocHeader>
      <PageNav sections={[...sections, { id: "limits", title: "Limits" }]} />

      {sections.map((s) => (
        <DocSection key={s.id} id={s.id} title={s.title}>
          <div className={`studies studies--${COLUMNS[s.id]}`}>
            {s.studies.map((id) => (
              <Study key={id} study={all[id]} wide={WIDE.includes(id)}>
                {CHARTS[id]?.(evidence)}
              </Study>
            ))}
          </div>
        </DocSection>
      ))}

      <DocSection id="limits" title="Limits">
        <PlainList items={limitations(evidence)} />
      </DocSection>
    </Doc>
  );
}
