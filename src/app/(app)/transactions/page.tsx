"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { DateRange } from "react-day-picker";

import { PageHeader } from "@/components/page-header";
import { DeleteAction, TransactionsView } from "@/components/transactions/transactions-view";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { useCategories } from "@/hooks/use-categories";
import { useTransactionData } from "@/hooks/use-transactions";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { isTransactionReviewable } from "@/lib/categorization";
import { findCategoryWithPathById } from "@/lib/category-tree";
import { formatFinancialFreshness, latestTransactionLedgerDate } from "@/lib/financial-freshness";
import { calendarDateToLedgerDate, transactionLedgerDate } from "@/lib/ledger-date";
import {
  ALL_TRANSACTION_CATEGORIES,
  filterTransactionsByCategory,
} from "@/lib/transaction-category-filter";
import {
  canEditTransaction,
  historicalTransactionYear,
} from "@/lib/transaction-edit-policy";
import {
  matchesStatusFilter,
  summarizeLedger,
  transactionStatus,
  type TransactionStatusFilter,
} from "@/lib/transaction-status";
import type { Transaction } from "@/types";

const NewTransactionSheet = dynamic(
  () =>
    import("@/components/new-transaction-sheet").then(
      (module) => module.NewTransactionSheet,
    ),
  { ssr: false },
);

const ExportTransactionsDialog = dynamic(
  () =>
    import("@/components/export-transactions-dialog").then(
      (module) => module.ExportTransactionsDialog,
    ),
  { ssr: false },
);

const TRANSACTIONS_PAGE_SIZE = 50;

function TransactionsSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading transactions">
      <PageHeader title="Transactions" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-[32rem] w-full" />
    </div>
  );
}

export default function TransactionsPage() {
  const {
    transactions: allTransactions,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    loading: userDataLoading,
  } = useTransactionData();
  const { categories = [] } = useCategories();
  const { activeYear, uiLayout } = useAuth();
  const { toast } = useToast();
  const isMobile = useIsMobile();

  const [page, setPage] = useState(1);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);
  const [activeTransactionId, setActiveTransactionId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [inspectorCategoryId, setInspectorCategoryId] = useState("");
  const [bulkCategoryId, setBulkCategoryId] = useState("");
  const [bulkSaving, setBulkSaving] = useState(false);

  const [descriptionFilter, setDescriptionFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState(ALL_TRANSACTION_CATEGORIES);
  const [dateRange, setDateRange] = useState<DateRange>();
  const [statusFilter, setStatusFilter] = useState<TransactionStatusFilter>("all");
  const [minAmount, setMinAmount] = useState("");
  const [maxAmount, setMaxAmount] = useState("");

  const systemYear = new Date().getFullYear();
  const isReadOnly = activeYear < systemYear;

  const statusCounts = useMemo(() => ({
    attention: allTransactions.filter((transaction) => matchesStatusFilter(transaction, "attention")).length,
    pending: allTransactions.filter((transaction) => matchesStatusFilter(transaction, "pending")).length,
  }), [allTransactions]);

  const filteredTransactions = useMemo(() => {
    let transactions = allTransactions.filter((transaction) => matchesStatusFilter(transaction, statusFilter));
    if (descriptionFilter) {
      const query = descriptionFilter.toLocaleLowerCase();
      transactions = transactions.filter((transaction) =>
        transaction.description.toLocaleLowerCase().includes(query),
      );
    }
    transactions = filterTransactionsByCategory(transactions, categoryFilter, categories);
    if (dateRange?.from) {
      const from = calendarDateToLedgerDate(dateRange.from);
      transactions = transactions.filter((transaction) => transactionLedgerDate(transaction) >= from);
    }
    if (dateRange?.to) {
      const to = calendarDateToLedgerDate(dateRange.to);
      transactions = transactions.filter((transaction) => transactionLedgerDate(transaction) <= to);
    }
    const minimum = minAmount ? Number.parseFloat(minAmount) : -Infinity;
    const maximum = maxAmount ? Number.parseFloat(maxAmount) : Infinity;
    if (minAmount || maxAmount) {
      transactions = transactions.filter((transaction) => transaction.amount >= minimum && transaction.amount <= maximum);
    }
    return transactions;
  }, [allTransactions, categories, categoryFilter, dateRange, descriptionFilter, maxAmount, minAmount, statusFilter]);

  // A new filter starts at the first page, and never leaves hidden rows selected.
  useEffect(() => {
    setPage(1);
    setSelectedIds(new Set());
  }, [categoryFilter, dateRange, descriptionFilter, maxAmount, minAmount, statusFilter]);

  const totalPages = Math.ceil(filteredTransactions.length / TRANSACTIONS_PAGE_SIZE);
  useEffect(() => {
    setPage((current) => Math.max(1, Math.min(current, Math.max(1, totalPages))));
  }, [totalPages]);

  const paginatedTransactions = useMemo(() => {
    const start = (page - 1) * TRANSACTIONS_PAGE_SIZE;
    return filteredTransactions.slice(start, start + TRANSACTIONS_PAGE_SIZE);
  }, [filteredTransactions, page]);

  const summary = useMemo(
    () => summarizeLedger(filteredTransactions, categoryFilter, categories),
    [categories, categoryFilter, filteredTransactions],
  );

  const resetFilters = useCallback(() => {
    setDescriptionFilter("");
    setCategoryFilter(ALL_TRANSACTION_CATEGORIES);
    setDateRange(undefined);
    setMinAmount("");
    setMaxAmount("");
    setStatusFilter("all");
  }, []);

  const inspectTransaction = useCallback((transaction: Transaction) => {
    setActiveTransactionId(transaction.id);
    setInspectorCategoryId(transaction.categoryId ?? "");
  }, []);

  const handleEdit = useCallback((transaction: Transaction) => {
    if (!canEditTransaction(transaction)) return;
    inspectTransaction(transaction);
    setSelectedTransaction(transaction);
    setIsSheetOpen(true);
  }, [inspectTransaction]);

  const handleSheetClose = useCallback((open: boolean) => {
    setIsSheetOpen(open);
    if (!open) setSelectedTransaction(null);
  }, []);

  const handleTransactionCreated = useCallback(async (values: any) => {
    const ledgerDate = calendarDateToLedgerDate(values.date);
    await addTransaction({ ...values, date: ledgerDate, ledgerDate });
    toast({ title: "Transaction added", description: "The transaction has been successfully created." });
  }, [addTransaction, toast]);

  const handleTransactionUpdated = useCallback(async (id: string, values: any) => {
    const existing = allTransactions.find((transaction) => transaction.id === id);
    const now = new Date().toISOString();
    const ledgerDate = calendarDateToLedgerDate(values.date);
    await updateTransaction(id, {
      ...values,
      date: ledgerDate,
      ledgerDate,
      ...(existing?.provider === "plaid" ? {
        classificationLocked: true,
        categorizationStatus: "manually-categorized" as const,
        categorizationSource: "manual" as const,
        categorizedAt: now,
        reviewedAt: now,
      } : {}),
    });
    toast({ title: "Transaction updated", description: "The transaction has been successfully updated." });
  }, [allTransactions, toast, updateTransaction]);

  const handleDelete = useCallback(async (id: string) => {
    const transaction = allTransactions.find((item) => item.id === id);
    try {
      await deleteTransaction(id);
      setSelectedIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      if (activeTransactionId === id) setActiveTransactionId(null);
      toast({
        title: transaction?.type === "transfer" ? "Transfer deleted" : "Transaction deleted",
        description: transaction?.type === "transfer" ? "Both linked account entries were deleted." : "The transaction has been successfully deleted.",
      });
    } catch {
      toast({ variant: "destructive", title: "Transaction was not deleted", description: "Please try again." });
    }
  }, [activeTransactionId, allTransactions, deleteTransaction, toast]);

  const assignCategory = useCallback(async (ids: string[], categoryId: string) => {
    const categoryResult = findCategoryWithPathById(categoryId, categories);
    if (!categoryResult) throw new Error("Choose a valid category.");
    const root = categoryResult.path[0];
    const categoryType = "type" in root ? root.type : undefined;
    const now = new Date().toISOString();
    const transactions = ids
      .map((id) => allTransactions.find((transaction) => transaction.id === id))
      .filter((transaction): transaction is Transaction => Boolean(transaction))
      .filter((transaction) => transaction.type === categoryType && !transaction.allocations?.length && canEditTransaction(transaction));
    if (transactions.length === 0) throw new Error("The selected transactions cannot use that category.");
    await Promise.all(transactions.map((transaction) => updateTransaction(transaction.id, {
      categoryId,
      category: categoryResult.category.name,
      ...(transaction.provider === "plaid" || transactionStatus(transaction)?.kind === "attention" ? {
        classificationLocked: true,
        categorizationStatus: "manually-categorized" as const,
        categorizationSource: "manual" as const,
        categorizedAt: now,
        reviewedAt: now,
      } : {}),
    })));
    return transactions.length;
  }, [allTransactions, categories, updateTransaction]);

  const applyBulkCategory = useCallback(async () => {
    if (!bulkCategoryId || selectedIds.size === 0) return;
    setBulkSaving(true);
    try {
      const count = await assignCategory([...selectedIds], bulkCategoryId);
      setSelectedIds(new Set());
      setBulkCategoryId("");
      toast({ title: `${count} transaction${count === 1 ? "" : "s"} categorized` });
    } catch (error) {
      toast({ variant: "destructive", title: "Category was not applied", description: error instanceof Error ? error.message : "Please try again." });
    } finally {
      setBulkSaving(false);
    }
  }, [assignCategory, bulkCategoryId, selectedIds, toast]);

  const saveAndNext = useCallback(async () => {
    if (!activeTransactionId || !inspectorCategoryId) return;
    const index = filteredTransactions.findIndex((transaction) => transaction.id === activeTransactionId);
    const nextTransaction = filteredTransactions[index + 1] ?? filteredTransactions[index - 1];
    setBulkSaving(true);
    try {
      await assignCategory([activeTransactionId], inspectorCategoryId);
      toast({ title: "Category saved" });
      if (nextTransaction) {
        // While filtering to what needs attention, the saved row leaves the list.
        const nextIndex = statusFilter === "attention" ? index : index + 1;
        setPage(Math.floor(Math.min(nextIndex, filteredTransactions.length - 1) / TRANSACTIONS_PAGE_SIZE) + 1);
        inspectTransaction(nextTransaction);
      }
    } catch (error) {
      toast({ variant: "destructive", title: "Category was not saved", description: error instanceof Error ? error.message : "Please try again." });
    } finally {
      setBulkSaving(false);
    }
  }, [activeTransactionId, assignCategory, filteredTransactions, inspectorCategoryId, inspectTransaction, statusFilter, toast]);

  const toggleSelected = useCallback((id: string, selected: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (selected) next.add(id);
      else next.delete(id);
      return next;
    });
    setBulkCategoryId("");
  }, []);

  const togglePage = useCallback((selected: boolean) => {
    const ids = paginatedTransactions
      .filter((transaction) => transaction.type !== "transfer" && !transaction.allocations?.length && canEditTransaction(transaction))
      .map((transaction) => transaction.id);
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (selected) next.add(id);
        else next.delete(id);
      }
      return next;
    });
    setBulkCategoryId("");
  }, [paginatedTransactions]);

  const isFiltering = Boolean(statusFilter !== "all" || descriptionFilter || categoryFilter !== ALL_TRANSACTION_CATEGORIES || dateRange || minAmount || maxAmount);

  if (userDataLoading && allTransactions.length === 0) return <TransactionsSkeleton />;

  return (
    <div className="min-w-0 space-y-5">
      <PageHeader
        title="Transactions"
        meta={<span>{formatFinancialFreshness(latestTransactionLedgerDate(allTransactions))}</span>}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href="/transactions/review">Category rules</Link>
            </Button>
            <Button variant="outline" size="sm" disabled={allTransactions.length === 0} onClick={() => setIsExportOpen(true)}>
              Export
            </Button>
          </div>
        }
      />

      <TransactionsView
        layout={uiLayout}
        totalCount={allTransactions.length}
        filteredTransactions={filteredTransactions}
        paginatedTransactions={paginatedTransactions}
        summary={summary}
        categories={categories}
        hasTransfers={allTransactions.some((transaction) => transaction.type === "transfer")}
        filters={{ description: descriptionFilter, category: categoryFilter, dateRange, minAmount, maxAmount, status: statusFilter }}
        statusCounts={statusCounts}
        onDescriptionChange={setDescriptionFilter}
        onCategoryChange={setCategoryFilter}
        onDateRangeChange={setDateRange}
        onMinAmountChange={setMinAmount}
        onMaxAmountChange={setMaxAmount}
        onStatusChange={setStatusFilter}
        onResetFilters={resetFilters}
        isFiltering={isFiltering}
        page={page}
        totalPages={totalPages}
        pageSize={TRANSACTIONS_PAGE_SIZE}
        onPageChange={setPage}
        isMobile={isMobile}
        activeYear={activeYear}
        isReadOnly={isReadOnly}
        onEdit={handleEdit}
        onDelete={(id) => void handleDelete(id)}
        activeTransactionId={activeTransactionId}
        onInspect={inspectTransaction}
        selectedIds={selectedIds}
        onToggleSelected={toggleSelected}
        onTogglePage={togglePage}
        onClearSelection={() => setSelectedIds(new Set())}
        inspectorCategoryId={inspectorCategoryId}
        onInspectorCategoryChange={setInspectorCategoryId}
        onSaveAndNext={saveAndNext}
        bulkCategoryId={bulkCategoryId}
        onBulkCategoryChange={setBulkCategoryId}
        onApplyBulkCategory={applyBulkCategory}
        saving={bulkSaving}
      />

      {isExportOpen ? <ExportTransactionsDialog transactions={allTransactions} categories={categories} isOpen={isExportOpen} onOpenChange={setIsExportOpen} /> : null}
      {isSheetOpen ? (
        <NewTransactionSheet
          isOpen={isSheetOpen}
          onOpenChange={handleSheetClose}
          transaction={selectedTransaction}
          onTransactionCreated={handleTransactionCreated}
          onTransactionUpdated={handleTransactionUpdated}
          categories={categories}
          footerStart={selectedTransaction ? (
            <DeleteAction
              transaction={selectedTransaction}
              disabled={isReadOnly}
              onDelete={(id) => {
                handleSheetClose(false);
                void handleDelete(id);
              }}
              withText
            />
          ) : undefined}
          prioritizeCategory={Boolean(selectedTransaction && isTransactionReviewable(selectedTransaction))}
          historicalEditYear={selectedTransaction ? historicalTransactionYear(selectedTransaction, systemYear) : undefined}
        />
      ) : null}
    </div>
  );
}
