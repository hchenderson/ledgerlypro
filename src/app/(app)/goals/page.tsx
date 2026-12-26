"use client";

import { useMemo, useState } from "react";
import { format } from "date-fns";

import { FeatureGate } from "@/components/feature-gate";
import { ContributionDialog, GoalDialog, type GoalValues } from "@/components/goals/goal-dialog";
import { PageHeader } from "@/components/page-header";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { useCategories } from "@/hooks/use-categories";
import { useEnvelopes } from "@/hooks/use-envelopes";
import { useGoals } from "@/hooks/use-goals";
import { useToast } from "@/hooks/use-toast";
import { useAllTransactions } from "@/hooks/use-transactions";
import { findCategoryWithPathById } from "@/lib/category-tree";
import { formatMoney, formatWholeMoney } from "@/lib/format-money";
import { buildProcessedGoals } from "@/lib/goal-progress";
import type { Goal } from "@/types";

function GoalsPageContent() {
  const { goals: savedGoals, addGoal, updateGoal, deleteGoal, addContributionToGoal, loading: goalsLoading } = useGoals();
  const { categories, loading: categoriesLoading } = useCategories();
  const { getSummaries, getEnvelopeName, loading: envelopesLoading } = useEnvelopes();
  const { transactions, loading: transactionsLoading } = useAllTransactions();
  const { activeYear } = useAuth();
  const { toast } = useToast();
  const [editing, setEditing] = useState<Goal>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [contributing, setContributing] = useState<Goal | null>(null);
  const [deleting, setDeleting] = useState<Goal | null>(null);
  const loading = goalsLoading || categoriesLoading || transactionsLoading || envelopesLoading;
  const pastYear = activeYear < new Date().getFullYear();

  const goals = useMemo(() => buildProcessedGoals(
    savedGoals,
    categories,
    transactions,
    loading,
    new Map(getSummaries().map((summary) => [summary.envelope.id, summary.available])),
  ), [categories, getSummaries, loading, savedGoals, transactions]);

  const save = async (values: GoalValues, id?: string) => {
    if (id) await updateGoal(id, values);
    else await addGoal(values);
    toast({ title: id ? "Goal updated" : "Goal added", description: values.name });
  };

  const remove = async (goal: Goal) => {
    try {
      await deleteGoal(goal.id);
      toast({ title: "Goal deleted", description: goal.name });
    } catch (error) {
      toast({ variant: "destructive", title: "The goal was not deleted", description: error instanceof Error ? error.message : "Try again." });
    }
  };

  const source = (goal: Goal) => {
    if (goal.linkedEnvelopeId) return `From the ${getEnvelopeName(goal.linkedEnvelopeId)} envelope`;
    if (!goal.linkedCategoryId) return null;
    const path = findCategoryWithPathById(goal.linkedCategoryId, categories)?.path.map((item) => item.name).join(" > ");
    const from = goal.contributionStartDate ? ` since ${format(new Date(goal.contributionStartDate), "MMM d, yyyy")}` : "";
    return path ? `From spending in ${path}${from}` : "Its category was deleted. Edit the goal to choose another.";
  };
  // Editing starts from the saved goal, so progress taken from the books is never written back into it.
  const edit = (goal?: Goal) => { setEditing(goal ? savedGoals.find((item) => item.id === goal.id) : undefined); setDialogOpen(true); };

  return (
    <div className="space-y-6">
      <PageHeader title="Goals" actions={<Button size="sm" disabled={pastYear} onClick={() => edit()}>Add goal</Button>} />
      {pastYear ? <p className="border-l-2 border-warning pl-3">You are viewing {activeYear}. Switch to the current year to change goals.</p> : null}

      {loading ? <Skeleton className="h-48" /> : goals.length === 0 ? (
        <p className="border-y border-rule py-8 text-muted-foreground">No goals yet. Add one to track saving toward a roof, a vehicle or a reserve.</p>
      ) : (
        <ul className="-mt-6">
          {goals.map((goal) => {
            const progress = goal.targetAmount > 0 ? Math.max(0, Math.min(1, goal.savedAmount / goal.targetAmount)) : 0;
            const remaining = Math.round((goal.targetAmount - goal.savedAmount) * 100) / 100;
            const reached = remaining <= 0;
            const late = !reached && goal.targetDate && new Date(goal.targetDate) < new Date();
            const note = source(goal);
            return (
              <li key={goal.id} className="grid gap-x-8 gap-y-2 border-b py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] md:items-center">
                <div className="min-w-0">
                  <h2 className="truncate font-semibold">{goal.name}</h2>
                  <p className="text-sm text-muted-foreground">
                    {goal.targetDate ? <span className={late ? "text-destructive" : undefined}>{late ? "Was due" : "By"} {format(new Date(goal.targetDate), "MMMM d, yyyy")}</span> : "No target date"}
                  </p>
                  {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
                </div>
                <div>
                  <div className="flex items-baseline justify-between gap-4">
                    <p><span className="font-semibold tabular-nums">{formatWholeMoney(goal.savedAmount)}</span> of <span className="tabular-nums">{formatWholeMoney(goal.targetAmount)}</span></p>
                    <p className={reached ? "text-positive" : "text-muted-foreground"}>{reached ? "Reached" : <><span className="tabular-nums">{formatWholeMoney(remaining)}</span> to go</>}</p>
                  </div>
                  <div className="mt-1.5 h-1.5 bg-rule/40" role="progressbar" aria-label={`${goal.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(progress * 100)}>
                    <div className="h-full bg-primary" style={{ width: `${progress * 100}%` }} />
                  </div>
                </div>
                <div className="flex gap-2 md:w-60 md:justify-end">
                  {!reached && !goal.linkedCategoryId && !goal.linkedEnvelopeId ? <Button variant="outline" size="sm" disabled={pastYear} aria-label={`Add to ${goal.name}`} onClick={() => setContributing(goal)}>Add</Button> : null}
                  <Button variant="outline" size="sm" disabled={pastYear} aria-label={`Edit ${goal.name}`} onClick={() => edit(goal)}>Edit</Button>
                  <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" disabled={pastYear} aria-label={`Delete ${goal.name}`} onClick={() => setDeleting(goal)}>Delete…</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <GoalDialog goal={editing} open={dialogOpen} onOpenChange={setDialogOpen} onSave={save} />
      <ContributionDialog
        goal={contributing}
        onOpenChange={(open) => { if (!open) setContributing(null); }}
        onContribute={async (goal, amount) => {
          await addContributionToGoal(goal.id, amount);
          toast({ title: `${formatMoney(amount)} added`, description: goal.name });
        }}
      />
      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>The goal and its progress are removed for good. Your transactions, categories and accounts are not changed.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => { if (deleting) void remove(deleting); }}>Delete goal</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default function GoalsPage() {
  return (
    <FeatureGate>
      <GoalsPageContent />
    </FeatureGate>
  );
}
