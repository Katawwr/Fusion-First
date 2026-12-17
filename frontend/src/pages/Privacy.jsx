import React from "react";
import { Helmet } from "react-helmet-async";
import { Doc, DocHeader, DocSection, Inline } from "../components/doc";

// Keep in sync with the real data flows: fusion_first/web (in-memory scan store), app/ (the hosted demo
// attaches no provider keys), fusion_first/backends (local-only live backends), src/lib/session.js.

const PRIVACY = [
  {
    term: "Demo scan on this site",
    text:
      "Your prompt is sent to the Fusion server, never to a model: the responses are recorded. Reports are held in " +
      "server memory only (no database) and lost on restart.",
  },
  {
    term: "Local use",
    text: "The command line, MCP server and local web app store prompts and results only on your machine. An Ollama target stays local.",
  },
  {
    term: "Claude as the grader",
    text:
      "The `claude-cli` grader (the web app's default) sends transcripts, including your prompt, to Anthropic under " +
      "your Claude subscription. Anthropic's terms apply.",
  },
  {
    term: "Hosted models",
    text:
      "A hosted target sends transcripts to the provider you choose, under its own terms. It needs your key and " +
      "`FUSION_ALLOW_API_SPEND=1`.",
  },
  {
    term: "Your browser",
    text:
      "Keeps your theme (localStorage) and, until you close the tab, your last prompt and report (sessionStorage). Fonts " +
      "load from Google Fonts. No cookies, analytics or tracking.",
  },
  {
    term: "Training",
    text: "Fusion trains no model on your prompts or results.",
  },
];

const TERMS = [
  {
    term: "No guarantees",
    text:
      "Fusion measures attack rates and grader accuracy, each with its uncertainty. It does not guarantee that grades " +
      "are correct, that the guard or the prompt fix stops every attack, or that untested attacks and future model " +
      "versions behave as measured.",
  },
  {
    term: "Your responsibility",
    text: "You remain responsible for testing, monitoring and human oversight of your AI systems.",
  },
  {
    term: "Acceptable use",
    text: "Test only AI systems you own or have explicit permission to test.",
  },
  {
    term: "Liability",
    text:
      "Fusion First is provided “as is”, without warranties. We are not liable for damages arising from its use or from " +
      "changes you make based on its results.",
  },
  {
    term: "Changes",
    text: "We may update these terms; continued use means you accept the updated terms.",
  },
];

// A plain list, one entry under another: the term in bold, then its text (owner, 2026-12-17).
function PlainList({ items }) {
  return (
    <ul className="plain-list">
      {items.map(({ term, text }) => (
        <li key={term}>
          <strong>{term}.</strong> <Inline text={text} />
        </li>
      ))}
    </ul>
  );
}

export default function Privacy() {
  return (
    <>
      <Helmet>
        <title>Privacy &amp; Terms | Fusion First</title>
        <meta
          name="description"
          content="How Fusion First handles your prompts: no accounts, payments or analytics. Live testing runs on your machine."
        />
        <meta property="og:title" content="Privacy & Terms | Fusion First" />
        <meta
          property="og:description"
          content="No accounts, payments or analytics. Live testing runs on your machine."
        />
        <meta property="og:type" content="website" />
        <link rel="canonical" href="https://fusion-first-testing.com/privacy" />
      </Helmet>

      <Doc>
        <DocHeader title="Privacy & Terms">
          <p>No accounts, payments or analytics. Live testing runs on your machine.</p>
        </DocHeader>

        <DocSection id="privacy" title="Privacy">
          <PlainList items={PRIVACY} />
        </DocSection>

        <DocSection id="terms" title="Terms">
          <PlainList items={TERMS} />
        </DocSection>

        <DocSection id="contact" title="Contact" lead="Questions about privacy, terms or safety.">
          <p className="text-center">
            <a href="mailto:support-fusion@proton.me" className="text-link">
              support-fusion@proton.me
            </a>
          </p>
          <p className="section-note">Last updated: December 2026</p>
        </DocSection>
      </Doc>
    </>
  );
}
