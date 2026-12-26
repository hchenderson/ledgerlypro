"use client";

import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { format, parseISO } from "date-fns";

import { formatMoney, formatWholeMoney } from "@/lib/format-money";

const axisMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const axisTick = { fontSize: 12, fill: "hsl(var(--muted-foreground))" };

export interface ForecastBalancePoint {
  date: string;
  balance: number;
  range: [number, number];
}

export function ForecastBalanceChart({ data, label }: { data: ForecastBalancePoint[]; label: string }) {
  const belowZero = data.some((point) => point.balance < 0 || point.range[0] < 0);
  return (
    <div className="h-64 w-full" role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
          <XAxis dataKey="date" tickFormatter={(value: string) => format(parseISO(value), "MMM d")} tick={axisTick} tickLine={false} axisLine={{ stroke: "hsl(var(--rule))" }} minTickGap={40} />
          <YAxis domain={["auto", "auto"]} tickFormatter={(value) => axisMoney.format(Number(value))} tick={axisTick} tickLine={false} axisLine={false} width={56} />
          {belowZero ? <ReferenceLine y={0} stroke="hsl(var(--destructive))" /> : null}
          <Tooltip
            labelFormatter={(value: string) => format(parseISO(value), "EEEE, MMM d")}
            formatter={(value: unknown) => Array.isArray(value) ? `${formatWholeMoney(value[0])} to ${formatWholeMoney(value[1])}` : formatMoney(Number(value))}
            contentStyle={{ backgroundColor: "hsl(var(--popover))", border: "1px solid hsl(var(--rule))", borderRadius: "3px", color: "hsl(var(--popover-foreground))", fontSize: 13 }}
            itemStyle={{ color: "hsl(var(--popover-foreground))" }}
            cursor={{ stroke: "hsl(var(--rule))" }}
          />
          <Area type="linear" dataKey="range" name="Range" stroke="none" fill="hsl(var(--chart-1))" fillOpacity={0.14} activeDot={false} isAnimationActive={false} />
          <Line type="linear" dataKey="balance" name="Projected balance" stroke="hsl(var(--chart-1))" strokeWidth={2} dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
