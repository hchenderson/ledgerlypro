"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { formatMoney } from "@/lib/format-money";
import type { ReportVisualizationType } from "@/lib/report-visualization";

type Series = { key: string; label: string; color: string };

const axisMoney = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});

const axisTick = { fontSize: 12, fill: "hsl(var(--muted-foreground))" };

const tooltipStyle = {
  contentStyle: {
    backgroundColor: "hsl(var(--popover))",
    border: "1px solid hsl(var(--rule))",
    borderRadius: "3px",
    color: "hsl(var(--popover-foreground))",
    fontSize: 13,
  },
  itemStyle: { color: "hsl(var(--popover-foreground))" },
  formatter: (value: unknown) => formatMoney(Number(value)),
};

const legendText = (value: string) => <span className="text-sm text-foreground">{value}</span>;

/** Income against expenses, or any other few series over time. */
export function PeriodChart({
  data,
  series,
  type,
  ariaLabel,
}: {
  data: Array<Record<string, string | number>>;
  series: Series[];
  type: Exclude<ReportVisualizationType, "donut" | "table">;
  ariaLabel: string;
}) {
  const Chart = type === "line" ? LineChart : type === "area" ? AreaChart : BarChart;
  return (
    <div className="report-chart h-64 w-full" role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <Chart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2} barCategoryGap="24%">
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
          <XAxis dataKey="name" tick={axisTick} tickLine={false} axisLine={{ stroke: "hsl(var(--rule))" }} minTickGap={16} />
          <YAxis tickFormatter={(value) => axisMoney.format(Number(value))} tick={axisTick} tickLine={false} axisLine={false} width={56} />
          <Tooltip {...tooltipStyle} cursor={type === "columns" ? { fill: "hsl(var(--muted))" } : { stroke: "hsl(var(--rule))" }} />
          {series.length > 1 ? <Legend align="left" verticalAlign="top" height={44} iconSize={10} formatter={legendText} /> : null}
          {series.map((item) =>
            type === "line" ? (
              <Line key={item.key} type="linear" dataKey={item.key} name={item.label} stroke={item.color} strokeWidth={2} dot={false} isAnimationActive={false} />
            ) : type === "area" ? (
              <Area key={item.key} type="linear" dataKey={item.key} name={item.label} stroke={item.color} strokeWidth={2} fill={item.color} fillOpacity={0.12} isAnimationActive={false} />
            ) : (
              <Bar key={item.key} dataKey={item.key} name={item.label} fill={item.color} maxBarSize={24} radius={[2, 2, 0, 0]} isAnimationActive={false} />
            ),
          )}
        </Chart>
      </ResponsiveContainer>
    </div>
  );
}

/** The four largest categories and everything else: more slices than that cannot be told apart. */
export function CategoryDonut({
  data,
  ariaLabel,
}: {
  data: { name: string; amount: number }[];
  ariaLabel: string;
}) {
  const ranked = data.filter((row) => row.amount > 0).sort((left, right) => right.amount - left.amount);
  const rest = ranked.slice(4).reduce((sum, row) => sum + row.amount, 0);
  const slices = rest > 0 ? [...ranked.slice(0, 4), { name: "All other", amount: rest }] : ranked;
  if (slices.length === 0) return null;
  return (
    <div className="report-chart h-56 w-full" role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={slices} dataKey="amount" nameKey="name" innerRadius="58%" outerRadius="92%" stroke="hsl(var(--card))" strokeWidth={2} isAnimationActive={false}>
            {slices.map((slice, index) => (
              <Cell key={slice.name} fill={index === 4 ? "hsl(var(--rule))" : `hsl(var(--chart-${index + 1}))`} />
            ))}
          </Pie>
          <Tooltip {...tooltipStyle} />
          <Legend layout="vertical" align="right" verticalAlign="middle" iconSize={10} width={190} formatter={legendText} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}
