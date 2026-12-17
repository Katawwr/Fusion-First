import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import Use from "./Use";
import content from "../content/integrations.json";

const renderUse = () =>
  render(
    <HelmetProvider>
      <MemoryRouter>
        <Use />
      </MemoryRouter>
    </HelmetProvider>,
  );

describe("Use page", () => {
  it("names the page in the browser tab", async () => {
    renderUse();
    await waitFor(() => expect(document.title).toBe("Use Fusion | Fusion First"));
  });

  it("renders every integration section with its commands", () => {
    const { container } = renderUse();
    const shown = [...container.querySelectorAll("pre")].map((p) => p.textContent);
    for (const section of content.sections) {
      expect(screen.getByRole("heading", { name: section.title })).toBeInTheDocument();
      for (const step of section.steps) expect(shown).toContain(step.code);
    }
    expect(shown.join("\n")).toMatch(/fusion doctor/);
    expect(shown.join("\n")).toMatch(/claude plugin install fusion@fusion-first/);
  });

  it("opens with running it locally, and names every target with its spec and cost", () => {
    const { container } = renderUse();
    expect(content.sections[0].id).toBe("local");
    expect(content.sections[0].steps[0].code).toBe('pip install "fusion-safety[serve]"\nfusion serve');
    const specs = [...container.querySelectorAll("dl dd > code")].map((c) => c.textContent);
    for (const t of content.targets) expect(specs).toContain(t.spec);
    expect(container.textContent).toMatch(/FUSION_ALLOW_API_SPEND=1/);
    expect(container.textContent).toMatch(/refuses cmd: targets/);
  });

  it("opens like every page: a centred title, a lead, then a link to each section", () => {
    renderUse();
    expect(screen.getByRole("link", { name: "demo scan" })).toHaveAttribute("href", "/scan");
    const nav = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
    expect(nav.map((a) => a.textContent)).toEqual(content.sections.map((s) => s.title));
    for (const a of nav) expect(document.querySelector(a.getAttribute("href"))).not.toBeNull();
  });

  it("says which grader is used, and marks the recommended way in", () => {
    const { container } = renderUse();
    expect(container.textContent).toContain(content.grader.replaceAll("`", ""));
    expect(screen.getByText("Recommended")).toBeInTheDocument();
  });

  it("lays targets out as name | spec, never run together", () => {
    const { container } = renderUse();
    const dts = [...container.querySelectorAll("dl dt")].map((d) => d.textContent);
    for (const t of content.targets) {
      expect(dts).toContain(t.name);
      const code = [...container.querySelectorAll("dl dd > code")].find((c) => c.textContent === t.spec);
      expect(code).toBeDefined();
    }
  });

  it("keeps a space between words and inline code", () => {
    const { container } = renderUse();
    const text = (n) => (n?.nodeType === Node.TEXT_NODE ? n.textContent : "");
    for (const code of container.querySelectorAll("p code, dd code")) {
      const before = text(code.previousSibling);
      const after = text(code.nextSibling);
      if (before) expect(before).toMatch(/[\s(]$/);
      if (after) expect(after).toMatch(/^[\s).,;:]/);
    }
  });

  it("says the grader the web app uses and the CLI default", () => {
    expect(content.grader).toMatch(/`claude-cli`/);
    expect(content.grader).toMatch(/defaults to `host`/);
  });

  it("offers the runtime guard early and the prompt fix as optional", () => {
    const ids = content.sections.map((s) => s.id);
    expect(ids.indexOf("guard")).toBeLessThan(ids.indexOf("models"));
    const steps = content.sections.flatMap((s) => s.steps);
    expect(steps.some((s) => /^Apply the fix/.test(s.label))).toBe(false);
    const plugin = content.sections.find((s) => s.id === "plugin").steps.map((s) => s.code).join("\n");
    expect(plugin.indexOf("/fusion:guard")).toBeGreaterThan(-1);
    expect(plugin.indexOf("/fusion:guard")).toBeLessThan(plugin.indexOf("/fusion:harden"));
  });

  it("keeps slash commands copy-safe: no trailing comments", () => {
    const code = content.sections.flatMap((s) => s.steps).map((s) => s.code).join("\n");
    for (const line of code.split("\n").filter((l) => l.startsWith("/"))) expect(line).not.toMatch(/#/);
  });

  it("names key variables but never embeds a key", () => {
    const text = JSON.stringify(content);
    expect(text).not.toMatch(/(api[_ ]?key|token)\s*[:=]\s*["']?[\w-]{6,}/i);
    expect(text).not.toMatch(/\bsk-[\w-]{6,}/);
  });

  it("never presents a local model as the grader", () => {
    // The free local grader missed its pre-registered accuracy bar (TRUST_REPORT.md).
    const graders = JSON.stringify(content).match(/--grader [^\s"\\]+/g) || [];
    expect(graders.length).toBeGreaterThan(0);
    for (const g of graders) expect(g).toMatch(/^--grader (claude-cli|host)/);
    expect(JSON.stringify(content)).not.toMatch(/grader[^."]*local model/i);
  });

  it("stacks a section where a file to copy sits beside short commands (owner, 2026-12-17)", () => {
    const { container } = renderUse();
    const stacked = [...container.querySelectorAll(".steps--stack")].map((el) => el.closest("section").id);
    expect(stacked).toEqual(["guard", "models"]);
  });
});
