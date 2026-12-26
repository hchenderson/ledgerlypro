"use client";

import type { ReactNode } from "react";

import { formatMoney } from "@/lib/format-money";
import { cn } from "@/lib/utils";

/** For a change column: +$143.20, −$807.00, $0.00. */
export function moneyChange(value: number) {
  return `${value > 0.004 ? "+" : ""}${formatMoney(Math.abs(value) < 0.005 ? 0 : value)}`;
}

/** The sheet every report is set on. It prints as it reads. */
export function ReportDocument({
  id,
  title,
  facts,
  layout,
  contents,
  children,
}: {
  id: string;
  title: string;
  /** Period, scope and freshness, one line each. */
  facts: ReactNode[];
  layout?: string;
  contents?: { id: string; label: string }[];
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-10">
      <article
        id={id}
        data-layout={layout}
        aria-labelledby={`${id}-title`}
        className="report-sheet w-full min-w-0 max-w-[58rem] border-rule sm:border sm:bg-card sm:px-10 sm:py-9"
      >
        <header className="border-b-2 border-foreground pb-4">
          <h2 id={`${id}-title`} className="break-words font-document text-[1.625rem] font-semibold leading-tight">
            {title}
          </h2>
          <div className="mt-2 space-y-0.5 text-[0.9375rem] text-muted-foreground">
            {facts.map((fact, index) => (
              <p key={index} className={cn(index === 0 && "text-base text-foreground")}>{fact}</p>
            ))}
          </div>
        </header>
        {children}
      </article>
      {contents && contents.length > 3 ? (
        <nav aria-label="In this report" className="sticky top-20 hidden w-44 shrink-0 text-sm xl:block print:hidden">
          <ul className="space-y-1.5">
            {contents.map((item) => (
              <li key={item.id}>
                <a href={`#${item.id}`} className="text-muted-foreground hover:text-foreground hover:underline">
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </div>
  );
}

export function ReportSection({
  id,
  title,
  note,
  actions,
  children,
  ...data
}: {
  id: string;
  title: string;
  note?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  [key: `data-${string}`]: string | number | undefined;
}) {
  return (
    <section aria-labelledby={id} className="report-section pt-9" {...data}>
      <div className="report-section-heading mb-2 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h3 id={id} className="scroll-mt-24 font-document text-lg font-semibold">{title}</h3>
          {note ? <p className="mt-0.5 max-w-prose text-sm text-muted-foreground">{note}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2 print:hidden">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

export type ReportColumn = {
  label: string;
  numeric?: boolean;
  /** Left out on a phone, where the first and last figures matter most. */
  wide?: boolean;
};

export type ReportRow = {
  key: string;
  cells: ReactNode[];
  /** Indents the first cell. */
  depth?: number;
  /** A subtotal or total: ruled above and set in bold. */
  total?: boolean;
};

export function ReportTable({
  label,
  columns,
  rows,
}: {
  label: string;
  columns: ReportColumn[];
  rows: ReportRow[];
}) {
  const cellClass = (column: ReportColumn, index: number) =>
    cn(
      "px-0 py-[var(--row-y)] align-baseline",
      index > 0 && "pl-4",
      column.numeric ? "whitespace-nowrap text-right tabular-nums" : "text-left",
      column.wide && "hidden sm:table-cell print:table-cell",
    );
  return (
    <table aria-label={label} className="w-full border-collapse text-[length:var(--table-text)]">
      <thead>
        <tr className="border-b border-rule text-sm text-muted-foreground">
          {columns.map((column, index) => (
            <th key={column.label} scope="col" className={cn(cellClass(column, index), "font-normal")}>
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} className={cn(row.total ? "border-y border-foreground font-semibold" : "border-b")}>
            {columns.map((column, index) =>
              index === 0 ? (
                <th
                  key={column.label}
                  scope="row"
                  className={cn(cellClass(column, index), "break-words", row.total ? "font-semibold" : "font-normal")}
                  style={row.depth ? { paddingLeft: `${row.depth * 1.25}rem` } : undefined}
                >
                  {row.cells[index]}
                </th>
              ) : (
                <td key={column.label} className={cellClass(column, index)}>{row.cells[index]}</td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Share of the total, with a bar when the reader asked for one. */
export function ShareCell({ share, bar }: { share: number; bar: boolean }) {
  return (
    <span className="inline-flex items-baseline justify-end gap-3">
      {bar ? (
        <span aria-hidden="true" className="hidden h-1.5 w-24 self-center bg-muted md:block print:block">
          <span className="block h-1.5 bg-chart-1" style={{ width: `${Math.min(100, Math.max(0, share))}%` }} />
        </span>
      ) : null}
      <span className="w-12">{share.toFixed(1)}%</span>
    </span>
  );
}
