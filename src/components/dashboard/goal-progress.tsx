"use client";

import { format } from "date-fns";

import { formatWholeMoney } from "@/lib/format-money";
import type { Goal } from "@/types";

const share = (goal: Goal) => goal.targetAmount > 0 ? Math.max(0, Math.min(1, goal.savedAmount / goal.targetAmount)) : 0;

/** The three goals closest to done. */
export function GoalProgress({ goals }: { goals: Goal[] }) {
  return (
    <ul className="space-y-3">
      {[...goals].sort((a, b) => share(b) - share(a)).slice(0, 3).map((goal) => (
        <li key={goal.id}>
          <div className="flex items-baseline justify-between gap-4">
            <span className="min-w-0 truncate">{goal.name}</span>
            <span className="shrink-0 tabular-nums">{formatWholeMoney(goal.savedAmount)} of {formatWholeMoney(goal.targetAmount)}</span>
          </div>
          <div className="mt-1 h-1.5 bg-rule/40" role="progressbar" aria-label={`${goal.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(share(goal) * 100)}>
            <div className="h-full bg-primary" style={{ width: `${share(goal) * 100}%` }} />
          </div>
          {goal.targetDate ? <p className="mt-1 text-sm text-muted-foreground">By {format(new Date(goal.targetDate), "MMMM yyyy")}</p> : null}
        </li>
      ))}
    </ul>
  );
}
