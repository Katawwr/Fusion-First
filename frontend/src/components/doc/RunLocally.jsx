import React from "react";
import content from "../../content/integrations.json";
import { Code, Inline, LONG_CODE, Terms } from "./index";

// Commands and spec strings come from integrations.json, which tests/test_docs_commands.py parses with
// the real CLI.

// A file to copy takes a column of its own beside the short commands.
export function Steps({ steps }) {
  return (
    <div className={`steps steps--${steps.length > 3 ? 2 : steps.length}`}>
      {steps.map((step) => (
        <div key={step.label} className={step.code.split("\n").length > LONG_CODE ? "step--long" : undefined}>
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
