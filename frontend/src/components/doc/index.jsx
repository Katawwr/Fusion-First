import React from "react";
import CopyButton from "../ui/CopyButton";

// Building blocks for the document-style pages; styling lives in index.css (.doc, .terms, ...).

// Text with `backticks` around code: the code is set inline and the surrounding spaces are kept.
export function Inline({ text }) {
  return String(text || "")
    .split(/(`[^`]+`)/)
    .map((part, i) =>
      part.startsWith("`") && part.endsWith("`") && part.length > 1 ? (
        <code key={i} className="inline-code">
          {part.slice(1, -1)}
        </code>
      ) : (
        part
      ),
    );
}

// One frame for every page: the window's width, less a gutter (see --page in index.css).
export function Doc({ children }) {
  return <article className="doc">{children}</article>;
}

export function DocHeader({ title, children }) {
  return (
    <header className="doc-header">
      <h1 className="doc-title">{title}</h1>
      {children && <div className="doc-lead">{children}</div>}
    </header>
  );
}

// The page's own sections, for a page long enough to jump around in.
export function PageNav({ sections }) {
  return (
    <nav aria-label="On this page" className="page-nav">
      {sections.map((s) => (
        <a key={s.id} href={`#${s.id}`}>
          {s.title}
        </a>
      ))}
    </nav>
  );
}

export function DocSection({ id, title, badge, lead, children }) {
  return (
    <section id={id} className="doc-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="doc-h2">
        {title}
      </h2>
      {badge && <p className="badge">{badge}</p>}
      {lead && <p className="section-lead">{lead}</p>}
      <div className="section-body">{children}</div>
    </section>
  );
}

// Short named points in columns: up to four in a row, more than that in threes.
export function Terms({ items }) {
  return (
    <dl className="terms" style={{ "--cols": items.length > 4 ? 3 : items.length }}>
      {items.map(({ term, text }) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

// A plain list, one entry under another: the term in bold, then its text (owner, 2026-12-17).
export function PlainList({ items }) {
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

export const LONG_CODE = 20; // lines: more than that scrolls in its own box

// A line too long for its box wraps between words and hangs from its own indentation, so it still reads as one line.
const words = (line) =>
  line.split(/(\S+)/).map((part, i) =>
    part.trim() ? (
      <span key={i} className="code-word">
        {part}
      </span>
    ) : (
      part
    ),
  );

export function Code({ code, label }) {
  const lines = code.split("\n");
  return (
    <div className={`code-block${lines.length > LONG_CODE ? " code-block--long" : ""}`}>
      <div className="flex items-center justify-between gap-3 border-b border-app-border px-3 py-1.5">
        <span className="font-mono text-xs text-app-subtle">{label || ""}</span>
        <CopyButton text={code} label="Copy" />
      </div>
      <pre>
        <code>
          {lines.map((line, i) => (
            <span key={i} className="code-line" style={{ "--indent": line.search(/\S|$/) }}>
              {words(i < lines.length - 1 ? `${line}\n` : line)}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}
