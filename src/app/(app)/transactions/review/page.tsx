"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { format } from "date-fns";

import { CategorySelector } from "@/components/category-selector";
import { PageHeader } from "@/components/page-header";
import { BankDuplicates } from "@/components/review/bank-duplicates";
import { RuleDialog } from "@/components/review/rule-dialog";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useAccounts } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { useCategories } from "@/hooks/use-categories";
import { useCategorizationRules } from "@/hooks/use-categorization-rules";
import { useClaudeSuggestions } from "@/hooks/use-claude-suggestions";
import { useEnvelopes } from "@/hooks/use-envelopes";
import { useToast } from "@/hooks/use-toast";
import { clearPossibleTransfer, useAllTransactions, useTransactionData } from "@/hooks/use-transactions";
import { isTransactionReviewable } from "@/lib/categorization";
import { findCategoryWithPathById } from "@/lib/category-tree";
import { formatMoney } from "@/lib/format-money";
import { calendarDateToLedgerDate, transactionDateToDate } from "@/lib/ledger-date";
import type { CategorizationRule, Transaction } from "@/types";

const NewTransactionSheet = dynamic(
  () => import("@/components/new-transaction-sheet").then((module) => module.NewTransactionSheet),
  { ssr: false },
);

const plural = (count: number) => `${count} transaction${count === 1 ? "" : "s"}`;

function reviewedByHand() {
  const now = new Date().toISOString();
  return {
    categorizationStatus: "manually-categorized" as const,
    categorizationSource: "manual" as const,
    classificationLocked: true,
    categorizedAt: now,
    reviewedAt: now,
  };
}

export default function ReviewTransactionsPage() {
  const { transactions, loading } = useAllTransactions({ respectAccountFilter: false });
  const { user } = useAuth();
  const { updateTransaction } = useTransactionData();
  const { categories, loading: categoriesLoading, error: categoriesError } = useCategories();
  const { getAccountName } = useAccounts();
  const { getEnvelopeName } = useEnvelopes();
  const { rules, updateRule, deleteRule } = useCategorizationRules();
  const suggestions = useClaudeSuggestions();
  const { toast } = useToast();
  const [selected, setSelected] = useState<string[]>([]);
  const [savingIds, setSavingIds] = useState<string[]>([]);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [addingRule, setAddingRule] = useState(false);
  const [deletingRule, setDeletingRule] = useState<CategorizationRule | null>(null);

  const waiting = useMemo(() => transactions.filter(isTransactionReviewable), [transactions]);
  const chosen = waiting.filter((transaction) => selected.includes(transaction.id));
  const chosenType = chosen[0]?.type === "income" ? "income" : "expense";
  const mixed = chosen.some((transaction) => transaction.type !== chosen[0].type);
  const ofType = (type: "income" | "expense") => waiting.filter((transaction) => transaction.type === type);

  const categorize = async (items: Transaction[], categoryId: string) => {
    const path = findCategoryWithPathById(categoryId, categories)?.path.map((item) => item.name).join(" > ");
    if (!path || items.length === 0) return;
    setSavingIds(items.map((item) => item.id));
    let saved = 0;
    try {
      for (const item of items) {
        if (item.possibleTransfer && user) await clearPossibleTransfer(user, item.id, categoryId);
        else await updateTransaction(item.id, { ...reviewedByHand(), categoryId, category: path });
        saved += 1;
      }
      toast({ title: items.length === 1 ? "Transaction categorized" : `${plural(saved)} categorized`, description: path });
    } catch (error) {
      console.error("Categorizing failed:", error);
      toast({
        variant: "destructive",
        title: saved ? `${saved} of ${items.length} were categorized` : "The category was not saved",
        description: saved ? "The rest are still selected. Try them again." : "Nothing changed. Try again.",
      });
    } finally {
      const done = new Set(items.slice(0, saved).map((item) => item.id));
      setSelected((current) => current.filter((id) => !done.has(id)));
      setSavingIds([]);
    }
  };

  const changeRule = async (action: () => Promise<void>, failure: string) => {
    try {
      await action();
    } catch (error) {
      toast({ variant: "destructive", title: failure, description: error instanceof Error ? error.message : "Try again." });
    }
  };

  const describeRule = ({ conditions, actions }: CategorizationRule) => {
    const match = conditions.merchantMatch ?? conditions.descriptionMatch;
    const low = conditions.minimumAmount;
    const high = conditions.maximumAmount;
    return [
      match ? `${conditions.merchantMatch ? "Merchant" : "Description"} ${match.operator === "exact" ? "is" : "contains"} “${match.value}”` : "Any text",
      conditions.direction === "income" ? "income only" : null,
      low !== undefined && high !== undefined ? `${formatMoney(low)} to ${formatMoney(high)}` : low !== undefined ? `at least ${formatMoney(low)}` : high !== undefined ? `at most ${formatMoney(high)}` : null,
      conditions.accountIds?.length ? conditions.accountIds.map(getAccountName).join(", ") : null,
      conditions.providerCategoryDetailed ?? conditions.providerCategoryPrimary ?? null,
      actions.envelopeId ? `${getEnvelopeName(actions.envelopeId)} envelope` : null,
      actions.markReviewed ? null : "still asks for review",
    ].filter(Boolean).join(", ");
  };

  return (
    <div className="space-y-8">
      <div className="space-y-5">
        <div>
          <Link href="/transactions" className="text-link mb-1 inline-flex min-h-8 items-center text-sm">All transactions</Link>
          <PageHeader title="Needs a category" meta={loading ? null : <span>{plural(waiting.length)}</span>} />
        </div>

        {categoriesError ? <p role="alert" className="border-l-2 border-destructive pl-3 text-destructive">Categories could not load. Refresh the page to try again.</p> : null}
        {!categoriesLoading && !categoriesError && categories.length === 0 ? <p className="border-l-2 border-warning pl-3">There are no categories yet. <Link href="/categories" className="text-link">Add categories</Link> first.</p> : null}

        {loading ? <Skeleton className="h-64" /> : waiting.length === 0 ? (
          <p className="border-y border-rule py-8 text-muted-foreground">Everything has a category. New bank entries that match no rule will appear here.</p>
        ) : (
          <>
            <div className="flex flex-col gap-3 md:min-h-10 md:flex-row md:items-center">
              {chosen.length === 0 ? (
                <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
                  {(["expense", "income"] as const).filter((type) => ofType(type).length > 1).map((type) => (
                    <button key={type} type="button" className="text-link min-h-11 md:min-h-8" onClick={() => setSelected(ofType(type).map((item) => item.id))}>Select all {ofType(type).length} {type === "income" ? "income entries" : "expenses"}</button>
                  ))}
                </p>
              ) : (
                <>
                  <p className="font-medium">{chosen.length} selected</p>
                  {mixed ? <p>Income and expenses use different categories. Select one kind at a time.</p> : (
                    <div className="md:w-80"><CategorySelector aria-label="Category for the selected transactions" categories={categories} type={chosenType} value="" onValueChange={(id) => void categorize(chosen, id)} disabled={savingIds.length > 0 || categoriesLoading} placeholder={savingIds.length ? "Saving…" : "Choose a category for all"} /></div>
                  )}
                  <button type="button" className="text-link min-h-11 self-start text-sm md:min-h-8 md:self-auto" onClick={() => setSelected([])}>Clear selection</button>
                </>
              )}
            </div>
            <ul className="border-t border-rule">
              {waiting.map((transaction) => {
                const saving = savingIds.includes(transaction.id);
                const transfer = transaction.type === "transfer";
                const suggestion = transfer ? undefined : suggestions.get(transaction.id);
                const suggestedPath = suggestion?.categoryId
                  ? findCategoryWithPathById(suggestion.categoryId, categories)?.path.map((item) => item.name).join(" > ")
                  : undefined;
                return (
                  <li key={transaction.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 border-b py-3 md:grid-cols-[auto_minmax(0,1fr)_8rem_18rem_4.5rem] md:items-center md:gap-x-5 md:py-2">
                    <Checkbox aria-label={`Select ${transaction.description}`} className="mt-1 md:mt-0" disabled={transfer} checked={selected.includes(transaction.id)} onCheckedChange={(checked) => setSelected((current) => checked ? [...current, transaction.id] : current.filter((id) => id !== transaction.id))} />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{transaction.description}</p>
                      <p className="text-sm text-muted-foreground">
                        {format(transactionDateToDate(transaction), "MMM d, yyyy")}, {getAccountName(transaction.accountId)}
                        {transaction.postingStatus === "pending" ? ", pending" : ""}
                        {transaction.providerCategoryPrimary ? `, bank says ${transaction.providerCategoryPrimary.replaceAll("_", " ").toLowerCase()}` : ""}
                      </p>
                      {transaction.possibleTransfer ? <Link href="/accounts" className="text-link text-sm">May be a transfer. Check for a match</Link> : null}
                      {suggestion ? (
                        <p className="text-sm">
                          {suggestedPath ? `Claude suggests ${suggestedPath}. ` : suggestion.kind === "transfer" ? "Claude thinks this is a transfer. " : suggestion.kind === "refund" ? "Claude thinks this is a refund. " : "Claude was not sure. "}
                          <span className="text-muted-foreground">{suggestion.reason}</span>{" "}
                          {suggestedPath && suggestion.categoryId ? <button type="button" className="text-link min-h-11 md:min-h-8" disabled={saving} aria-label={`Use ${suggestedPath} for ${transaction.description}`} onClick={() => void categorize([transaction], suggestion.categoryId!)}>Use it</button> : null}
                        </p>
                      ) : null}
                    </div>
                    <p className={`text-right tabular-nums ${transaction.type === "income" ? "text-positive" : ""}`}>{transaction.type === "income" ? "+" : "−"}{formatMoney(Math.abs(transaction.amount))}</p>
                    <div className="col-span-2 col-start-2 flex gap-2 md:contents">
                      <div className="min-w-0 flex-1"><CategorySelector aria-label={`Category for ${transaction.description}`} categories={categories} type={transfer ? undefined : transaction.type as "income" | "expense"} value="" onValueChange={(id) => void categorize([transaction], id)} disabled={transfer || saving || categoriesLoading || Boolean(categoriesError)} placeholder={saving ? "Saving…" : "Choose a category"} /></div>
                      {transfer ? <span /> : <Button variant="outline" size="sm" className="h-auto" aria-label={`Edit or split ${transaction.description}`} onClick={() => setEditing(transaction)}>Edit</Button>}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="text-sm text-muted-foreground">Edit an entry to split it between categories. Pending entries count in reports and balances once they post.</p>
          </>
        )}
      </div>

      <BankDuplicates transactions={transactions} />

      <section aria-labelledby="rules-heading">
        <div className="mb-2 flex items-center justify-between gap-4">
          <h2 id="rules-heading" className="font-semibold">Rules</h2>
          <Button variant="outline" size="sm" disabled={categories.length === 0} onClick={() => setAddingRule(true)}>Add rule</Button>
        </div>
        {rules.length === 0 ? <p className="border-y border-rule py-6 text-muted-foreground">No rules yet. A rule gives matching bank entries a category as they arrive.</p> : (
          <ul className="border-t border-rule">
            {rules.map((rule) => (
              <li key={rule.id} className="flex items-center justify-between gap-4 border-b py-2.5">
                <div className="min-w-0">
                  <p className="font-medium">{rule.name}{rule.enabled ? "" : " (off)"}</p>
                  <p className="text-sm">{rule.actions.categoryName}</p>
                  <p className="text-sm text-muted-foreground">{describeRule(rule)}</p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <Switch checked={rule.enabled} aria-label={`Use the ${rule.name} rule`} onCheckedChange={(enabled) => void changeRule(() => updateRule(rule.id, { enabled }), "The rule was not changed")} />
                  <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" aria-label={`Delete the ${rule.name} rule`} onClick={() => setDeletingRule(rule)}>Delete…</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <RuleDialog open={addingRule} onOpenChange={setAddingRule} />
      <AlertDialog open={Boolean(deletingRule)} onOpenChange={(open) => { if (!open) setDeletingRule(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the {deletingRule?.name} rule?</AlertDialogTitle>
            <AlertDialogDescription>Transactions it already categorized keep their category. New ones will wait for you here.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => { if (deletingRule) void changeRule(() => deleteRule(deletingRule.id), "The rule was not deleted"); }}>Delete rule</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {editing ? (
        <NewTransactionSheet
          isOpen
          onOpenChange={(open) => { if (!open) setEditing(null); }}
          transaction={editing}
          categories={categories}
          onTransactionUpdated={async (id, values) => {
            const date = calendarDateToLedgerDate(values.date);
            await updateTransaction(id, { ...values, ...reviewedByHand(), date, ledgerDate: date });
            toast({ title: "Transaction updated", description: values.description });
          }}
        />
      ) : null}
    </div>
  );
}
