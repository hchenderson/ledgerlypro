"use client";

import { useMemo } from "react";
import Link from "next/link";

import { ReportDocument, ReportSection, ReportTable } from "@/components/reports/report-document";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useEnvelopes } from "@/hooks/use-envelopes";
import { formatMoney } from "@/lib/format-money";

export function EnvelopeReportView() {
  const { activeYear } = useAuth();
  const { activeEnvelopes, getSummaries, loading } = useEnvelopes();
  const yearStart = new Date(activeYear, 0, 1);
  const yearEnd = new Date(activeYear, 11, 31);
  const summaries = getSummaries({ from: yearStart, to: yearEnd });
  const monthly = useMemo(
    () =>
      Array.from({ length: 12 }, (_, month) => {
        const monthSummaries = getSummaries({
          from: new Date(activeYear, month, 1),
          to: new Date(activeYear, month + 1, 0),
        });
        return {
          label: new Date(activeYear, month, 1).toLocaleDateString(
            "en-US",
            { month: "short" },
          ),
          funded: monthSummaries.reduce(
            (total, summary) => total + summary.funded,
            0,
          ),
          spent: monthSummaries.reduce(
            (total, summary) => total + summary.spent,
            0,
          ),
          released: monthSummaries.reduce(
            (total, summary) => total + summary.released,
            0,
          ),
          endingAvailable: monthSummaries.reduce(
            (total, summary) => total + summary.available,
            0,
          ),
        };
      }),
    [activeYear, getSummaries],
  );
  const funded = summaries.reduce(
    (total, summary) => total + summary.funded,
    0,
  );
  const spent = summaries.reduce(
    (total, summary) => total + summary.spent,
    0,
  );
  const available = summaries.reduce(
    (total, summary) => total + summary.available,
    0,
  );
  const pendingCommitted = summaries.reduce(
    (total, summary) => total + summary.pendingCommitted,
    0,
  );
  const released = summaries.reduce(
    (total, summary) => total + summary.released,
    0,
  );
  const quarterly = Array.from({ length: 4 }, (_, quarter) => {
    const quarterMonths = monthly.slice(quarter * 3, quarter * 3 + 3);
    return {
      label: `Q${quarter + 1}`,
      funded: quarterMonths.reduce((total, month) => total + month.funded, 0),
      released: quarterMonths.reduce((total, month) => total + month.released, 0),
      spent: quarterMonths.reduce((total, month) => total + month.spent, 0),
      endingAvailable: quarterMonths.at(-1)?.endingAvailable ?? 0,
    };
  });

  if (loading) return <p role="status" className="text-muted-foreground">Loading the envelope report…</p>;
  if (activeEnvelopes.length === 0) {
    return <p className="max-w-prose text-muted-foreground">No envelopes yet. Set one up on the <Link href="/budgets" className="text-link text-foreground">Budgets</Link> page.</p>;
  }

  const movement = [
    { label: "Period" },
    { label: "Funded", numeric: true },
    { label: "Released", numeric: true, wide: true },
    { label: "Spent", numeric: true },
    { label: "Available at the end", numeric: true },
  ];
  const movementRow = (row: (typeof quarterly)[number]) => ({
    key: row.label,
    cells: [row.label, formatMoney(row.funded), formatMoney(row.released), formatMoney(row.spent), formatMoney(row.endingAvailable)],
  });

  return (
    <div className="space-y-6">
      <Button variant="outline" className="font-normal print:hidden" onClick={() => window.print()}>Print</Button>
      <ReportDocument
        id="envelope-report"
        title={`Envelopes in ${activeYear}`}
        facts={[`Jan 1, ${activeYear}–Dec 31, ${activeYear}`, "Money set aside for a purpose. Moving it between envelopes is not income or an expense."]}
      >
        <ReportSection
          id="envelope-results"
          title="Each envelope"
          note={pendingCommitted > 0 ? `Pending bank entries will use another ${formatMoney(pendingCommitted)}.` : undefined}
        >
          <ReportTable
            label="Each envelope"
            columns={[
              { label: "Envelope" },
              { label: "Funded", numeric: true, wide: true },
              { label: "Released", numeric: true, wide: true },
              { label: "Spent", numeric: true },
              { label: "Available", numeric: true },
              { label: "Short of target", numeric: true, wide: true },
              { label: "Status", wide: true },
            ]}
            rows={[
              ...summaries.map((summary) => ({
                key: summary.envelope.id,
                cells: [
                  summary.envelope.name,
                  formatMoney(summary.funded),
                  formatMoney(summary.released),
                  formatMoney(summary.spent),
                  <span key="available" className={summary.available < 0 ? "text-destructive" : undefined}>{formatMoney(summary.available)}</span>,
                  formatMoney(summary.targetGap),
                  summary.status === "healthy" ? "On track" : summary.status === "underfunded" ? "Underfunded" : "Overspent",
                ],
              })),
              { key: "total", total: true, cells: ["Total", formatMoney(funded), formatMoney(released), formatMoney(spent), formatMoney(available), "", ""] },
            ]}
          />
        </ReportSection>
        <ReportSection id="envelope-quarters" title="By quarter">
          <ReportTable label="By quarter" columns={movement} rows={quarterly.map(movementRow)} />
        </ReportSection>
        <ReportSection id="envelope-months" title="By month">
          <ReportTable label="By month" columns={movement} rows={monthly.map(movementRow)} />
        </ReportSection>
      </ReportDocument>
    </div>
  );
}
