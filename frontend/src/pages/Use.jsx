import React from "react";
import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import content from "../content/integrations.json";
import { Doc, DocHeader, DocSection, Inline, PageNav } from "../components/doc";
import { Steps, Targets } from "../components/doc/RunLocally";

// Every command here is parse-tested against the CLI (tests/test_docs_commands.py reads the same JSON).
export default function Use() {
  return (
    <Doc>
      <Helmet>
        <title>Use Fusion | Fusion First</title>
        <meta
          name="description"
          content="Run Fusion First locally: web app, Claude Code plugin, command line, runtime guard, MCP server and CI."
        />
      </Helmet>
      <DocHeader title="Use Fusion">
        <p>
          Runs on your machine. Without installing anything, try the{" "}
          <Link to="/scan" className="text-link">
            demo scan
          </Link>
          , which replays recorded responses.
        </p>
      </DocHeader>
      <PageNav sections={content.sections} />

      {content.sections.map((s) => (
        <DocSection key={s.id} id={s.id} title={s.title} badge={s.badge}>
          <Steps steps={s.steps} />
          {s.id === "local" && (
            <>
              <h3 className="doc-h3">Targets</h3>
              <Targets />
              <p className="section-note">
                <Inline text={content.grader} />
              </p>
            </>
          )}
        </DocSection>
      ))}
    </Doc>
  );
}
