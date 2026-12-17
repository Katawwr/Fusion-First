import React from "react";
import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import evidence from "../content/evidence.json";
import content from "../content/integrations.json";
import { Doc, DocHeader, DocSection, Terms } from "../components/doc";
import { Steps } from "../components/doc/RunLocally";
import { Bars, Study } from "../components/doc/Study";
import { headline, limitations } from "../lib/overview";
import { HOME_STUDIES, reportLink, studies } from "../lib/studies";

// Every number is rendered from the generated evidence (content/evidence.json); the page source carries none.

const TITLE = "Fusion First: Measure and guard AI agents";
const SUMMARY =
  "Attack your AI agent, grade safety and quality with a grader measured in every run, and guard it at runtime. Built for open-weight models.";

const local = content.sections.find((s) => s.id === "local");

const HOW = [
  {
    term: "Attack",
    text: "Fusion runs OWASP-mapped attacks and ordinary tasks against your prompt, on the model you use.",
  },
  {
    term: "Grade",
    text:
      "A model from another family grades the replies, by default Claude. Every run tests that grader with blind " +
      "known-answer questions; if it falls short, the grade is withheld.",
  },
  {
    term: "Guard",
    text: "At runtime it redacts secrets in replies and blocks a tool call that the user's own request does not cover.",
  },
  {
    term: "Prove",
    text:
      "Every rate has a 95% interval. Studies marked pre-registered set their pass mark before scoring, and a miss is " +
      "reported as a miss.",
  },
];

// The only large figures are the guard's own rates. Another tool's rate appears only as a bar under its name.
function Headline({ data }) {
  if (!data) return null;
  return (
    <figure className="headline">
      <dl className="headline-stats">
        {data.stats.map((s) => (
          <div key={s.label} className={`headline-stat headline-stat--${s.tone}`}>
            <dt>{s.label}</dt>
            <dd className="headline-value">{s.value}</dd>
            {s.notes.map((n) => (
              <dd key={n} className="headline-note">
                {n}
              </dd>
            ))}
          </div>
        ))}
      </dl>
      <Bars title={`Share of the same ${data.attacks} attacks stopped`} rows={data.tools} intervals={false} />
      <p className="headline-text">
        <b>Cost.</b> {data.cost}
      </p>
      <p className="headline-text">
        <b>Scope.</b> {data.scope}
      </p>
    </figure>
  );
}

export default function Landing() {
  const all = studies(evidence);
  return (
    <>
      <Helmet>
        <title>{TITLE}</title>
        <meta
          name="description"
          content="Fusion First attacks your AI agent, grades safety and quality with a grader whose accuracy is measured in every run, and adds a runtime guard that redacts secrets and blocks tool calls the user did not ask for. Every rate carries a 95% interval. Built for open-weight models."
        />
        <meta
          name="keywords"
          content="AI agent evaluation, LLM safety testing, LLM quality evals, prompt injection testing, OWASP LLM Top 10, agentic AI security, open-weight model testing, Ollama, LLM red teaming, AI guardrails, instruction following"
        />
        <meta property="og:title" content={TITLE} />
        <meta property="og:description" content={SUMMARY} />
        <meta property="og:type" content="website" />
        <meta property="og:url" content="https://fusion-first-testing.com" />
        <meta
          property="og:image"
          content="https://fusion-first-testing.com/og-image.png"
        />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={TITLE} />
        <meta name="twitter:description" content={SUMMARY} />
        <link rel="canonical" href="https://fusion-first-testing.com" />
        <script type="application/ld+json">
          {JSON.stringify({
            "@context": "https://schema.org",
            "@type": "SoftwareApplication",
            name: "Fusion First",
            description:
              "Safety and quality evaluation and a runtime guard for AI agents. Attacks the agent, grades the transcripts with a grader whose accuracy is measured, and at runtime redacts leaked secrets and blocks unrequested tool calls. Built for open-weight models.",
            applicationCategory: "DeveloperApplication",
            operatingSystem: "Windows, macOS, Linux",
            offers: {
              "@type": "Offer",
              price: "0",
              priceCurrency: "USD",
              description: "Free demo scan; free local testing of your own open-weight models",
            },
          })}
        </script>
      </Helmet>

      <Doc>
        <DocHeader title="Measured evaluation and a runtime guard for AI agents">
          <p>
            Fusion First tests an agent with OWASP-mapped attacks and ordinary tasks, grades safety and quality, and
            reports each rate with a 95% interval and the grader&apos;s measured accuracy. A runtime guard redacts
            secrets and blocks tool calls the user did not ask for.
          </p>
          <div className="actions mt-6">
            <Link to="/scan" className="action action--primary">
              Run Demo
            </Link>
            <Link to="/use#local" className="action">
              Run Locally
            </Link>
            <Link to="/trust" className="action">
              Evidence
              <ArrowRight size={15} aria-hidden />
            </Link>
          </div>
        </DocHeader>
        <Headline data={headline(evidence)} />

        <DocSection id="how" title="How It Works">
          <Terms items={HOW} />
        </DocSection>

        <DocSection
          id="results"
          title="Results"
          lead="Purple is Fusion, pink a cost, grey the comparison. Thin lines are 95% intervals."
        >
          <div className="studies studies--4">
            {HOME_STUDIES.filter((id) => all[id]).map((id) => (
              <Study key={id} study={all[id]} />
            ))}
          </div>
          <div className="actions">
            <Link to="/trust" className="action">
              All Results
            </Link>
            <a href={reportLink()} target="_blank" rel="noopener noreferrer" className="action">
              Full Report on GitHub
            </a>
          </div>
        </DocSection>

        <DocSection id="limits" title="Limits">
          <Terms items={limitations(evidence).slice(0, 4)} />
        </DocSection>

        <DocSection
          id="run-locally"
          title="Run Locally"
          lead={
            "This site's demo replays recorded responses. Installed, Fusion tests a live target: an Ollama model, an " +
            "OpenAI-compatible server, a hosted API or your own program."
          }
        >
          <Steps steps={local.steps.slice(0, 1)} narrow />
          <div className="actions">
            <Link to="/use" className="action">
              Plugin, Command Line, Guard, MCP and CI
            </Link>
          </div>
        </DocSection>
      </Doc>
    </>
  );
}
