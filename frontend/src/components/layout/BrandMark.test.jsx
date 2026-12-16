import { readFileSync } from "node:fs";
import React from "react";
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import BrandMark from "./BrandMark";

// The brand mark, pixel by pixel: an F joined to a second F, one pixel knocked out of the second one's stem.
const FF = [
  "##########",
  "##########",
  "##...##...",
  "##...##...",
  "#########.",
  "#########.",
  "##........",
  "##...##...",
  "##...##...",
  "##...##...",
];

// Whether a point is inside a path of absolute M, H, V and Z commands (even-odd rule).
function inside(d, x, y) {
  let hit = false;
  for (const outline of d.split("Z").filter(Boolean)) {
    const points = [];
    for (const [, cmd, a, b] of outline.matchAll(/([MHV])([\d.]+)(?: ([\d.]+))?/g)) {
      const [px, py] = points.at(-1) || [];
      points.push(cmd === "M" ? [Number(a), Number(b)] : cmd === "H" ? [Number(a), py] : [px, Number(a)]);
    }
    points.forEach(([x1, y1], i) => {
      const [x2, y2] = points[(i + 1) % points.length];
      if (x1 === x2 && y1 > y !== y2 > y && x < x1) hit = !hit;
    });
  }
  return hit;
}

describe("BrandMark", () => {
  it("draws the FF pixels as one shape, so no renderer can show gaps between them", () => {
    const { container } = render(<BrandMark />);
    expect(container.querySelectorAll("rect")).toHaveLength(1); // the purple tile
    expect(container.querySelectorAll("path")).toHaveLength(1);
    const d = container.querySelector("path").getAttribute("d");
    const drawn = FF.map((row, r) => [...row].map((_, c) => (inside(d, 14 + 3.6 * (c + 0.5), 14 + 3.6 * (r + 0.5)) ? "#" : ".")).join(""));
    expect(drawn).toEqual(FF);
  });

  it("is the same shape as the icon file", () => {
    const { container } = render(<BrandMark />);
    const file = readFileSync("public/ff.svg", "utf-8");
    expect(file.match(/<path[^>]* d="([^"]+)"/)?.[1]).toBe(container.querySelector("path").getAttribute("d"));
    expect(file.match(/<rect/g)).toHaveLength(1);
  });
});
