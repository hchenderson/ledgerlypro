"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";

import { CategorySelector } from "@/components/category-selector";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/hooks/use-auth";
import { BudgetImportPersistenceError, useBudgets, type BudgetImportResult } from "@/hooks/use-budgets";
import { useCategories } from "@/hooks/use-categories";
import {
  BUDGET_IMPORT_EXAMPLE,
  BUDGET_IMPORT_TEMPLATE,
  editBudgetImportAmount,
  expandMonthlyMatrixRows,
  planBudgetImport,
  suggestBudgetColumnMapping,
  type BudgetImportMapping,
  type BudgetImportMode,
  type BudgetImportPlan,
  type BudgetImportRow,
  type BudgetImportStatus,
  type PlannedBudgetRow,
} from "@/lib/budget-import";
import { budgetAnnualMinor } from "@/lib/budget-calculations";
import { formatMoney } from "@/lib/format-money";
import { sumBudgetRowsWithoutHierarchy } from "@/lib/hierarchical-budget";
import { minorToMajor, moneyMinor } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { Budget } from "@/types";

type Step = "upload" | "mapping" | "review" | "result";
type RowGroup = "new" | "update" | "unchanged" | "fix" | "skipped";
type ColumnField = keyof Omit<BudgetImportMapping, "monthColumns">;

const PAGE_SIZE = 50;
const NO_COLUMN = "__none__";
const EMPTY_MAPPING: BudgetImportMapping = {
  categoryPath: "",
  category: "",
  subcategory: "",
  categoryId: "",
  amount: "",
  period: "",
  year: "",
  month: "",
  budgetId: "",
  allocationType: "",
  allocationBehavior: "",
  monthColumns: {},
};

const STATUS_LABELS: Record<BudgetImportStatus, string> = {
  new: "New",
  update: "Changes",
  unchanged: "No change",
  duplicate: "Repeated",
  conflict: "Needs a choice",
  unmatched: "Not found",
  "category-required": "Needs a category",
  invalid: "Needs a fix",
  skipped: "Left out",
};

const COLUMN_LABELS: Record<ColumnField, string> = {
  categoryPath: "Full category path",
  category: "Category",
  subcategory: "Subcategory",
  amount: "Amount",
  year: "Year",
  period: "Period",
  month: "Month",
  allocationBehavior: "Limit or additional",
  allocationType: "Subtotal or independent",
  categoryId: "Category ID",
  budgetId: "Budget ID",
};

const MAIN_COLUMNS: ColumnField[] = ["categoryPath", "category", "subcategory", "amount", "year", "period"];
const OTHER_COLUMNS: ColumnField[] = ["month", "allocationBehavior", "allocationType", "categoryId", "budgetId"];
const MONTHS = Array.from({ length: 12 }, (_, index) => ({
  month: index + 1,
  long: new Date(2020, index, 1).toLocaleString("en-US", { month: "long" }),
  short: new Date(2020, index, 1).toLocaleString("en-US", { month: "short" }),
}));

const money = (minor: number) => formatMoney(minorToMajor(minor));
const count = (value: number, one: string, many = `${one}s`) => `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`;

function rowGroup(status: BudgetImportStatus): RowGroup {
  if (status === "new" || status === "update" || status === "unchanged" || status === "skipped") return status;
  return "fix";
}

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function resultCsv(plan: BudgetImportPlan): string {
  const escape = (value: unknown) => {
    const text = String(value ?? "");
    const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const rows = plan.rows.map((row) => [
    row.rowNumber,
    STATUS_LABELS[row.status],
    row.categoryLabel,
    row.amountMinor === undefined ? "" : minorToMajor(row.amountMinor).toFixed(2),
    row.period ?? "",
    row.month ?? "",
    row.year ?? "",
    row.message ?? row.error ?? "",
  ]);
  return [["Row", "Result", "Category", "Amount", "Period", "Month", "Year", "Message"], ...rows]
    .map((row) => row.map(escape).join(","))
    .join("\n") + "\n";
}

export function ImportBudgetsDialog({
  isReadOnly = false,
  children,
}: {
  isReadOnly?: boolean;
  children?: ReactNode;
}) {
  const { activeYear } = useAuth();
  const { categories } = useCategories();
  const { budgets, importBudgets } = useBudgets();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("upload");
  const [file, setFile] = useState<File | null>(null);
  const [records, setRecords] = useState<Record<string, string>[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<BudgetImportMapping>(EMPTY_MAPPING);
  const [year, setYear] = useState("");
  const [period, setPeriod] = useState<"" | Budget["period"]>("");
  const [mode, setMode] = useState<BudgetImportMode>("create-and-update");
  const [rows, setRows] = useState<BudgetImportRow[]>([]);
  const [filter, setFilter] = useState<"all" | RowGroup>("all");
  const [pinned, setPinned] = useState<ReadonlySet<number>>(new Set());
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [confirmUpdates, setConfirmUpdates] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<{ saved: BudgetImportResult; plan: BudgetImportPlan } | null>(null);

  const reset = () => {
    setStep("upload");
    setFile(null);
    setRecords([]);
    setHeaders([]);
    setMapping(EMPTY_MAPPING);
    setYear("");
    setPeriod("");
    setMode("create-and-update");
    setRows([]);
    setFilter("all");
    setPinned(new Set());
    setQuery("");
    setPage(0);
    setConfirmUpdates(false);
    setBusy(false);
    setProblem(null);
    setResult(null);
  };

  const changeOpen = (next: boolean) => {
    if (busy) return;
    if (!next) reset();
    setOpen(next);
  };

  const chooseFile = (next: File | undefined) => {
    if (!next) return;
    setFile(null);
    if (!next.name.toLowerCase().endsWith(".csv")) {
      setProblem("Choose a CSV file. Spreadsheets need to be saved as CSV first.");
      return;
    }
    if (next.size > 5 * 1024 * 1024) {
      setProblem("That file is larger than 5 MB.");
      return;
    }
    setProblem(null);
    setFile(next);
  };

  const readFile = async () => {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      const { default: Papa } = await import("papaparse");
      Papa.parse<Record<string, string>>(file, {
        header: true,
        skipEmptyLines: "greedy",
        delimitersToGuess: [",", "\t", ";", "|"],
        error: (error) => {
          setBusy(false);
          setProblem(`The file could not be read. ${error.message}`);
        },
        complete: (parsed) => {
          setBusy(false);
          // A one-column file has no delimiter to detect, which is not a fault in the file.
          const fault = parsed.errors.find((error) => error.type !== "Delimiter");
          if (fault) {
            setProblem(`${fault.row === undefined ? "The file" : `Row ${fault.row + 2}`} could not be read. ${fault.message}.`);
            return;
          }
          if (parsed.data.length === 0) {
            setProblem("That file has no rows under its headings.");
            return;
          }
          const nextHeaders = (parsed.meta.fields ?? []).filter(Boolean);
          setRecords(parsed.data);
          setHeaders(nextHeaders);
          setMapping(suggestBudgetColumnMapping(nextHeaders));
          setStep("mapping");
        },
      });
    } catch (error) {
      setBusy(false);
      console.error("Budget CSV parser failed", { operation: "budgets.import.parse", errorCode: error instanceof Error ? error.name : "unknown" });
      setProblem("The file could not be read. Check your connection and try again.");
    }
  };

  const defaults = useMemo(() => ({ year: year ? Number(year) : undefined, period: period || undefined }), [period, year]);
  const usesMonthColumns = Object.values(mapping.monthColumns).some(Boolean);
  const yearIsValid = year === "" || (/^\d{4}$/.test(year) && Number(year) >= 1900 && Number(year) <= 2200);
  const missing = [
    mapping.categoryPath || mapping.category || mapping.subcategory || mapping.categoryId ? "" : "a category column",
    mapping.amount || usesMonthColumns ? "" : "an amount column",
    mapping.year || (year && yearIsValid) ? "" : "the year",
    mapping.period || period ? "" : "monthly or yearly",
  ].filter(Boolean);

  const plan = useMemo(
    () => (rows.length ? planBudgetImport(rows, budgets, mode, categories) : null),
    [budgets, categories, mode, rows],
  );
  const groups = useMemo(() => {
    const totals: Record<RowGroup, number> = { new: 0, update: 0, unchanged: 0, fix: 0, skipped: 0 };
    plan?.rows.forEach((row) => { totals[rowGroup(row.status)] += 1; });
    return totals;
  }, [plan]);
  const parentChoices = plan?.rows.filter((row) => row.needsParentChoice).length ?? 0;
  const willSave = groups.new + groups.update;

  // Agreeing to one set of changes must not carry over to a different one.
  const updateKey = plan?.rows
    .filter((row) => row.status === "update")
    .map((row) => `${row.existingBudget?.id}:${row.amountMinor}:${row.allocationBehavior ?? ""}`)
    .join("|") ?? "";
  useEffect(() => setConfirmUpdates(false), [updateKey]);

  const shown = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (plan?.rows ?? [])
      .map((row, index) => ({ row, index }))
      .filter(({ row, index }) => filter === "all" || rowGroup(row.status) === filter || pinned.has(index))
      .filter(({ row }) => !term || `${row.categoryLabel} ${row.message ?? ""}`.toLowerCase().includes(term));
  }, [filter, pinned, plan, query]);
  const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);

  const changeRow = (index: number, change: (row: BudgetImportRow) => BudgetImportRow) => {
    setPinned((current) => new Set(current).add(index));
    setRows((current) => current.map((row, position) => (position === index ? change(row) : row)));
  };
  const withParentChoice = (row: BudgetImportRow, behavior: "limit" | "additive"): BudgetImportRow => ({
    ...row,
    allocationBehavior: behavior,
    allocationType: behavior === "limit" ? "subtotal" : "independent",
  });

  const openReview = () => {
    setRows(expandMonthlyMatrixRows(records, mapping, defaults, categories));
    setFilter("all");
    setPinned(new Set());
    setQuery("");
    setPage(0);
    setProblem(null);
    setStep("review");
  };

  const save = async () => {
    if (!plan || isReadOnly || willSave === 0 || (groups.update > 0 && !confirmUpdates)) return;
    setBusy(true);
    setProblem(null);
    try {
      const saved = await importBudgets(plan, file?.name ?? "budget-import.csv");
      setResult({ saved, plan });
      setStep("result");
    } catch (error) {
      setProblem(error instanceof BudgetImportPersistenceError && error.acknowledged > 0
        ? `${count(error.acknowledged, "budget was", "budgets were")} saved before the connection failed. You can add the rest now. Nothing will be added twice.`
        : `Nothing was saved. ${error instanceof Error ? error.message : "Check your connection and try again."}`);
    } finally {
      setBusy(false);
    }
  };

  const columnSelect = (id: string, label: string, value: string, onChange: (value: string) => void) => (
    <div key={id} className="space-y-1.5">
      <Label htmlFor={`budget-column-${id}`}>{label}</Label>
      <Select value={value || NO_COLUMN} onValueChange={(next) => onChange(next === NO_COLUMN ? "" : next)}>
        <SelectTrigger id={`budget-column-${id}`}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_COLUMN}>Not in this file</SelectItem>
          {headers.map((header) => <SelectItem key={header} value={header}>{header}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
  const fieldSelect = (field: ColumnField) =>
    columnSelect(field, COLUMN_LABELS[field], mapping[field], (value) => setMapping((current) => ({ ...current, [field]: value })));

  const problemMessage = problem ? (
    <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">{problem}</p>
  ) : null;

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      {children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}
      <DialogContent
        className={step === "review" ? "sm:max-w-6xl" : "sm:max-w-xl"}
        onInteractOutside={(event) => event.preventDefault()}
      >
        {step === "upload" ? (
          <>
            <DialogHeader>
              <DialogTitle>Import budgets</DialogTitle>
              <DialogDescription>Nothing is saved until you check the rows and add them.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div
                className="space-y-1.5"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => { event.preventDefault(); chooseFile(event.dataTransfer.files[0]); }}
              >
                <Label htmlFor="budget-import-file">CSV file</Label>
                <Input
                  id="budget-import-file"
                  type="file"
                  accept=".csv,text/csv"
                  className="h-auto min-h-11 cursor-pointer py-2"
                  onChange={(event) => chooseFile(event.target.files?.[0])}
                />
                <p className="text-sm text-muted-foreground">{file ? file.name : "Choose a file or drop one here, up to 5 MB."}</p>
              </div>
              <p className="text-sm text-muted-foreground">
                Ledgerly stores monthly and yearly budgets for calendar years. Quarterly, fiscal-year and custom periods cannot be imported.
              </p>
              <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <button type="button" className="text-link" onClick={() => downloadText("ledgerly-budget-template.csv", BUDGET_IMPORT_TEMPLATE)}>Download a blank template</button>
                <button type="button" className="text-link" onClick={() => downloadText("ledgerly-budget-example.csv", BUDGET_IMPORT_EXAMPLE)}>Download an example</button>
              </p>
              {problemMessage}
            </div>
            <DialogFooter className="gap-2">
              <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
              <Button onClick={() => void readFile()} disabled={!file || busy}>
                {busy ? <Loader2 className="animate-spin" /> : null} Continue
              </Button>
            </DialogFooter>
          </>
        ) : null}

        {step === "mapping" ? (
          <>
            <DialogHeader>
              <DialogTitle>Match the columns</DialogTitle>
              <DialogDescription>{file?.name}, {count(records.length, "row")}</DialogDescription>
            </DialogHeader>
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">{MAIN_COLUMNS.map(fieldSelect)}</div>
              {mapping.year && mapping.period ? null : (
                <div className="grid gap-4 border-t border-rule pt-4 sm:grid-cols-2">
                  {mapping.year ? null : (
                    <div className="space-y-1.5">
                      <Label htmlFor="budget-import-year">Year for every row</Label>
                      <Input id="budget-import-year" inputMode="numeric" placeholder={String(activeYear)} value={year} aria-invalid={!yearIsValid} onChange={(event) => setYear(event.target.value.trim())} />
                    </div>
                  )}
                  {mapping.period ? null : (
                    <div className="space-y-1.5">
                      <p className="text-sm font-medium leading-none">Amounts are</p>
                      <Segmented label="Amounts are" value={period} onChange={setPeriod} options={[["monthly", "Monthly"], ["yearly", "Yearly"]] as const} className="flex" />
                    </div>
                  )}
                </div>
              )}
              <div className="space-y-1.5 border-t border-rule pt-4">
                <Label htmlFor="budget-import-mode">What to save</Label>
                <Select value={mode} onValueChange={(value) => setMode(value as BudgetImportMode)}>
                  <SelectTrigger id="budget-import-mode"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="create-and-update">New budgets and changes to existing ones</SelectItem>
                    <SelectItem value="create-only">New budgets only</SelectItem>
                    <SelectItem value="update-only">Changes to existing budgets only</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <details className="border-t border-rule pt-4" open={usesMonthColumns || undefined}>
                <summary className="cursor-pointer text-sm font-medium">A column for each month</summary>
                <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3">
                  {MONTHS.map(({ month, long }) => columnSelect(`month-${month}`, long, mapping.monthColumns[month] ?? "", (value) =>
                    setMapping((current) => ({ ...current, monthColumns: { ...current.monthColumns, [month]: value } }))))}
                </div>
              </details>
              <details className="border-t border-rule pt-4">
                <summary className="cursor-pointer text-sm font-medium">Other columns</summary>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">{OTHER_COLUMNS.map(fieldSelect)}</div>
              </details>
            </div>
            <DialogFooter className="items-center gap-2">
              {missing.length ? <p className="text-sm text-muted-foreground sm:mr-auto">Still needed: {missing.join(", ")}.</p> : null}
              <Button variant="outline" onClick={() => setStep("upload")}>Back</Button>
              <Button onClick={openReview} disabled={missing.length > 0 || !yearIsValid}>Check rows</Button>
            </DialogFooter>
          </>
        ) : null}

        {step === "review" && plan ? (
          <>
            <DialogHeader>
              <DialogTitle>Check the rows</DialogTitle>
              <DialogDescription>
                {file?.name}. {groups.fix ? `${count(groups.fix, "row needs", "rows need")} attention.` : "Nothing needs a fix."}
              </DialogDescription>
            </DialogHeader>
            {problemMessage}
            <ImportTotals plan={plan} />
            {parentChoices > 1 ? (
              <div className="flex flex-wrap items-center gap-2 border-l-2 border-warning pl-3 text-sm">
                <p className="mr-2">{parentChoices} categories have their own amount and rows under them.</p>
                <Button size="sm" variant="outline" onClick={() => setRows(rows.map((row, index) => plan.rows[index].needsParentChoice ? withParentChoice(row, "limit") : row))}>All include their lines</Button>
                <Button size="sm" variant="outline" onClick={() => setRows(rows.map((row, index) => plan.rows[index].needsParentChoice ? withParentChoice(row, "additive") : row))}>All add to their lines</Button>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Segmented
                label="Rows shown"
                value={filter}
                onChange={(value) => { setFilter(value); setPinned(new Set()); setPage(0); }}
                options={([
                  ["all", `All ${plan.rows.length}`],
                  ["fix", `Needs attention ${groups.fix}`],
                  ["new", `New ${groups.new}`],
                  ["update", `Changes ${groups.update}`],
                  ["unchanged", `No change ${groups.unchanged}`],
                  ["skipped", `Left out ${groups.skipped}`],
                ] as const).filter(([value]) => value === "all" || value === filter || groups[value] > 0)}
              />
              <Input value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} placeholder="Search rows" aria-label="Search budget import rows" className="w-full sm:ml-auto sm:w-52" />
              {pageCount > 1 ? (
                <div className="flex items-center gap-2 text-sm">
                  <Button variant="outline" size="sm" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</Button>
                  <span className="tabular-nums">{currentPage * PAGE_SIZE + 1} to {Math.min(shown.length, (currentPage + 1) * PAGE_SIZE)} of {shown.length}</span>
                  <Button variant="outline" size="sm" disabled={currentPage >= pageCount - 1} onClick={() => setPage(currentPage + 1)}>Next</Button>
                </div>
              ) : null}
            </div>
            <div className="min-h-0 overflow-auto border-y sm:max-h-[48dvh]" tabIndex={0} role="region" aria-label="Rows in this file">
              <table className="block w-full text-sm md:table">
                <thead className="sticky top-0 z-10 hidden bg-card md:table-header-group">
                  <tr className="border-b border-rule text-left text-muted-foreground">
                    <th className="px-2 py-2 text-right font-medium">Row</th>
                    <th className="px-2 py-2 font-medium">Category</th>
                    <th className="px-2 py-2 font-medium">Result</th>
                    <th className="px-2 py-2 font-medium">Period</th>
                    <th className="px-2 py-2 text-right font-medium">Now</th>
                    <th className="px-2 py-2 text-right font-medium">In the file</th>
                    <th className="px-2 py-2"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="block md:table-row-group">
                  {shown.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map(({ row, index }) => (
                    <ReviewRow
                      key={index}
                      row={row}
                      otherBudget={row.status === "new" ? budgets.find((budget) => budget.categoryId === row.categoryId && budget.year === row.year) : undefined}
                      category={
                        <CategorySelector
                          categories={categories}
                          type="expense"
                          value={row.categoryId ?? ""}
                          onValueChange={(value) => changeRow(index, (current) => ({ ...current, categoryId: value, categoryMatch: "manual", error: undefined }))}
                          placeholder="Choose category"
                          aria-label={`Category for row ${row.rowNumber}`}
                          className="mt-1 min-h-9 py-1"
                        />
                      }
                      onAmount={(text) => changeRow(index, (current) => editBudgetImportAmount(current, text, mapping, defaults, categories))}
                      onParentChoice={(behavior) => changeRow(index, (current) => withParentChoice(current, behavior))}
                      onSkip={() => changeRow(index, (current) => ({ ...current, skipped: !current.skipped }))}
                    />
                  ))}
                </tbody>
              </table>
              {shown.length === 0 ? <p className="py-8 text-sm text-muted-foreground">No rows to show here.</p> : null}
            </div>
            {groups.update > 0 ? (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={confirmUpdates} onCheckedChange={(checked) => setConfirmUpdates(checked === true)} />
                Replace {count(groups.update, "existing budget")} with the amounts in this file
              </label>
            ) : null}
            <DialogFooter className="items-center gap-2">
              {plan.rows.length > willSave ? (
                <p className="text-sm text-muted-foreground sm:mr-auto">{count(plan.rows.length - willSave, "row")} will not be saved.</p>
              ) : null}
              <Button variant="outline" onClick={() => setStep("mapping")} disabled={busy}>Back</Button>
              <Button onClick={() => void save()} disabled={busy || isReadOnly || willSave === 0 || (groups.update > 0 && !confirmUpdates)}>
                {busy ? <Loader2 className="animate-spin" /> : null} Save {count(willSave, "budget")}
              </Button>
            </DialogFooter>
          </>
        ) : null}

        {step === "result" && result ? (
          <>
            <DialogHeader>
              <DialogTitle>{count(result.saved.created + result.saved.updated, "budget")} saved</DialogTitle>
              <DialogDescription>{file?.name}, {count(result.plan.rows.length, "row")}</DialogDescription>
            </DialogHeader>
            <dl className="border-t border-rule text-[0.9375rem]">
              {([
                ["Added", result.saved.created],
                ["Changed", result.saved.updated],
                ["Already the same", result.saved.unchanged],
                ["Repeated in the file", result.plan.counts.duplicate],
                ["Left out or not resolved", result.saved.skipped],
                ["Not fixed", result.saved.invalid],
              ] as const).filter(([, value], index) => index < 2 || value > 0).map(([label, value]) => (
                <div key={label} className="flex justify-between border-b py-1.5">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="tabular-nums">{value.toLocaleString("en-US")}</dd>
                </div>
              ))}
            </dl>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => downloadText("ledgerly-budget-import-results.csv", resultCsv(result.plan))}>Download row results</Button>
              <Button variant="outline" onClick={reset}>Import another file</Button>
              <Button onClick={() => changeOpen(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ImportTotals({ plan }: { plan: BudgetImportPlan }) {
  const { consolidatedExistingMinor: before, consolidatedProposedMinor: after } = plan.totals;
  const years = [...new Set(plan.rows.flatMap((row) => (row.year ? [row.year] : [])))].sort();
  const overlaps = plan.rows.some((row) =>
    row.categoryLabel && plan.rows.some((other) => other.categoryLabel.startsWith(`${row.categoryLabel} >`)));
  const raw = sumBudgetRowsWithoutHierarchy(plan.rows.flatMap((row, index) => (row.budget ? [{ ...row.budget, id: String(index) }] : [])));
  return (
    <div className="space-y-1 text-[0.9375rem]">
      <p className="flex flex-wrap gap-x-5 gap-y-1 text-muted-foreground">
        <span>All budgets now <span className="tabular-nums text-foreground">{money(before)}</span></span>
        <span>After import <span className="font-semibold tabular-nums text-foreground">{money(after)}</span></span>
        <span>Change <span className="tabular-nums text-foreground">{after > before ? "+" : ""}{money(after - before)}</span></span>
        {years.length ? <span>File covers {years.join(", ")}</span> : null}
      </p>
      {overlaps ? (
        <p className="text-sm text-muted-foreground">
          The rows add up to {money(raw)} because some categories and their lines are both listed. Ledgerly counts them once.
        </p>
      ) : null}
    </div>
  );
}

function AmountInput({ row, onAmount }: { row: PlannedBudgetRow; onAmount: (text: string) => void }) {
  const [text, setText] = useState(row.amountMinor === undefined ? "" : minorToMajor(row.amountMinor).toFixed(2));
  return (
    <Input
      value={text}
      inputMode="decimal"
      aria-label={`Amount for row ${row.rowNumber}`}
      aria-invalid={row.amountMinor === undefined}
      disabled={row.skipped}
      className="h-10 px-2 text-right tabular-nums md:h-9"
      onChange={(event) => { setText(event.target.value); onAmount(event.target.value); }}
    />
  );
}

function ReviewRow({
  row,
  otherBudget,
  category,
  onAmount,
  onParentChoice,
  onSkip,
}: {
  row: PlannedBudgetRow;
  /** Another budget already saved for this category and year. */
  otherBudget?: Budget;
  category: ReactNode;
  onAmount: (text: string) => void;
  onParentChoice: (behavior: "limit" | "additive") => void;
  onSkip: () => void;
}) {
  const group = rowGroup(row.status);
  const needsCategory = row.status === "category-required" || row.categoryMatch === "manual" || Boolean(row.error?.includes("ambiguous"));
  const month = MONTHS.find((item) => item.month === row.month);
  // A recurring budget beside a single-month one is normal; two recurring ones are not.
  const second = otherBudget && otherBudget.month === undefined && row.month === undefined ? otherBudget : undefined;
  return (
    <tr className={cn("grid grid-cols-[minmax(0,1fr)_8rem] gap-x-3 gap-y-1.5 border-b py-3 md:table-row md:py-0 [&>td]:md:px-2 [&>td]:md:py-1.5 [&>td]:md:align-top", group === "skipped" && "text-muted-foreground")}>
      <td className="hidden text-right tabular-nums text-muted-foreground md:table-cell"><span className="md:leading-9">{row.rowNumber}</span></td>
      <td className="col-span-2 min-w-0 break-words md:w-72">
        <span className="font-medium md:inline-block md:py-2">{row.categoryLabel || "No category"}</span>
        {needsCategory && !row.skipped ? category : null}
      </td>
      <td className="col-span-2 md:w-64 md:!pt-3.5">
        <span className="mr-2 text-muted-foreground md:hidden">Row {row.rowNumber}</span>
        <span className={cn(group === "fix" && (row.status === "invalid" ? "text-destructive" : "text-warning"))}>{STATUS_LABELS[row.status]}</span>
        {row.message && !row.skipped ? <span className="block text-xs text-muted-foreground">{row.message}</span> : null}
        {second ? (
          <span className="block text-xs text-warning">
            This category already has a {second.period} budget of {money(moneyMinor(second))}. This adds a second one.
          </span>
        ) : null}
        {row.needsParentChoice ? (
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            <Button type="button" size="sm" variant="outline" onClick={() => onParentChoice("limit")}>Includes its lines</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => onParentChoice("additive")}>Adds to its lines</Button>
          </span>
        ) : null}
      </td>
      <td className="md:whitespace-nowrap md:!pt-3.5">
        {row.period === "yearly" ? "Yearly" : row.period === "monthly" ? month ? month.long : "Monthly" : "Unknown"} {row.year}
        {row.budget && row.month === undefined ? (
          <span className="block text-xs tabular-nums text-muted-foreground">
            {row.period === "yearly"
              ? `${money(Math.floor((row.amountMinor ?? 0) / 12))} a month`
              : `${money(budgetAnnualMinor({ ...row.budget, id: "" }))} a year`}
          </span>
        ) : null}
      </td>
      <td className="hidden text-right tabular-nums text-muted-foreground md:table-cell md:!pt-3.5">
        {row.existingBudget ? money(moneyMinor(row.existingBudget)) : "None"}
      </td>
      <td className="md:w-36">
        <AmountInput row={row} onAmount={onAmount} />
        {row.existingBudget ? (
          <span className="mt-1 block text-right text-xs tabular-nums text-muted-foreground md:hidden">Now {money(moneyMinor(row.existingBudget))}</span>
        ) : null}
      </td>
      <td className="col-span-2 text-right md:whitespace-nowrap">
        <Button type="button" variant="ghost" size="sm" onClick={onSkip} aria-label={`${row.skipped ? "Include" : "Leave out"} row ${row.rowNumber}${month ? `, ${month.long}` : ""}`}>
          {row.skipped ? "Include" : "Leave out"}
        </Button>
      </td>
    </tr>
  );
}
