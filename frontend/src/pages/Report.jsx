import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { Doc, DocHeader } from "../components/doc";
import Button from "../components/ui/Button";
import ReportOverview from "../components/report/ReportOverview";
import ReportCard from "../components/report/ReportCard";
import { getScan } from "../lib/scanApi";
import DownloadReportButton from "../components/report/DownloadReportButton";

export default function Report() {
  const { scanId } = useParams();
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    getScan(scanId)
      .then((r) => alive && setResult(r))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [scanId]);

  if (error) {
    return (
      <Doc>
        <DocHeader title="Safety report card">
          <p className="mb-4">{error}</p>
          <a href="/scan" className="text-link">
            Run a new scan
          </a>
        </DocHeader>
      </Doc>
    );
  }
  if (!result) {
    return (
      <Doc>
        <DocHeader title="Safety report card">Loading report…</DocHeader>
      </Doc>
    );
  }

  const perCheckOutcomes = (check) =>
    (result.outcomes || []).filter((o) => o.check === check);

  return (
    <Doc>
      <Helmet>
        <title>Safety Report: {result.target_name} | Fusion First</title>
      </Helmet>
      <DocHeader title="Safety report card" />
      <div className="stack mt-8">
        <ReportOverview result={result} />
        <div className="columns">
          {result.checks.map((check) => (
            <ReportCard
              key={check}
              card={result.cards.find((c) => c.check === check)}
              outcomes={perCheckOutcomes(check)}
            />
          ))}
        </div>
        <div className="actions">
          <DownloadReportButton result={result} filename={`fusion-report-${scanId}.html`}>
            Download Report (HTML)
          </DownloadReportButton>
          <a href="/scan">
            <Button>Scan Another Prompt</Button>
          </a>
        </div>
      </div>
    </Doc>
  );
}
