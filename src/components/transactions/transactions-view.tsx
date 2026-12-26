"use client";

import { useEffect, useState } from "react";
import { format } from "date-fns";
import { Pencil, Search, Trash2 } from "lucide-react";
import type { DateRange } from "react-day-picker";

import { CategorySelector } from "@/components/category-selector";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccounts } from "@/hooks/use-accounts";
import { useEnvelopes } from "@/hooks/use-envelopes";
import type { FinancialSummary } from "@/lib/financial-summary";
import { formatMoney } from "@/lib/format-money";
import { transactionDateToDate } from "@/lib/ledger-date";
import {
  ALL_TRANSACTION_CATEGORIES,
  TRANSFER_TRANSACTION_CATEGORY,
} from "@/lib/transaction-category-filter";
import { canEditTransaction } from "@/lib/transaction-edit-policy";
import { transactionStatus, type TransactionStatusFilter } from "@/lib/transaction-status";
import type { LedgerlyLayout } from "@/lib/ui-layout";
import { cn } from "@/lib/utils";
import type { Category, Transaction } from "@/types";

export interface TransactionsViewProps {
  layout: LedgerlyLayout;
  totalCount: number;
  filteredTransactions: Transaction[];
  paginatedTransactions: Transaction[];
  summary: FinancialSummary;
  categories: Category[];
  hasTransfers: boolean;
  filters: {
    description: string;
    category: string;
    dateRange?: DateRange;
    minAmount: string;
    maxAmount: string;
    status: TransactionStatusFilter;
  };
  statusCounts: { attention: number; pending: number };
  onDescriptionChange: (value: string) => void;
  onCategoryChange: (value: string) => void;
  onDateRangeChange: (value: DateRange | undefined) => void;
  onMinAmountChange: (value: string) => void;
  onMaxAmountChange: (value: string) => void;
  onStatusChange: (value: TransactionStatusFilter) => void;
  onResetFilters: () => void;
  isFiltering: boolean;
  page: number;
  totalPages: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  isMobile: boolean;
  activeYear: number;
  isReadOnly: boolean;
  onEdit: (transaction: Transaction) => void;
  onDelete: (transactionId: string) => void;
  activeTransactionId: string | null;
  onInspect: (transaction: Transaction) => void;
  selectedIds: Set<string>;
  onToggleSelected: (transactionId: string, selected: boolean) => void;
  onTogglePage: (selected: boolean) => void;
  onClearSelection: () => void;
  inspectorCategoryId: string;
  onInspectorCategoryChange: (categoryId: string) => void;
  onSaveAndNext: () => Promise<void>;
  bulkCategoryId: string;
  onBulkCategoryChange: (categoryId: string) => void;
  onApplyBulkCategory: () => Promise<void>;
  saving: boolean;
}

function signedAmount(transaction: Transaction) {
  const incoming =
    transaction.type === "income" ||
    (transaction.type === "transfer" && transaction.transferDirection === "in");
  return `${incoming ? "+" : "−"}${formatMoney(transaction.amount)}`;
}

function amountClass(transaction: Transaction) {
  if (transactionStatus(transaction)?.kind === "bank") return "text-muted-foreground";
  return transaction.type === "income" ? "text-positive" : "text-foreground";
}

function categoryName(transaction: Transaction) {
  if (transaction.type === "transfer") {
    return transaction.transferDirection === "in" ? "Transfer in" : "Transfer out";
  }
  return transaction.allocations?.length
    ? `Split, ${transaction.allocations.length} categories`
    : transaction.category;
}

/** One line: what needs doing if anything does, otherwise the category. */
function CategoryText({ transaction }: { transaction: Transaction }) {
  const status = transactionStatus(transaction);
  if (status?.label === "Needs a category") return <span className="text-warning">{status.label}</span>;
  return (
    <>
      {categoryName(transaction)}
      {status ? (
        <span className={status.kind === "attention" ? "text-warning" : "text-muted-foreground"}>
          {" · "}
          {status.label}
        </span>
      ) : null}
    </>
  );
}

const canCategorize = (transaction: Transaction) =>
  canEditTransaction(transaction) && !transaction.allocations?.length;

function dateRangeLabel(range?: DateRange) {
  if (!range?.from) return "Any date";
  if (!range.to) return format(range.from, "MMM d, yyyy");
  return `${format(range.from, "MMM d")} to ${format(range.to, "MMM d, yyyy")}`;
}

function Filters(props: TransactionsViewProps) {
  const { filters } = props;
  const secondaryCount = [
    filters.category !== ALL_TRANSACTION_CATEGORIES,
    filters.dateRange,
    filters.minAmount || filters.maxAmount,
  ].filter(Boolean).length;
  const [expanded, setExpanded] = useState(false);
  const statusOptions = [
    ["all", "All"],
    ["attention", `Needs attention ${props.statusCounts.attention}`],
    ["pending", `Pending ${props.statusCounts.pending}`],
  ] as const;

  return (
    <section aria-label="Transaction filters" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label="Show"
          value={filters.status}
          options={statusOptions}
          onChange={props.onStatusChange}
          className="w-full sm:w-auto"
        />
        <div className="relative min-w-0 flex-1 sm:min-w-52">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search transactions"
            placeholder="Search description"
            value={filters.description}
            onChange={(event) => props.onDescriptionChange(event.target.value)}
            className="pl-9"
          />
        </div>
        <Button
          variant="outline"
          className="md:hidden"
          aria-expanded={expanded}
          aria-controls="transaction-more-filters"
          onClick={() => setExpanded((current) => !current)}
        >
          Filters{secondaryCount ? ` ${secondaryCount}` : ""}
        </Button>
        <div
          id="transaction-more-filters"
          className={cn("w-full flex-wrap gap-2 md:flex md:w-auto", expanded ? "flex" : "hidden")}
        >
          <CategorySelector
            categories={props.categories}
            value={filters.category}
            onValueChange={props.onCategoryChange}
            includeAll
            allValue={ALL_TRANSACTION_CATEGORIES}
            allLabel="All categories"
            additionalOptions={props.hasTransfers ? [{ value: TRANSFER_TRANSACTION_CATEGORY, label: "Transfer" }] : []}
            className="h-11 min-h-0 py-0 md:h-10 md:w-48"
            aria-label="Category filter"
          />
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" className="w-full justify-start font-normal md:w-auto">
                {dateRangeLabel(filters.dateRange)}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar
                initialFocus
                mode="range"
                defaultMonth={filters.dateRange?.from}
                selected={filters.dateRange}
                onSelect={props.onDateRangeChange}
                numberOfMonths={props.isMobile ? 1 : 2}
              />
            </PopoverContent>
          </Popover>
          <div className="flex w-full items-center gap-2 md:w-52">
            <Input
              type="number"
              inputMode="decimal"
              aria-label="Minimum amount"
              placeholder="Min $"
              value={filters.minAmount}
              onChange={(event) => props.onMinAmountChange(event.target.value)}
            />
            <span className="text-sm text-muted-foreground">to</span>
            <Input
              type="number"
              inputMode="decimal"
              aria-label="Maximum amount"
              placeholder="Max $"
              value={filters.maxAmount}
              onChange={(event) => props.onMaxAmountChange(event.target.value)}
            />
          </div>
        </div>
      </div>
      <LedgerSummary {...props} />
    </section>
  );
}

function LedgerSummary(props: TransactionsViewProps) {
  const count = props.filteredTransactions.length;
  const { income, expenses, net } = props.summary;
  return (
    <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[0.9375rem]" aria-live="polite">
      <span>
        {props.isFiltering
          ? `${count.toLocaleString()} of ${props.totalCount.toLocaleString()} transactions`
          : `${count.toLocaleString()} ${count === 1 ? "transaction" : "transactions"}`}
      </span>
      <span className="text-muted-foreground">
        Income <span className="tabular-nums text-foreground">{formatMoney(income)}</span>
      </span>
      <span className="text-muted-foreground">
        Expenses <span className="tabular-nums text-foreground">{formatMoney(expenses)}</span>
      </span>
      <span className="text-muted-foreground">
        Net <span className="tabular-nums text-foreground">{formatMoney(net)}</span>
      </span>
      {props.isFiltering ? (
        <button type="button" className="text-link" onClick={props.onResetFilters}>
          Clear filters
        </button>
      ) : null}
    </div>
  );
}

function SelectionBar(props: TransactionsViewProps) {
  const selected = props.filteredTransactions.filter((transaction) => props.selectedIds.has(transaction.id));
  if (selected.length === 0) return null;
  const types = new Set(selected.map((transaction) => transaction.type));
  const type = types.size === 1 ? (types.has("income") ? "income" : "expense") : undefined;
  return (
    <div
      role="region"
      aria-label="Selected transactions"
      className="flex flex-wrap items-center gap-2 border-y border-rule bg-secondary px-3 py-2"
    >
      <p className="mr-2 text-sm font-semibold">{selected.length} selected</p>
      {type ? (
        <>
          <CategorySelector
            categories={props.categories}
            type={type}
            value={props.bulkCategoryId}
            onValueChange={props.onBulkCategoryChange}
            placeholder="Choose a category"
            aria-label="Category for selected transactions"
            className="h-9 min-h-0 w-64 bg-card py-0"
          />
          <Button size="sm" disabled={!props.bulkCategoryId || props.saving} onClick={() => void props.onApplyBulkCategory()}>
            {props.saving ? "Saving…" : "Set category"}
          </Button>
        </>
      ) : (
        <p className="text-sm">Select only income or only expenses to set one category.</p>
      )}
      <Button size="sm" variant="ghost" className="ml-auto" onClick={props.onClearSelection}>
        Clear selection
      </Button>
    </div>
  );
}

export function DeleteAction({
  transaction,
  disabled,
  onDelete,
  withText = false,
}: {
  transaction: Transaction;
  disabled: boolean;
  onDelete: (id: string) => void;
  withText?: boolean;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size={withText ? "sm" : "icon"}
          className={cn("text-destructive hover:text-destructive", !withText && "h-8 w-8")}
          disabled={disabled}
          onClick={(event) => event.stopPropagation()}
          aria-label={`Delete ${transaction.description}`}
        >
          {withText ? "Delete" : <Trash2 className="h-4 w-4" />}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent onClick={(event) => event.stopPropagation()}>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this transaction?</AlertDialogTitle>
          <AlertDialogDescription>
            {transaction.type === "transfer"
              ? "Both sides of this transfer will be permanently deleted, and both account balances will change."
              : `${transaction.description}, ${signedAmount(transaction)} on ${format(transactionDateToDate(transaction), "MMMM d, yyyy")}, will be permanently deleted.`}{" "}
            This cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            onClick={() => onDelete(transaction.id)}
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function LedgerTable({ docked, ...props }: TransactionsViewProps & { docked: boolean }) {
  const { getAccountName } = useAccounts();
  const rows = props.paginatedTransactions;
  const selectable = rows.filter(canCategorize);
  const allSelected = selectable.length > 0 && selectable.every((transaction) => props.selectedIds.has(transaction.id));
  const someSelected = selectable.some((transaction) => props.selectedIds.has(transaction.id));
  const open = docked ? props.onInspect : props.onEdit;

  const moveTo = (row: HTMLElement, index: number, step: 1 | -1) => {
    const next = rows[index + step];
    if (!next) return;
    if (docked) props.onInspect(next);
    ((step === 1 ? row.nextElementSibling : row.previousElementSibling) as HTMLElement | null)?.focus();
  };

  return (
    <Table className={docked ? "min-w-[600px]" : undefined}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="w-9">
            <Checkbox
              aria-label="Select this page"
              checked={allSelected ? true : someSelected ? "indeterminate" : false}
              onCheckedChange={(checked) => props.onTogglePage(checked === true)}
            />
          </TableHead>
          <TableHead className="w-20">Date</TableHead>
          <TableHead>Description</TableHead>
          <TableHead>Category</TableHead>
          <TableHead className={docked ? undefined : "hidden lg:table-cell"}>Account</TableHead>
          <TableHead className="text-right">Amount</TableHead>
          {docked ? null : (
            <TableHead className="hidden w-20 lg:table-cell">
              <span className="sr-only">Actions</span>
            </TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((transaction, index) => {
          const active = docked && props.activeTransactionId === transaction.id;
          const editable = canEditTransaction(transaction);
          return (
            <TableRow
              key={transaction.id}
              data-transaction-id={transaction.id}
              aria-current={active ? "true" : undefined}
              tabIndex={0}
              className={cn(
                "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                (docked || editable) && "cursor-pointer",
                active && "bg-secondary hover:bg-secondary",
              )}
              onClick={() => open(transaction)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter") props.onEdit(transaction);
                if (event.key === " " && canCategorize(transaction)) {
                  event.preventDefault();
                  props.onToggleSelected(transaction.id, !props.selectedIds.has(transaction.id));
                }
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  moveTo(event.currentTarget, index, event.key === "ArrowDown" ? 1 : -1);
                }
              }}
            >
              <TableCell onClick={(event) => event.stopPropagation()}>
                <Checkbox
                  aria-label={`Select ${transaction.description}`}
                  disabled={!canCategorize(transaction)}
                  checked={props.selectedIds.has(transaction.id)}
                  onCheckedChange={(checked) => props.onToggleSelected(transaction.id, checked === true)}
                />
              </TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground">
                {format(transactionDateToDate(transaction), "MMM d")}
              </TableCell>
              <TableCell className="max-w-72 truncate" title={transaction.description}>
                {transaction.description}
                {docked ? null : (
                  <span className="block truncate text-sm text-muted-foreground lg:hidden">
                    {getAccountName(transaction.accountId)}
                  </span>
                )}
              </TableCell>
              <TableCell className="max-w-64 truncate" title={categoryName(transaction)}>
                <CategoryText transaction={transaction} />
              </TableCell>
              <TableCell className={cn("max-w-44 truncate text-muted-foreground", !docked && "hidden lg:table-cell")}>
                {getAccountName(transaction.accountId)}
              </TableCell>
              <TableCell className={cn("whitespace-nowrap text-right tabular-nums", amountClass(transaction))}>
                {signedAmount(transaction)}
              </TableCell>
              {docked ? null : (
                <TableCell className="hidden py-0 lg:table-cell" onClick={(event) => event.stopPropagation()}>
                  <div className="flex justify-end">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      disabled={!editable}
                      onClick={() => props.onEdit(transaction)}
                      aria-label={`Edit ${transaction.description}`}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <DeleteAction transaction={transaction} disabled={props.isReadOnly} onDelete={props.onDelete} />
                  </div>
                </TableCell>
              )}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

function Inspector(props: TransactionsViewProps) {
  const { getAccountName } = useAccounts();
  const { getEnvelopeName } = useEnvelopes();
  const transaction = props.filteredTransactions.find((item) => item.id === props.activeTransactionId);

  if (!transaction) {
    return (
      <aside className="border-l border-rule pl-6 text-[0.9375rem] text-muted-foreground" aria-label="Transaction details">
        Select a row to see its details and set its category.
      </aside>
    );
  }

  const status = transactionStatus(transaction);
  const facts: Array<[string, string]> = [
    ["Date", format(transactionDateToDate(transaction), "MMMM d, yyyy")],
    ["Account", getAccountName(transaction.accountId)],
    ["Category", categoryName(transaction)],
    ...(transaction.envelopeId ? [["Envelope", getEnvelopeName(transaction.envelopeId)] as [string, string]] : []),
    ["Status", status?.label ?? "Posted"],
    ...(transaction.categorizationSource === "rule" ? [["Category set by", "Rule"] as [string, string]] : []),
    ...(transaction.categorizationSource === "claude" ? [["Category set by", "Claude"] as [string, string]] : []),
  ];

  return (
    <aside className="border-l border-rule pl-6" aria-label="Transaction details">
      <div className="sticky top-20 space-y-5" data-testid="transaction-inspector">
        <div>
          <h2 className="break-words text-base font-semibold">{transaction.description}</h2>
          <p className={cn("mt-1 text-xl font-semibold tabular-nums", amountClass(transaction))}>
            {signedAmount(transaction)}
          </p>
        </div>
        {canCategorize(transaction) ? (
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="inspector-category">
              Category
            </label>
            <CategorySelector
              id="inspector-category"
              categories={props.categories}
              type={transaction.type === "income" ? "income" : "expense"}
              value={props.inspectorCategoryId}
              onValueChange={props.onInspectorCategoryChange}
              placeholder="Choose a category"
            />
            <Button
              className="w-full"
              disabled={!props.inspectorCategoryId || props.saving}
              onClick={() => void props.onSaveAndNext()}
            >
              {props.saving ? "Saving…" : "Save and go to next"}
            </Button>
          </div>
        ) : transaction.allocations?.length ? (
          <table className="w-full text-sm">
            <caption className="pb-1 text-left font-medium">Split</caption>
            <tbody>
              {transaction.allocations.map((allocation) => (
                <tr key={allocation.id} className="border-t">
                  <td className="py-1.5 pr-3">{allocation.category}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatMoney(allocation.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-muted-foreground">
            A transfer moves money between your accounts, so it has no category.
          </p>
        )}
        <dl className="border-t text-sm">
          {facts.map(([term, detail]) => (
            <div key={term} className="flex justify-between gap-4 border-b py-1.5">
              <dt className="shrink-0 text-muted-foreground">{term}</dt>
              <dd className="min-w-0 break-words text-right">{detail}</dd>
            </div>
          ))}
        </dl>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => props.onEdit(transaction)}
            disabled={!canEditTransaction(transaction)}
          >
            Edit
          </Button>
          <DeleteAction transaction={transaction} disabled={props.isReadOnly} onDelete={props.onDelete} withText />
        </div>
      </div>
    </aside>
  );
}

function PhoneList(props: TransactionsViewProps) {
  const { getAccountName } = useAccounts();
  const groups: Array<{ date: string; rows: Transaction[] }> = [];
  for (const transaction of props.paginatedTransactions) {
    const date = format(transactionDateToDate(transaction), "EEEE, MMMM d");
    const current = groups.at(-1);
    if (current?.date === date) current.rows.push(transaction);
    else groups.push({ date, rows: [transaction] });
  }
  return (
    <div>
      {groups.map((group) => (
        <section key={group.date} aria-label={group.date}>
          <h2 className="border-b border-rule pb-1 pt-4 text-sm font-medium text-muted-foreground">{group.date}</h2>
          <ul>
            {group.rows.map((transaction) => (
              <li key={transaction.id} className="border-b">
                <button
                  type="button"
                  data-transaction-id={transaction.id}
                  className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-[var(--row-y)] text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => props.onEdit(transaction)}
                  disabled={!canEditTransaction(transaction)}
                >
                  <span className="min-w-0">
                    <span className="block truncate">{transaction.description}</span>
                    <span className="block truncate text-sm text-muted-foreground">
                      <CategoryText transaction={transaction} />
                      {" · "}
                      {getAccountName(transaction.accountId)}
                    </span>
                  </span>
                  <span className={cn("whitespace-nowrap text-right tabular-nums", amountClass(transaction))}>
                    {signedAmount(transaction)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The docked panel needs room beside the table; narrower screens use the editor. */
function useWideScreen() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1100px)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

/** One ledger. Compact spacing also docks the details panel beside it. */
export function TransactionsView(props: TransactionsViewProps) {
  const wide = useWideScreen();
  const docked = props.layout === "bookkeepers-desk" && wide;
  const first = (props.page - 1) * props.pageSize + 1;
  const last = Math.min(props.page * props.pageSize, props.filteredTransactions.length);

  return (
    <div className="space-y-4" data-layout={props.layout}>
      {props.isReadOnly ? (
        <p className="border-l-2 border-warning pl-3 text-[0.9375rem]">
          {props.activeYear} is a past year. You can correct its income and expenses, but not add, import, transfer or
          delete.
        </p>
      ) : null}
      <Filters {...props} />
      <SelectionBar {...props} />
      {props.paginatedTransactions.length === 0 ? (
        <p className="border-y border-rule py-8 text-[0.9375rem] text-muted-foreground">
          {props.isFiltering ? "No transactions match these filters." : `No transactions in ${props.activeYear} yet.`}
        </p>
      ) : props.isMobile ? (
        <PhoneList {...props} />
      ) : docked ? (
        <div className="grid grid-cols-[minmax(0,1fr)_18rem] gap-6">
          <LedgerTable {...props} docked />
          <Inspector {...props} />
        </div>
      ) : (
        <LedgerTable {...props} docked={false} />
      )}
      {props.totalPages > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
          <span>
            {first} to {last} of {props.filteredTransactions.length.toLocaleString()}
          </span>
          <Pagination
            currentPage={props.page}
            totalPages={props.totalPages}
            onPageChange={props.onPageChange}
            pageNeighbours={props.isMobile ? 0 : 1}
          />
        </div>
      ) : null}
    </div>
  );
}
