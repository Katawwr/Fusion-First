import React from "react";
import content from "../../content/integrations.json";
import { Code, Inline, PlainList } from "./index";

// Commands and spec strings come from integrations.json, which tests/test_docs_commands.py parses with
// the real CLI.

// One centred column: every command under the one before, each as wide as the column (owner, 2026-12-17). A lone
// command on another page can sit narrower.
export function Steps({ steps, narrow = false }) {
  return (
    <div className={`steps ${narrow ? "steps--narrow" : "steps--stack"}`}>
      {steps.map((step) => (
        <div key={step.label}>
          <p className="step-label">
            <Inline text={step.label} />
          </p>
          <Code code={step.code} label={step.lang} />
        </div>
      ))}
    </div>
  );
}

// What a scan can be pointed at: each entry opens with the string to pass, then says what it needs.
export function Targets() {
  return <PlainList items={content.targets.map((t) => ({ term: t.name, text: t.note }))} />;
}
