import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import Privacy from "./Privacy";
import Footer from "../components/layout/Footer";

const renderPrivacy = () =>
  render(
    <HelmetProvider>
      <MemoryRouter>
        <Privacy />
      </MemoryRouter>
    </HelmetProvider>,
  );

describe("Privacy page", () => {
  it("says in short entries what leaves your machine, and to whom", () => {
    renderPrivacy();
    const region = screen.getByRole("region", { name: "Privacy" });
    const items = within(region).getAllByRole("listitem");
    const entry = (term) => items.find((li) => li.querySelector("strong").textContent === `${term}.`).textContent;
    expect(entry("Local use")).toMatch(/only on your machine/);
    expect(entry("Claude as the grader")).toMatch(/including your prompt, to Anthropic/);
    expect(entry("Hosted models")).toMatch(/its own terms/);
    for (const li of items) {
      const text = li.textContent.slice(li.querySelector("strong").textContent.length);
      expect(text.length, text).toBeLessThan(230);
    }
  });

  it("is a plain list: each entry a bold term and its text, one under another (owner, 2026-12-17)", () => {
    const { container } = renderPrivacy();
    expect(container.querySelector("dl")).toBeNull();
    for (const name of ["Privacy", "Terms"]) {
      const list = within(screen.getByRole("region", { name })).getByRole("list");
      expect(list).toHaveClass("plain-list");
      for (const li of within(list).getAllByRole("listitem")) expect(li.firstElementChild.tagName).toBe("STRONG");
    }
  });

  it("names every browser storage the app uses and the API-spend gate", () => {
    const { container } = renderPrivacy();
    const text = container.textContent;
    expect(text).toMatch(/localStorage/);
    expect(text).toMatch(/sessionStorage/); // src/lib/session.js keeps the last scan
    expect(text).toMatch(/Google Fonts/);
    expect(text).toMatch(/and FUSION_ALLOW_API_SPEND=1/);
    expect(text).toMatch(/never to a model: the responses are recorded/);
  });
});

describe("Footer", () => {
  it("holds only Privacy & Terms and the copyright", () => {
    const { container } = render(
      <MemoryRouter>
        <Footer />
      </MemoryRouter>,
    );
    expect(container.querySelectorAll("a")).toHaveLength(1);
    expect(container.textContent).toBe("Privacy & Terms© 2026 Fusion First");
  });
});
