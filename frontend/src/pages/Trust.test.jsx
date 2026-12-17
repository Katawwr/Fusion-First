import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import Trust from "./Trust";
import evidence from "../content/evidence.json";
import { limitations } from "../lib/overview";
import { studies, TRUST_SECTIONS } from "../lib/studies";

const renderTrust = (props) =>
  render(
    <HelmetProvider>
      <MemoryRouter>
        <Trust {...props} />
      </MemoryRouter>
    </HelmetProvider>,
  );
const headings = (level) => screen.getAllByRole("heading", { level }).map((h) => h.textContent);

describe("Trust page", () => {
  it("names the page in the browser tab", async () => {
    renderTrust();
    await waitFor(() => expect(document.title).toBe("How far to trust Fusion | Fusion First"));
  });

  it("goes from what the guard stops to what is not covered, with a link to each part", () => {
    renderTrust();
    const titles = [...TRUST_SECTIONS.map((s) => s.title), "Limits"];
    expect(headings(2)).toEqual(titles);
    const nav = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
    expect(nav.map((a) => a.textContent)).toEqual(titles);
    for (const a of nav) expect(document.querySelector(a.getAttribute("href"))).not.toBeNull();
  });

  it("gives every study its result and a link to the full one", () => {
    renderTrust();
    const all = Object.values(studies(evidence));
    for (const s of all) {
      const region = screen.getByRole("region", { name: s.title });
      expect(region).toHaveTextContent(s.text.replaceAll("`", ""));
      expect(within(region).getAllByRole("link")).toHaveLength(s.links.length);
    }
    expect(headings(3)).toHaveLength(all.length);
    expect(screen.getByRole("link", { name: "Full Report on GitHub" }).getAttribute("href")).toMatch(/TRUST_REPORT\.md$/);
  });

  it("says once what the colours, the thin lines and pre-registered mean", () => {
    renderTrust();
    const lead = screen.getByRole("heading", { level: 1 }).parentElement;
    expect(lead).toHaveTextContent(/Purple is Fusion, pink a cost, grey the comparison; thin lines are 95% intervals\./);
    expect(lead).toHaveTextContent(/A pre-registered study fixed its method, and any pass mark, before scoring\./);
  });

  it("is charts, not tables and small print", () => {
    const { container } = renderTrust();
    expect(container.querySelector("table")).toBeNull();
    for (const p of container.querySelectorAll("p, dd, li, figcaption")) expect(p.textContent.length, p.textContent).toBeLessThan(300);
    const charts = screen.getAllByRole("img").map((el) => el.getAttribute("aria-label"));
    for (const start of ["Guard trade-off", "Transcripts where only one guard acted", "F1 of grader"]) {
      expect(charts.some((l) => l.startsWith(start)), start).toBe(true);
    }
    expect(charts.length).toBeGreaterThan(5); // the prompt fix adds a panel per experiment
  });

  it("states the limits as a plain list (owner, 2026-12-17)", () => {
    renderTrust();
    const region = screen.getByRole("region", { name: "Limits" });
    expect(region.querySelector("dl")).toBeNull();
    const items = [...region.querySelectorAll("ul.plain-list > li")];
    expect(items.map((li) => li.firstElementChild.textContent)).toEqual(limitations(evidence).map((l) => `${l.term}.`));
    limitations(evidence).forEach(({ text }, i) => expect(items[i]).toHaveTextContent(text));
  });

  it("leaves out a section with no study in the evidence", () => {
    renderTrust({ evidence: { ...evidence, judge_accuracy: [], claims_v3: null, rubric_vs_plain: null } });
    expect(headings(2)).not.toContain("Grader Accuracy");
    expect(headings(2)).toContain("Attacks Stopped");
  });

  it("gives a row of its own to a study whose charts differ in form or fill from its neighbours' (owner, 2026-12-17)", () => {
    const { container } = renderTrust();
    const ids = (selector) =>
      [...container.querySelectorAll(selector)].map((el) => el.closest(".study").querySelector("h3").id.replace("study-", ""));
    expect(ids(".study--wide")).toEqual(["detectors", "llama_guard", "grader", "content_stage", "prompt_fix"]);
    expect(ids(".study-charts--stack")).toEqual(["llama_guard", "grader"]); // one centred column, one chart under the other
    expect(container.querySelector("#grader .studies")).toHaveClass("studies--2");
  });
});
