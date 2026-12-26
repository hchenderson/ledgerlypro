"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { formatWholeMoney } from "@/lib/format-money";
import type { MonthPoint } from "@/lib/home-summary";

const axisMoney = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});

const SERIES = [
  { key: "income", label: "Income", color: "hsl(var(--chart-1))" },
  { key: "expenses", label: "Expenses", color: "hsl(var(--chart-2))" },
] as const;

export function CashFlowChart({ months }: { months: MonthPoint[] }) {
  const average = (key: "income" | "expenses") =>
    months.reduce((sum, month) => sum + month[key], 0) / Math.max(1, months.length);
  const tick = { fill: "hsl(var(--muted-foreground))", fontSize: 13 };

  return (
    <div>
      <div className="h-60" role="img" aria-label="Income and expenses for each of the last 12 full months. The same figures are in the table below.">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={months} margin={{ top: 8, right: 0, bottom: 0, left: 0 }} barGap={2} barCategoryGap="22%">
            <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
            <XAxis dataKey="label" tick={tick} tickLine={false} axisLine={{ stroke: "hsl(var(--rule))" }} minTickGap={14} />
            <YAxis tick={tick} tickLine={false} axisLine={false} width={52} tickFormatter={(value) => axisMoney.format(Number(value))} />
            <Tooltip
              cursor={{ fill: "hsl(var(--muted))" }}
              content={({ active, payload }) => {
                const month = payload?.[0]?.payload as MonthPoint | undefined;
                if (!active || !month) return null;
                return (
                  <div className="rounded-md border border-rule bg-popover px-3 py-2 text-sm text-popover-foreground">
                    <p className="font-semibold">{month.fullLabel}</p>
                    {[["Income", month.income], ["Expenses", month.expenses], ["Net", month.net]].map(([label, value]) => (
                      <p key={label} className="flex justify-between gap-6 tabular-nums">
                        <span>{label}</span><span>{formatWholeMoney(Number(value))}</span>
                      </p>
                    ))}
                  </div>
                );
              }}
            />
            {SERIES.map(({ key, color }) => (
              <Bar key={key} dataKey={key} fill={color} radius={[2, 2, 0, 0]} maxBarSize={18} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-[0.9375rem]">
        {SERIES.map(({ key, label, color }) => (
          <li key={key} className="flex items-baseline gap-2">
            <span className="h-2.5 w-2.5" style={{ backgroundColor: color }} aria-hidden="true" />
            {label}, monthly average
            <span className="tabular-nums text-muted-foreground">{formatWholeMoney(average(key))}</span>
          </li>
        ))}
      </ul>
      <details className="mt-2 text-[0.9375rem]">
        <summary className="text-link w-fit cursor-pointer">Show the figures</summary>
        <table className="mt-2 w-full">
          <thead>
            <tr className="border-b border-rule text-sm text-muted-foreground">
              <th className="py-1 text-left font-medium">Month</th>
              <th className="py-1 text-right font-medium">Income</th>
              <th className="py-1 text-right font-medium">Expenses</th>
              <th className="py-1 text-right font-medium">Net</th>
            </tr>
          </thead>
          <tbody>
            {months.map((month) => (
              <tr key={month.key} className="border-b">
                <td className="py-1">{month.fullLabel}</td>
                <td className="py-1 text-right">{formatWholeMoney(month.income)}</td>
                <td className="py-1 text-right">{formatWholeMoney(month.expenses)}</td>
                <td className="py-1 text-right">{formatWholeMoney(month.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
