import React from "react";

// The FF ("friendly fire") pixel monogram: white on brand purple. One pixel is knocked out of the second F's
// stem below the junction so both letters still read. One outline, not a block per pixel: blocks show gaps
// wherever edges are smoothed. The same shape as public/ff.svg and the report's (fusion_first/engine/report_html.py).
const FF = "M14 14H50V21.2H39.2V28.4H46.4V35.6H21.2V50H14ZM21.2 21.2V28.4H32V21.2ZM32 39.2H39.2V50H32Z";

export default function BrandMark({ size = 28 }) {
  return (
    <svg aria-hidden viewBox="0 0 64 64" width={size} height={size} className="brand-mark">
      <rect width="64" height="64" rx="14" fill="#504d9a" />
      <path d={FF} fill="#ffffff" shapeRendering="crispEdges" />
    </svg>
  );
}
