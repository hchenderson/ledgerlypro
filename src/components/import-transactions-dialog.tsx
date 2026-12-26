"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CategorySelector } from "@/components/category-selector";
import { useAccounts } from "@/hooks/use-accounts";
import { useCategories } from "@/hooks/use-categories";
import { useToast } from "@/hooks/use-toast";
import { useAllTransactions } from "@/hooks/use-transactions";
import { findCategoryByIdRecursive } from "@/lib/category-tree";
import {
  TransactionImportPersistenceError,
  type TransactionImportSummary,
} from "@/lib/transaction-import";
import {
  buildImportRows,
  describeDuplicate,
  editImportRow,
  findImportCategory,
  importTransactionsFromReview,
  neededFallbacks,
  reviewImportRows,
  type ImportColumnMapping,
  type ImportFallbackCategories,
  type ImportField,
  type ImportRow,
  type ImportRowStatus,
  type ReviewedImportRow,
} from "@/lib/transaction-import-review";
import { cn } from "@/lib/utils";
import type { Transaction } from "@/types";

type ImportStep = "upload" | "mapping" | "review";
type RowFilter = "all" | ImportRowStatus;

const PAGE_SIZE = 50;
const NO_COLUMN = "__none__";
const EMPTY_MAPPING: ImportColumnMapping = {
  date: "", description: "", credit: "", debit: "", category: "",
};
const REQUIRED_COLUMNS = ["date", "description", "credit", "debit"] as const;
const COLUMN_LABELS: Record<keyof ImportColumnMapping, string> = {
  date: "Date",
  description: "Description",
  credit: "Money in",
  debit: "Money out",
  category: "Category (optional)",
};
const FALLBACKS = {
  expense: { name: "Uncategorized", type: "expense", icon: "HelpCircle" },
  income: { name: "Other Income", type: "income", icon: "Landmark" },
} as const;

interface ImportTransactionsDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onTransactionsImported: (
    transactions: Omit<Transaction, "id">[],
    allowedDuplicates?: ReadonlySet<number>,
  ) => Promise<TransactionImportSummary>;
  children?: ReactNode;
}

const count = (value: number, one: string, many = `${one}s`) => `${value} ${value === 1 ? one : many}`;

export function ImportTransactionsDialog({
  isOpen,
  onOpenChange,
  onTransactionsImported,
  children,
}: ImportTransactionsDialogProps) {
  const [step, setStep] = useState<ImportStep>("upload");
  const [file, setFile] = useState<File | null>(null);
  const [records, setRecords] = useState<Record<string, unknown>[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<ImportColumnMapping>(EMPTY_MAPPING);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [filter, setFilter] = useState<RowFilter>("all");
  const [page, setPage] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const { toast } = useToast();
  const { categories, addCategory } = useCategories();
  const { activeAccounts, primaryAccountId, selectedAccountIds } = useAccounts();
  const selectedActiveAccountId =
    selectedAccountIds.length === 1 &&
    activeAccounts.some((account) => account.id === selectedAccountIds[0])
      ? selectedAccountIds[0]
      : undefined;
  const [accountId, setAccountId] = useState("");
  const { transactions: savedTransactions, loading: savedLoading } = useAllTransactions({
    enabled: isOpen,
    respectAccountFilter: false,
  });

  useEffect(() => {
    if (!isOpen || accountId) return;
    setAccountId(selectedActiveAccountId ?? primaryAccountId ?? "");
  }, [accountId, isOpen, primaryAccountId, selectedActiveAccountId]);

  const reviewed = useMemo(
    () => (step === "review" ? reviewImportRows(rows, accountId, savedTransactions) : []),
    [accountId, rows, savedTransactions, step],
  );
  const counts = useMemo(() => {
    const totals: Record<RowFilter, number> = { all: reviewed.length, ready: 0, fix: 0, duplicate: 0, skipped: 0 };
    for (const row of reviewed) totals[row.status] += 1;
    return totals;
  }, [reviewed]);
  const uncategorized = reviewed.filter((row) => row.status === "ready" && !row.row.categoryId).length;
  // A row keeps its place while it is being corrected, even once it no longer matches the filter.
  const [pinned, setPinned] = useState<ReadonlySet<number>>(new Set());
  const shown = filter === "all"
    ? reviewed
    : reviewed.filter((row) => row.status === filter || pinned.has(row.row.rowNumber));
  const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = shown.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const accountName = activeAccounts.find((account) => account.id === accountId)?.name;

  const handleClose = (open: boolean) => {
    if (!open) {
      setStep("upload");
      setFile(null);
      setRecords([]);
      setHeaders([]);
      setMapping(EMPTY_MAPPING);
      setRows([]);
      setFilter("all");
      setPage(0);
      setPinned(new Set());
      setIsLoading(false);
      setProblem(null);
      setAccountId("");
    }
    onOpenChange(open);
  };

  const chooseFile = (next: File | undefined) => {
    if (!next) return;
    if (next.size > 5 * 1024 * 1024) {
      setFile(null);
      setProblem("That file is larger than 5 MB. Export a shorter date range and try again.");
      return;
    }
    if (!/\.(csv|txt|tsv)$/i.test(next.name)) {
      setFile(null);
      setProblem("Choose a CSV file. Most banks offer one under Export or Download.");
      return;
    }
    setProblem(null);
    setFile(next);
  };

  const readFile = async () => {
    if (!file || !accountId) return;
    setIsLoading(true);
    setProblem(null);
    try {
      const { default: Papa } = await import("papaparse");
      Papa.parse<Record<string, unknown>>(file, {
        header: true,
        // Blank lines are ignored later, so row numbers still match the file.
        skipEmptyLines: false,
        delimitersToGuess: [",", "\t", ";"],
        complete: (results) => {
          setIsLoading(false);
          const nextHeaders = (results.meta.fields ?? []).filter((header) => header.trim());
          // Lines with too few or too many columns stay in the review as rows to
          // check. Only a broken quote makes the rest of a file unreadable.
          const fatal = results.errors.find((error) => error.type === "Quotes");
          if (fatal) {
            setProblem(`Row ${(fatal.row ?? 0) + 1} has a quotation mark that is never closed, so the rest of the file cannot be read safely. Fix that line and choose the file again.`);
            return;
          }
          if (nextHeaders.length < 2 || results.data.length === 0) {
            setProblem("This file has no rows under a header line.");
            return;
          }
          const find = (...candidates: string[]) =>
            nextHeaders.find((header) =>
              candidates.some((candidate) => header.trim().toLocaleLowerCase().includes(candidate)),
            ) ?? "";
          const amount = find("amount");
          setHeaders(nextHeaders);
          setMapping({
            date: find("date", "posted"),
            description: find("description", "merchant", "payee", "memo", "details"),
            credit: find("credit", "deposit", "income", "money in") || amount,
            debit: find("debit", "withdrawal", "expense", "money out") || amount,
            category: find("category"),
          });
          setRecords(results.data);
          setStep("mapping");
        },
        error: () => {
          setIsLoading(false);
          setProblem("The file could not be read. Choose it again.");
        },
      });
    } catch (error) {
      console.error("CSV parser failed to load:", error);
      setIsLoading(false);
      setProblem("The CSV reader could not be loaded. Check your connection and try again.");
    }
  };

  const openReview = () => {
    setRows(buildImportRows(records, mapping, categories));
    setFilter("all");
    setPage(0);
    setPinned(new Set());
    setProblem(null);
    setStep("review");
  };

  const changeRow = (rowNumber: number, change: (row: ImportRow) => ImportRow) => {
    setPinned((current) => new Set(current).add(rowNumber));
    setRows((current) => current.map((row) => (row.rowNumber === rowNumber ? change(row) : row)));
  };

  const save = async () => {
    if (counts.ready === 0) return;
    setIsLoading(true);
    setProblem(null);
    try {
      const fallback: ImportFallbackCategories = {};
      for (const type of neededFallbacks(reviewed)) {
        fallback[type] = findImportCategory(categories, FALLBACKS[type].name, type)
          ?? await addCategory({ ...FALLBACKS[type] });
      }
      const { transactions, allowedDuplicates } = importTransactionsFromReview(
        reviewed,
        accountId,
        (id) => findCategoryByIdRecursive(id, categories)?.name,
        fallback,
      );
      const result = await onTransactionsImported(transactions, allowedDuplicates);
      const left = counts.all - result.imported;
      toast({
        title: `${count(result.imported, "transaction")} added`,
        description: [
          left ? `${count(left, "row")} left out: ${[
            counts.fix ? `${counts.fix} not fixed` : "",
            counts.duplicate + result.duplicates ? `${counts.duplicate + result.duplicates} already in Ledgerly` : "",
            counts.skipped ? `${counts.skipped} skipped` : "",
          ].filter(Boolean).join(", ")}.` : "Every row in the file was added.",
          result.summaryRebuildFailed ? "Report totals are still refreshing." : "",
        ].filter(Boolean).join(" "),
      });
      handleClose(false);
    } catch (error) {
      console.error("Transaction import failed:", error);
      setIsLoading(false);
      if (error instanceof TransactionImportPersistenceError && error.imported > 0) {
        // Saved rows now match Ledgerly, so earlier "add anyway" choices could add them twice.
        setRows((current) => current.map((row) => ({ ...row, addAnyway: false })));
        setProblem(`${count(error.imported, "transaction was", "transactions were")} saved before the connection failed. Rows already saved are marked as duplicates below. Check any you chose to add anyway, then add the rest.`);
        return;
      }
      setProblem(`Nothing was added. ${error instanceof Error ? error.message : "Check your connection and try again."}`);
    }
  };

  const columnSelect = (column: keyof ImportColumnMapping) => (
    <div key={column} className="space-y-1.5">
      <Label htmlFor={`import-column-${column}`}>{COLUMN_LABELS[column]}</Label>
      <Select
        value={mapping[column] || (column === "category" ? NO_COLUMN : "")}
        onValueChange={(value) => setMapping((current) => ({ ...current, [column]: value === NO_COLUMN ? "" : value }))}
      >
        <SelectTrigger id={`import-column-${column}`}><SelectValue placeholder="Choose a column" /></SelectTrigger>
        <SelectContent>
          {column === "category" ? <SelectItem value={NO_COLUMN}>Not in this file</SelectItem> : null}
          {headers.map((header) => <SelectItem key={header} value={header}>{header}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );

  const problemMessage = problem ? (
    <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">{problem}</p>
  ) : null;

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      {children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}
      <DialogContent
        className={cn(step === "review" ? "sm:max-w-6xl" : "sm:max-w-xl")}
        onInteractOutside={(event) => event.preventDefault()}
      >
        {step === "upload" ? (
          <>
            <DialogHeader>
              <DialogTitle>Import transactions</DialogTitle>
              <DialogDescription>Nothing is saved until you check the rows and add them.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="import-account">Account</Label>
                <Select value={accountId} onValueChange={setAccountId}>
                  <SelectTrigger id="import-account"><SelectValue placeholder="Choose an account" /></SelectTrigger>
                  <SelectContent>
                    {activeAccounts.map((account) => (
                      <SelectItem key={account.id} value={account.id}>{account.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div
                className="space-y-1.5"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => { event.preventDefault(); chooseFile(event.dataTransfer.files[0]); }}
              >
                <Label htmlFor="import-file">CSV file from your bank</Label>
                <Input
                  id="import-file"
                  type="file"
                  accept=".csv,.txt,.tsv"
                  className="h-auto min-h-11 cursor-pointer py-2"
                  onChange={(event) => chooseFile(event.target.files?.[0])}
                />
                <p className="text-sm text-muted-foreground">
                  {file ? file.name : "Choose a file or drop one here, up to 5 MB."}
                </p>
              </div>
              {problemMessage}
            </div>
            <DialogFooter>
              <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
              <Button onClick={() => void readFile()} disabled={!file || !accountId || isLoading}>
                {isLoading ? <Loader2 className="animate-spin" /> : null} Continue
              </Button>
            </DialogFooter>
          </>
        ) : null}

        {step === "mapping" ? (
          <>
            <DialogHeader>
              <DialogTitle>Match the columns</DialogTitle>
              <DialogDescription>
                If your file has one amount column with minus signs, choose it for both money in and money out.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-2">
              {(["date", "description", "credit", "debit", "category"] as const).map(columnSelect)}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setStep("upload")}>Back</Button>
              <Button
                onClick={openReview}
                disabled={!REQUIRED_COLUMNS.every((column) => headers.includes(mapping[column])) || savedLoading}
              >
                {savedLoading ? <Loader2 className="animate-spin" /> : null} Check rows
              </Button>
            </DialogFooter>
          </>
        ) : null}

        {step === "review" ? (
          <>
            <DialogHeader>
              <DialogTitle>Check the rows</DialogTitle>
              <DialogDescription>
                {file?.name} into {accountName}.{" "}
                {counts.fix || counts.duplicate || uncategorized
                  ? `${[
                      counts.fix ? `${count(counts.fix, "row needs", "rows need")} a fix` : "",
                      counts.duplicate ? `${count(counts.duplicate, "row looks", "rows look")} like a transaction you already have` : "",
                      uncategorized ? `${count(uncategorized, "ready row has", "ready rows have")} no category yet` : "",
                    ].filter(Boolean).join(", ")}.`
                  : "Every row is ready."}
              </DialogDescription>
            </DialogHeader>
            {problemMessage}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Segmented
                label="Rows shown"
                value={filter}
                onChange={(value) => { setFilter(value); setPage(0); setPinned(new Set()); }}
                options={([
                  ["all", `All ${counts.all}`],
                  ["ready", `Ready ${counts.ready}`],
                  ["fix", `Needs a fix ${counts.fix}`],
                  ["duplicate", `Duplicates ${counts.duplicate}`],
                  ["skipped", `Skipped ${counts.skipped}`],
                ] as const).filter(([value]) => value === "all" || value === filter || counts[value] > 0)}
              />
              {pageCount > 1 ? (
                <div className="flex items-center gap-2 text-sm">
                  <Button variant="outline" size="sm" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</Button>
                  <span className="tabular-nums">{currentPage * PAGE_SIZE + 1} to {Math.min(shown.length, (currentPage + 1) * PAGE_SIZE)} of {shown.length}</span>
                  <Button variant="outline" size="sm" disabled={currentPage >= pageCount - 1} onClick={() => setPage(currentPage + 1)}>Next</Button>
                </div>
              ) : null}
            </div>
            <div className="min-h-0 overflow-auto border-y sm:max-h-[55dvh]" tabIndex={0} role="region" aria-label="Rows in this file">
              <table className="block w-full text-sm md:table">
                <thead className="sticky top-0 z-10 hidden bg-card md:table-header-group">
                  <tr className="border-b border-rule text-left text-muted-foreground">
                    <th className="px-2 py-2 text-right font-medium">Row</th>
                    <th className="px-2 py-2 font-medium">Result</th>
                    <th className="px-2 py-2 font-medium">Date</th>
                    <th className="px-2 py-2 font-medium">Description</th>
                    <th className="px-2 py-2 font-medium">Category</th>
                    <th className="px-2 py-2 text-right font-medium">Amount</th>
                    <th className="px-2 py-2"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="block md:table-row-group">
                  {pageRows.map((item) => (
                    <ReviewRow
                      key={item.row.rowNumber}
                      item={item}
                      category={
                        <CategorySelector
                          categories={categories}
                          type={item.type ?? (item.row.amount.trim().startsWith("-") ? "expense" : "income")}
                          value={item.row.categoryId ?? ""}
                          onValueChange={(value) => changeRow(item.row.rowNumber, (row) => ({ ...row, categoryId: value }))}
                          placeholder="Choose category"
                          aria-label={`Category for row ${item.row.rowNumber}`}
                          className="min-h-9 py-1"
                        />
                      }
                      onEdit={(field, value) => changeRow(item.row.rowNumber, (row) => editImportRow(row, { [field]: value }))}
                      onSkip={() => changeRow(item.row.rowNumber, (row) => ({ ...row, skipped: !row.skipped }))}
                      onAddAnyway={() => changeRow(item.row.rowNumber, (row) => ({ ...row, addAnyway: !row.addAnyway }))}
                    />
                  ))}
                </tbody>
              </table>
              {pageRows.length === 0 ? <p className="py-8 text-sm text-muted-foreground">No rows to show here.</p> : null}
            </div>
            <DialogFooter className="items-center">
              {counts.all > counts.ready ? (
                <p className="text-sm text-muted-foreground sm:mr-auto">
                  {count(counts.all - counts.ready, "row")} will be left out.
                </p>
              ) : null}
              <Button variant="outline" onClick={() => setStep("mapping")} disabled={isLoading}>Back</Button>
              <Button onClick={() => void save()} disabled={isLoading || counts.ready === 0}>
                {isLoading ? <Loader2 className="animate-spin" /> : null} Add {count(counts.ready, "transaction")}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ReviewRow({
  item,
  category,
  onEdit,
  onSkip,
  onAddAnyway,
}: {
  item: ReviewedImportRow;
  category: ReactNode;
  onEdit: (field: ImportField, value: string) => void;
  onSkip: () => void;
  onAddAnyway: () => void;
}) {
  const { row, status, problems, duplicateOf } = item;
  const id = `import-row-${row.rowNumber}`;
  const field = (name: ImportField, label: string, className: string) => (
    <>
      <Input
        value={row[name]}
        onChange={(event) => onEdit(name, event.target.value)}
        aria-label={`${label} for row ${row.rowNumber}`}
        aria-invalid={!row.skipped && Boolean(problems[name])}
        aria-describedby={problems[name] ? `${id}-${name}` : undefined}
        inputMode={name === "amount" ? "text" : undefined}
        disabled={row.skipped}
        className={cn("h-10 px-2 md:h-9", className)}
      />
      {problems[name] && !row.skipped ? (
        <span id={`${id}-${name}`} className="mt-1 block text-xs text-destructive">{problems[name]}</span>
      ) : null}
    </>
  );

  return (
    <tr className={cn("grid grid-cols-[minmax(0,1fr)_8rem] gap-x-3 gap-y-2 border-b py-3 md:table-row md:py-0 [&>td]:md:px-2 [&>td]:md:py-1.5 [&>td]:md:align-top", status === "skipped" && "text-muted-foreground")}>
      <td className="hidden pt-3 text-right tabular-nums text-muted-foreground md:table-cell"><span className="md:leading-9">{row.rowNumber}</span></td>
      <td className="col-span-2 md:w-36 md:leading-9">
        <span className="mr-2 text-muted-foreground md:hidden">Row {row.rowNumber}</span>
        {status === "fix" ? <span className="text-destructive">Needs a fix</span>
          : status === "duplicate" ? <span className="text-warning">Already in Ledgerly</span>
          : status === "skipped" ? "Skipped" : "Ready"}
        {duplicateOf && status !== "skipped" ? (
          <span className="block text-xs leading-4 text-muted-foreground">
            {describeDuplicate(duplicateOf)}{row.addAnyway ? ", adding anyway" : ""}
          </span>
        ) : null}
      </td>
      <td className="md:w-32">{field("date", "Date", "tabular-nums")}</td>
      <td className="order-1 col-span-2 md:order-none">{field("description", "Description", "")}</td>
      <td className="order-2 col-span-2 md:order-none md:w-56">
        {row.skipped ? null : category}
        {row.unmatchedCategory && !row.categoryId && !row.skipped ? (
          <span className="mt-1 block text-xs text-muted-foreground">File says “{row.unmatchedCategory}”</span>
        ) : null}
      </td>
      <td className="md:w-36">{field("amount", "Amount", "text-right tabular-nums")}</td>
      <td className="order-3 col-span-2 flex justify-end gap-1 md:order-none md:table-cell md:w-40 md:whitespace-nowrap md:text-right">
        {duplicateOf && !row.skipped ? (
          <Button type="button" variant="outline" size="sm" onClick={onAddAnyway} aria-pressed={row.addAnyway}>
            {row.addAnyway ? "Undo" : "Add anyway"}
          </Button>
        ) : null}
        <Button type="button" variant="ghost" size="sm" onClick={onSkip} aria-label={`${row.skipped ? "Include" : "Skip"} row ${row.rowNumber}`}>
          {row.skipped ? "Include" : "Skip"}
        </Button>
      </td>
    </tr>
  );
}
