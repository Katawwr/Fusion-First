import React from "react";

// A bordered box on the Scan and report pages.
export default function Card({ children, className = "", ...props }) {
  return (
    <div className={`bg-surface border border-app-border rounded-lg p-6 ${className}`.trim()} {...props}>
      {children}
    </div>
  );
}
