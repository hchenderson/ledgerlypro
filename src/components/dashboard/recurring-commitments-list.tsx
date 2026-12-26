"use client";

import React, { useMemo } from "react";
import { addDays, parseISO, format, startOfDay } from "date-fns";
import type { ForecastTx } from "@/forecast/expandRecurringBetween";

const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

type Row = {
  dateKey: string; // YYYY-MM-DD
  dateLabel: string;
  expenseTotal: number;
  incomeTotal: number;
  items: ForecastTx[];
};

export function RecurringCommitmentsList({
  recurringFuture,
  start = new Date(),
}: {
  recurringFuture: ForecastTx[];
  start?: Date;
}) {
  const rows = useMemo(() => {
    const startDay = startOfDay(start);
    const end = addDays(startDay, 29);
    const startKey = format(startDay, "yyyy-MM-dd");
    const endKey = format(end, "yyyy-MM-dd");

    const inRange = recurringFuture.filter((t) => {
      const k = format(parseISO(t.date), "yyyy-MM-dd");
      return k >= startKey && k <= endKey;
    });

    const map = new Map<string, Row>();

    for (const t of inRange) {
      const dateKey = format(parseISO(t.date), "yyyy-MM-dd");
      const dateLabel = format(parseISO(t.date), "EEE, MMM d");
      const prev =
        map.get(dateKey) ??
        { dateKey, dateLabel, expenseTotal: 0, incomeTotal: 0, items: [] };

      if (t.type === "expense") prev.expenseTotal += t.amount;
      else prev.incomeTotal += t.amount;

      prev.items.push(t);
      map.set(dateKey, prev);
    }

    return Array.from(map.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }, [recurringFuture, start]);

  if (!rows.length) {
    return <p className="text-[0.9375rem] text-muted-foreground">Nothing is scheduled in the next 30 days.</p>;
  }

  return (
    <table className="w-full text-[length:var(--table-text)]">
      <caption className="sr-only">Scheduled income and payments by date</caption>
      <tbody>
        {rows.flatMap((row) =>
          row.items.map((item, index) => (
            <tr key={item.id} className="border-b last:border-b-0">
              <td className="w-24 whitespace-nowrap py-[var(--row-y)] align-top text-muted-foreground">
                {index === 0 ? row.dateLabel : <span className="sr-only">{row.dateLabel}</span>}
              </td>
              <td className="py-[var(--row-y)] pr-3">{item.description?.replace(/^\(Forecast\)\s*/, "") || "Recurring item"}</td>
              <td className="whitespace-nowrap py-[var(--row-y)] text-right align-top">
                {item.type === "income" ? "+" : "−"}
                {currency.format(item.amount)}
              </td>
            </tr>
          )),
        )}
      </tbody>
    </table>
  );
}
