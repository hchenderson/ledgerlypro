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
import type { ReportVisualizationConfig } from "@/lib/report-visualization";

type Series = { key: string; label: string; color: string };
type FinancialVisualizationProps = {
  data: Array<Record<string, string | number>>;
  series: Series[];
  categoryKey?: string;
  config: ReportVisualizationConfig;
  ariaLabel: string;
};

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function FinancialVisualization({ data, series, categoryKey = "name", config, ariaLabel }: FinancialVisualizationProps) {
  if (data.length === 0) return <p className="flex h-[260px] items-center justify-center text-sm text-muted-foreground">No data for this period.</p>;
  if (config.type === "table") return <div className="max-h-[300px] overflow-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left"><th className="px-2 py-2">Period</th>{series.map((item) => <th key={item.key} className="px-2 py-2 text-right">{item.label}</th>)}</tr></thead><tbody>{data.map((row) => <tr key={String(row[categoryKey])} className="border-b"><td className="px-2 py-2">{String(row[categoryKey])}</td>{series.map((item) => <td key={item.key} className="px-2 py-2 text-right tabular-nums">{currency.format(Number(row[item.key] ?? 0))}</td>)}</tr>)}</tbody></table></div>;
  if (config.type === "donut") {
    const pieData = data.map((row) => ({ name: String(row[categoryKey]), value: Number(row[series[0]?.key] ?? 0) })).filter((row) => row.value !== 0);
    return <div className="h-[260px] w-full" role="img" aria-label={ariaLabel}><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={pieData} dataKey="value" nameKey="name" innerRadius={55} outerRadius={88} paddingAngle={2} isAnimationActive={false}>{pieData.map((row, index) => <Cell key={row.name} fill={`hsl(var(--chart-${(index % 5) + 1}))`} />)}</Pie><Tooltip formatter={(value) => currency.format(Number(value))} />{config.showLegend ? <Legend /> : null}</PieChart></ResponsiveContainer></div>;
  }
  const Chart = config.type === "line" ? LineChart : config.type === "area" ? AreaChart : BarChart;
  return <div className="h-[260px] w-full" role="img" aria-label={ariaLabel}><ResponsiveContainer width="100%" height="100%"><Chart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" className="stroke-muted" /><XAxis dataKey={categoryKey} tickLine={false} axisLine={false} /><YAxis tickFormatter={(value) => currency.format(Number(value))} tickLine={false} axisLine={false} width={68} /><Tooltip formatter={(value) => currency.format(Number(value))} />{config.showLegend ? <Legend /> : null}{series.map((item) => config.type === "line" ? <Line key={item.key} type="monotone" dataKey={item.key} name={item.label} stroke={item.color} strokeWidth={2} dot={false} isAnimationActive={false} /> : config.type === "area" ? <Area key={item.key} type="monotone" dataKey={item.key} name={item.label} stroke={item.color} fill={item.color} fillOpacity={0.18} isAnimationActive={false} /> : <Bar key={item.key} dataKey={item.key} name={item.label} fill={item.color} radius={[4, 4, 0, 0]} isAnimationActive={false} />)}</Chart></ResponsiveContainer></div>;
}
