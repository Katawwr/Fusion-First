import React from "react";
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Code, LONG_CODE } from "./index";

describe("Code", () => {
  const code = 'fusion run start --target "cmd:python agent.py" --grader claude-cli\n\n    indented';
  const texts = (container, selector) => [...container.querySelectorAll(selector)].map((e) => e.textContent);

  it("keeps the text exactly as it is copied, with each line its own element", () => {
    const { container } = render(<Code code={code} label="bash" />);
    expect(container.querySelector("pre").textContent).toBe(code);
    expect(texts(container, ".code-line").map((l) => l.trimEnd())).toEqual(code.split("\n"));
  });

  it("keeps each word whole, so a long command never wraps inside an option", () => {
    const { container } = render(<Code code={code} label="bash" />);
    expect(texts(container, ".code-word")).toEqual(code.split(/\s+/));
  });

  it("hangs a wrapped line from its own indentation, so Python still reads as Python", () => {
    const { container } = render(<Code code={code} label="python" />);
    const indents = [...container.querySelectorAll(".code-line")].map((l) => l.style.getPropertyValue("--indent"));
    expect(indents).toEqual(["0", "0", "4"]);
  });

  it("gives only long code a box that scrolls", () => {
    const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i}`).join("\n");
    const scrolls = (n) => render(<Code code={lines(n)} />).container.querySelector(".code-block--long") !== null;
    expect([scrolls(LONG_CODE), scrolls(LONG_CODE + 1)]).toEqual([false, true]);
  });
});
