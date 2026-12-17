import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import Landing from "./Landing";
import evidence from "../content/evidence.json";
import content from "../content/integrations.json";
import { HOME_STUDIES, studies } from "../lib/studies";

const renderLanding = () =>
  render(
    <HelmetProvider>
      <MemoryRouter>
        <Landing />
      </MemoryRouter>
    </HelmetProvider>,
  );

describe("Overview page", () => {
  it("reads as what it is, how it works, results, limits, run it locally", () => {
    renderLanding();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/runtime guard/i);
    const h2 = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(h2).toEqual(["How It Works", "Results", "Limits", "Run Locally"]);
  });

  it("is short: no tables, and no paragraph past a few lines", () => {
    const { container } = renderLanding();
    expect(container.querySelector("table")).toBeNull();
    for (const p of container.querySelectorAll("p, dd, li")) expect(p.textContent.length, p.textContent).toBeLessThan(300);
  });

  it("shows four results, each with its charts and its full study", () => {
    renderLanding();
    const all = studies(evidence);
    for (const id of HOME_STUDIES) {
      const region = screen.getByRole("region", { name: all[id].title });
      expect(region).toHaveTextContent(all[id].text.replaceAll("`", ""));
      expect(within(region).getAllByRole("list")).toHaveLength(2);
      expect(within(region).getByRole("link", { name: "full study" })).toBeInTheDocument();
    }
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(4);
  });

  it("says what did not work and which results were not pre-registered", () => {
    renderLanding();
    expect(screen.getByText(/did not reliably reduce attacks and raised refusals of safe requests/)).toBeInTheDocument();
    const region = (id) => screen.getByRole("region", { name: studies(evidence)[id].title });
    expect(region("prompt_fix")).toHaveTextContent(/Not pre-registered/);
    expect(region("llama_guard")).toHaveTextContent(/Pre-registered/);
  });

  it("shows only the guard's own rates as large figures, with their details beside them", () => {
    const { container } = renderLanding();
    const { sets, control } = evidence.guard_vs_detectors;
    const stats = [...container.querySelectorAll(".headline-stat")];
    const rates = [sets.plain.attacks.systems.fusion, control.systems.fusion];
    expect(stats.map((s) => s.querySelector(".headline-value").textContent)).toEqual(rates.map((r) => `${Math.round(r.point * 100)}%`));
    stats.forEach((s, i) => expect(s.querySelector(".headline-note")).toHaveTextContent(`${rates[i].k} of ${rates[i].n}`));
    expect(container.querySelectorAll(".headline-value")).toHaveLength(2);
  });

  it("compares the tools by name, and states the guard's cost and the scope beneath", () => {
    const { container } = renderLanding();
    const { n } = evidence.guard_vs_detectors.sets.plain.attacks;
    const bars = within(screen.getByRole("list", { name: `Share of the same ${n} attacks stopped` })).getAllByRole("listitem");
    expect(bars.map((b) => b.textContent)).toEqual(["Fusion guard100%", "Llama Guard 356%", "ProtectAI48%", "Prompt Guard 124%"]);
    expect(container.querySelector(".headline")).toHaveTextContent(/Cost\. In a live agent loop .*Scope\. Pre-registered/);
  });

  it("says what pre-registered means, beside the results marked with it", () => {
    renderLanding();
    expect(screen.getByText("Prove").nextSibling).toHaveTextContent(/pre-registered set their pass mark before scoring, and a miss is reported/);
  });

  it("links to the demo, the local setup and the evidence, with no buttons under the results (owner, 2026-12-17)", () => {
    renderLanding();
    expect(screen.getByRole("link", { name: "Run Demo" })).toHaveAttribute("href", "/scan");
    expect(screen.getAllByRole("link", { name: "Run Locally" })[0]).toHaveAttribute("href", "/use#local");
    expect(screen.getByRole("link", { name: /Evidence/ })).toHaveAttribute("href", "/trust");
    expect(screen.queryByRole("link", { name: "All Results" })).toBeNull(); // the header links to Trust and GitHub
    expect(screen.queryByRole("link", { name: "Full Report on GitHub" })).toBeNull();
    expect(screen.getByRole("region", { name: "Results" }).querySelector(".actions")).toBeNull();
  });

  it("keeps a space between words and inline code", () => {
    const { container } = renderLanding();
    for (const code of container.querySelectorAll("dd code, p code")) {
      const prev = code.previousSibling;
      const before = prev?.nodeType === Node.TEXT_NODE ? prev.textContent : "";
      if (before) expect(before).toMatch(/[\s(]$/);
    }
  });

  it("shows how to run it locally, and names every kind of target it takes", () => {
    renderLanding();
    const local = screen.getByRole("region", { name: "Run Locally" });
    expect(local).toHaveTextContent(/pip install "fusion-safety\[serve\]"/);
    expect(content.targets).toHaveLength(4); // a fifth kind belongs in the sentence too
    expect(local).toHaveTextContent(/an Ollama model, an OpenAI-compatible server, a hosted API or your own program/);
    expect(within(local).getByRole("link")).toHaveAttribute("href", "/use");
  });
});
