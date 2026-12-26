"use client";

import { useMemo, useState } from "react";
import { format, parseISO, startOfToday } from "date-fns";

import { FeatureGate } from "@/components/feature-gate";
import { PageHeader } from "@/components/page-header";
import { RecurringReconciliationReview } from "@/components/recurring/reconciliation-review";
import { FREQUENCY_LABELS, RecurringDialog, type RecurringValues } from "@/components/recurring/recurring-dialog";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAccounts } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { useEnvelopes } from "@/hooks/use-envelopes";
import { useRecurringTransactions } from "@/hooks/use-recurring-transactions";
import { useToast } from "@/hooks/use-toast";
import { formatMoney } from "@/lib/format-money";
import { nextRecurringDate } from "@/lib/recurring";
import type { RecurringTransaction } from "@/types";

function RecurringPageContent() {
  const {
    recurringTransactions,
    addRecurringTransaction,
    updateRecurringTransaction,
    deleteRecurringTransaction,
    loading,
    recurringSync,
    syncRecurringTransactions,
  } = useRecurringTransactions();
  const { allAccountsSelected, selectedAccountIds, primaryAccountId, getAccountName } = useAccounts();
  const { getEnvelopeName } = useEnvelopes();
  const { activeYear } = useAuth();
  const { toast } = useToast();
  const [editing, setEditing] = useState<RecurringTransaction>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState<RecurringTransaction | null>(null);
  const pastYear = activeYear < new Date().getFullYear();

  const schedules = useMemo(() => {
    const today = startOfToday();
    return (recurringTransactions ?? [])
      .filter((schedule) => allAccountsSelected || selectedAccountIds.includes(schedule.accountId ?? primaryAccountId ?? ""))
      .map((schedule) => ({ schedule, next: nextRecurringDate(schedule, today) ?? parseISO(schedule.startDate) }))
      .sort((a, b) => a.next.getTime() - b.next.getTime());
  }, [allAccountsSelected, primaryAccountId, recurringTransactions, selectedAccountIds]);
  const hidden = (recurringTransactions?.length ?? 0) - schedules.length;

  const save = async (values: RecurringValues, id?: string) => {
    if (id) await updateRecurringTransaction(id, values);
    else await addRecurringTransaction(values);
    toast({ title: id ? "Recurring item updated" : "Recurring item added", description: values.description });
  };

  const remove = async (schedule: RecurringTransaction) => {
    try {
      await deleteRecurringTransaction(schedule.id);
      toast({ title: "Recurring item deleted", description: schedule.description });
    } catch (error) {
      toast({ variant: "destructive", title: "It could not be deleted", description: error instanceof Error ? error.message : "Try again." });
    }
  };

  const openDialog = (schedule?: RecurringTransaction) => { setEditing(schedule); setDialogOpen(true); };
  const syncing = recurringSync.status === "syncing";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recurring"
        meta={recurringSync.lastSyncedAt ? <span>Schedules checked {format(recurringSync.lastSyncedAt, "MMM d, h:mm a")}</span> : null}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={pastYear || syncing} onClick={() => void syncRecurringTransactions().catch(() => undefined)}>{syncing ? "Checking…" : "Check schedules"}</Button>
            <Button size="sm" disabled={pastYear} onClick={() => openDialog()}>Add recurring item</Button>
          </div>
        }
      />
      {pastYear ? <p className="border-l-2 border-warning pl-3">You are viewing {activeYear}. Switch to the current year to change schedules.</p> : null}
      {recurringSync.status === "error" && !pastYear ? <p role="alert" className="border-l-2 border-destructive pl-3 text-destructive">{recurringSync.message}</p> : null}

      {loading ? <Skeleton className="h-64" /> : schedules.length === 0 ? (
        <p className="border-y border-rule py-8 text-muted-foreground">{hidden > 0 ? "No recurring items use the selected accounts." : "No recurring items yet. Add payroll, rent, insurance and other regular items so the forecast can expect them."}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-16 pl-0 md:w-32">Next</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="hidden md:table-cell">Category</TableHead>
              <TableHead className="hidden lg:table-cell">Account</TableHead>
              <TableHead className="hidden md:table-cell">Repeats</TableHead>
              <TableHead className="pr-0 text-right md:pr-2.5">Amount</TableHead>
              <TableHead className="hidden md:table-cell"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {schedules.map(({ schedule, next }) => {
              const envelope = schedule.envelopeId ? `${getEnvelopeName(schedule.envelopeId)} envelope` : null;
              const actions = (
                <span className="inline-flex gap-4">
                  <button type="button" className="text-link min-h-11 md:min-h-8" disabled={pastYear} aria-label={`Edit ${schedule.description}`} onClick={() => openDialog(schedule)}>Edit</button>
                  <button type="button" className="min-h-11 text-destructive underline-offset-4 hover:underline disabled:opacity-60 md:min-h-8" disabled={pastYear} aria-label={`Delete ${schedule.description}`} onClick={() => setDeleting(schedule)}>Delete…</button>
                </span>
              );
              return (
                <TableRow key={schedule.id}>
                  <TableCell className="whitespace-nowrap pl-0 align-top md:align-middle"><time dateTime={format(next, "yyyy-MM-dd")}><span className="md:hidden">{format(next, "MMM d")}</span><span className="hidden md:inline">{format(next, "MMM d, yyyy")}</span></time></TableCell>
                  <TableCell className="w-full max-w-0 md:w-auto md:max-w-xs">
                    <span className="block truncate font-medium">{schedule.description}</span>
                    <span className="block text-sm text-muted-foreground md:hidden">{[FREQUENCY_LABELS[schedule.frequency], schedule.category, getAccountName(schedule.accountId), envelope].filter(Boolean).join(", ")}</span>
                    <span className="block text-sm md:hidden">{actions}</span>
                    {envelope ? <span className="hidden text-sm text-muted-foreground md:block">{envelope}</span> : null}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{schedule.category}</TableCell>
                  <TableCell className="hidden lg:table-cell">{getAccountName(schedule.accountId)}</TableCell>
                  <TableCell className="hidden md:table-cell">{FREQUENCY_LABELS[schedule.frequency]}</TableCell>
                  <TableCell className="whitespace-nowrap pr-0 text-right align-top tabular-nums md:pr-2.5 md:align-middle"><span className={schedule.type === "income" ? "text-positive" : undefined}>{schedule.type === "income" ? "+" : "−"}{formatMoney(schedule.amount)}</span></TableCell>
                  <TableCell className="hidden whitespace-nowrap pr-0 text-right md:table-cell">{actions}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {!loading && schedules.length > 0 && hidden > 0 ? <p className="text-sm text-muted-foreground">{hidden} more in accounts that are not selected.</p> : null}

      <RecurringReconciliationReview />

      <RecurringDialog transaction={editing} open={dialogOpen} onOpenChange={setDialogOpen} onSave={save} />
      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.description}?</AlertDialogTitle>
            <AlertDialogDescription>Ledgerly will stop expecting it. Transactions that already posted are not changed.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => { if (deleting) void remove(deleting); }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default function RecurringPage() {
  return (
    <FeatureGate>
      <RecurringPageContent />
    </FeatureGate>
  );
}
