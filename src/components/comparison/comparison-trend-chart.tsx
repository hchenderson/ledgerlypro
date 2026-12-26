"use client";

import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import type { MonthlyComparisonPoint } from "@/lib/comparison-analytics";
import { formatWholeMoney } from "@/lib/format-money";

export type ComparisonMetric = "net" | "income" | "expenses";

const axisMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const axisTick = { fontSize: 12, fill: "hsl(var(--muted-foreground))" };
const METRIC_LABELS: Record<ComparisonMetric, string> = { net: "net", income: "income", expenses: "spending" };

export function ComparisonTrendChart({ data, primaryYear, comparisonYear, metric, cumulative }: {
  data: MonthlyComparisonPoint[];
  primaryYear: number;
  comparisonYear: number;
  metric: ComparisonMetric;
  cumulative: boolean;
}) {
  const suffix = `${cumulative ? "Cumulative" : ""}${metric[0].toUpperCase()}${metric.slice(1)}`;
  const points = data.map((point) => ({
    month: point.month,
    primary: point[`primary${suffix}` as keyof MonthlyComparisonPoint] as number,
    comparison: point[`comparison${suffix}` as keyof MonthlyComparisonPoint] as number,
  }));

  return (
    <div>
      <div className="h-64 w-full" role="img" aria-label={`${cumulative ? "Running total" : "Monthly"} ${METRIC_LABELS[metric]} for ${primaryYear} and ${comparisonYear}. The figures are in the table below.`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
            <XAxis dataKey="month" tick={axisTick} tickLine={false} axisLine={{ stroke: "hsl(var(--rule))" }} minTickGap={12} />
            <YAxis tickFormatter={(value) => axisMoney.format(Number(value))} tick={axisTick} tickLine={false} axisLine={false} width={56} />
            <ReferenceLine y={0} stroke="hsl(var(--rule))" />
            <Tooltip
              formatter={(value: unknown) => formatWholeMoney(Number(value))}
              contentStyle={{ backgroundColor: "hsl(var(--popover))", border: "1px solid hsl(var(--rule))", borderRadius: "3px", color: "hsl(var(--popover-foreground))", fontSize: 13 }}
              itemStyle={{ color: "hsl(var(--popover-foreground))" }}
              cursor={{ stroke: "hsl(var(--rule))" }}
            />
            <Legend align="left" verticalAlign="top" height={32} iconType="plainline" formatter={(value: string) => <span className="text-sm text-foreground">{value}</span>} />
            <Line type="linear" dataKey="primary" name={String(primaryYear)} stroke="hsl(var(--chart-1))" strokeWidth={2} dot={points.length === 1} isAnimationActive={false} />
            <Line type="linear" dataKey="comparison" name={String(comparisonYear)} stroke="hsl(var(--muted-foreground))" strokeWidth={2} strokeDasharray="5 4" dot={points.length === 1} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-2 text-sm">
        <summary className="min-h-8 cursor-pointer">Monthly figures</summary>
        <table className="mt-1 w-full">
          <thead>
            <tr className="border-b border-rule text-muted-foreground">
              <th scope="col" className="py-1.5 text-left font-medium">Month</th>
              <th scope="col" className="py-1.5 text-right font-medium">{primaryYear}</th>
              <th scope="col" className="py-1.5 text-right font-medium">{comparisonYear}</th>
              <th scope="col" className="py-1.5 text-right font-medium">Change</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.month} className="border-b tabular-nums">
                <th scope="row" className="py-1.5 text-left font-normal">{point.month}</th>
                <td className="py-1.5 text-right">{formatWholeMoney(point.primary)}</td>
                <td className="py-1.5 text-right">{formatWholeMoney(point.comparison)}</td>
                <td className="py-1.5 text-right">{formatWholeMoney(point.primary - point.comparison)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
