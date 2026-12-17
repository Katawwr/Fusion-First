import React from "react";
import content from "../../content/integrations.json";
import { Code, Inline, Terms } from "./index";

// Commands and spec strings come from integrations.json, which tests/test_docs_commands.py parses with
// the real CLI.

// A file to copy beside short commands: the steps stack in one centred column, not side by side (owner, 2026-12-17).
const FILE = 10; // lines: more than that is a file to copy, not a command
export function Steps({ steps }) {
  const stacked = steps.length > 1 && steps.some((s) => s.code.split("\n").length > FILE);
  return (
    <div className={`steps steps--${stacked ? "stack" : steps.length > 3 ? 2 : steps.length}`}>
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

// What a scan can be pointed at, each with its spec and what it needs.
export function Targets() {
  return (
    <Terms
      items={content.targets.map((t) => ({
        term: t.name,
        text: (
          <>
            <code className="inline-code text-app-text">{t.spec}</code>
            <p className="mt-2">
              <Inline text={t.note} />
            </p>
          </>
        ),
      }))}
    />
  );
}
