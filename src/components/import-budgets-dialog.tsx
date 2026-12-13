"use client";

import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Download, FileUp, Loader2, RotateCcw, Save, Upload } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useBudgets, BudgetImportPersistenceError, type BudgetImportResult } from "@/hooks/use-budgets";
import { useCategories } from "@/hooks/use-categories";
import {
  BUDGET_IMPORT_EXAMPLE,
  BUDGET_IMPORT_TEMPLATE,
  expandMonthlyMatrixRows,
  exportBudgetsCsv,
  formatBudgetImportSummary,
  parseBudgetAmountToMinor,
  planBudgetImport,
  suggestBudgetColumnMapping,
  type BudgetImportMapping,
  type BudgetImportMode,
  type BudgetImportPlan,
  type BudgetImportRow,
} from "@/lib/budget-import";
import { minorToMajor } from "@/lib/money";
import { CategorySelector } from "@/components/category-selector";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { budgetViewMinor, type BudgetViewBasis } from "@/lib/budget-calculations";

type Step = "upload" | "mapping" | "review" | "result";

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

const STATUS_LABELS: Record<string, string> = {
  new: "New",
  update: "Update",
  unchanged: "Unchanged",
  duplicate: "Duplicate",
  conflict: "Review needed",
  unmatched: "Not found",
  "category-required": "Category required",
  invalid: "Invalid",
  skipped: "Skipped",
};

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
    STATUS_LABELS[row.status] ?? row.status,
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

function statusClass(status: string) {
  if (status === "new") return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (status === "update") return "bg-amber-500/10 text-amber-700 dark:text-amber-300";
  if (["invalid", "conflict", "category-required", "unmatched"].includes(status)) return "bg-destructive/10 text-destructive";
  return "bg-muted text-muted-foreground";
}

function mappingOptions(headers: string[], selected: string) {
  return [<SelectItem value="__none__" key="__none__">Not mapped</SelectItem>, ...headers.map((header) => <SelectItem value={header} key={`${selected}-${header}`}>{header}</SelectItem>)];
}

export function ImportBudgetsDialog({
  isReadOnly = false,
  children,
}: {
  isReadOnly?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("upload");
  const [file, setFile] = useState<File | null>(null);
  const [records, setRecords] = useState<Record<string, string>[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<BudgetImportMapping>(EMPTY_MAPPING);
  const [year, setYear] = useState("");
  const [period, setPeriod] = useState<"" | "monthly" | "yearly">("");
  const [mode, setMode] = useState<BudgetImportMode>("create-and-update");
  const [rows, setRows] = useState<BudgetImportRow[]>([]);
  const [plan, setPlan] = useState<BudgetImportPlan | null>(null);
  const [query, setQuery] = useState("");
  const [confirmUpdates, setConfirmUpdates] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BudgetImportResult | null>(null);
  const [previewBasis, setPreviewBasis] = useState<BudgetViewBasis>("monthly");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { categories } = useCategories();
  const { budgets, importBudgets } = useBudgets();
  const { toast } = useToast();

  const reset = () => {
    setStep("upload"); setFile(null); setRecords([]); setHeaders([]); setMapping(EMPTY_MAPPING);
    setYear(""); setPeriod(""); setMode("create-and-update"); setRows([]); setPlan(null);
    setQuery(""); setConfirmUpdates(false); setBusy(false); setResult(null);
    setPreviewBasis("monthly");
  };

  const close = (nextOpen: boolean) => {
    if (!nextOpen) reset();
    setOpen(nextOpen);
  };

  const chooseFile = (nextFile: File | undefined) => {
    if (!nextFile) return;
    if (!nextFile.name.toLocaleLowerCase().endsWith(".csv")) {
      toast({ variant: "destructive", title: "Choose a CSV file", description: "Budget imports accept CSV files only." });
      return;
    }
    if (nextFile.size > 5 * 1024 * 1024) {
      toast({ variant: "destructive", title: "File is too large", description: "Choose a CSV file smaller than 5 MB." });
      return;
    }
    setFile(nextFile);
  };

  const parseFile = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const { default: Papa } = await import("papaparse");
      Papa.parse<Record<string, string>>(file, {
        header: true,
        skipEmptyLines: "greedy",
        delimitersToGuess: [",", "\t", ";", "|"],
        complete: (parsed) => {
          if (parsed.errors.length) {
            toast({ variant: "destructive", title: "Could not read CSV", description: parsed.errors[0].message });
            setBusy(false);
            return;
          }
          const nextHeaders = (parsed.meta.fields ?? []).filter(Boolean);
          setRecords(parsed.data);
          setHeaders(nextHeaders);
          setMapping(suggestBudgetColumnMapping(nextHeaders));
          setStep("mapping");
          setBusy(false);
        },
      });
    } catch (error) {
      setBusy(false);
      console.error("Budget CSV parser failed", { operation: "budgets.import.parse", errorCode: error instanceof Error ? error.name : "unknown" });
      toast({ variant: "destructive", title: "Unable to read CSV", description: "The CSV parser could not be loaded. Try again when connected." });
    }
  };

  const defaults = useMemo(() => ({
    year: year ? Number(year) : undefined,
    period: period || undefined,
  }), [period, year]);

  const buildPlan = () => {
    const parsedRows = expandMonthlyMatrixRows(records, mapping, defaults, categories);
    setRows(parsedRows);
    setPlan(planBudgetImport(parsedRows, budgets, mode, categories));
    setStep("review");
  };

  const updateRow = (rowNumber: number, changes: Partial<BudgetImportRow>) => {
    setRows((current) => current.map((row) => row.rowNumber === rowNumber ? { ...row, ...changes } : row));
  };

  useEffect(() => {
    if (step === "review" && rows.length > 0) setPlan(planBudgetImport(rows, budgets, mode, categories));
  }, [budgets, categories, mode, rows, step]);

  const filteredRows = useMemo(() => {
    if (!plan) return [];
    const term = query.trim().toLocaleLowerCase();
    return plan.rows.filter((row) => !term || [row.categoryLabel, row.message, STATUS_LABELS[row.status]].join(" ").toLocaleLowerCase().includes(term));
  }, [plan, query]);

  const handleImport = async () => {
    if (!plan || isReadOnly) return;
    if (plan.counts.update > 0 && !confirmUpdates) {
      toast({ variant: "destructive", title: "Confirm updates", description: "Check the confirmation box before updating existing budgets." });
      return;
    }
    if (plan.counts.create + plan.counts.update === 0) {
      toast({ variant: "destructive", title: "Nothing to import", description: "Resolve valid rows or change the import mode." });
      return;
    }
    setBusy(true);
    try {
      const imported = await importBudgets(plan, file?.name ?? "budget-import.csv");
      setResult(imported);
      setStep("result");
    } catch (error) {
      const message = error instanceof BudgetImportPersistenceError
        ? `${error.acknowledged} budget${error.acknowledged === 1 ? "" : "s"} acknowledged before the failure. Retry the import safely; existing identities are preserved.`
        : error instanceof Error ? error.message : "The budget import could not be saved.";
      toast({ variant: "destructive", title: "Budget import failed", description: message });
    } finally {
      setBusy(false);
    }
  };

  const renderUpload = () => (
    <>
      <DialogHeader>
        <DialogTitle>Step 1: Upload budgets</DialogTitle>
        <DialogDescription>Upload a CSV, then map and review every budget before anything is saved. No year or period is assumed.</DialogDescription>
      </DialogHeader>
      <div className="space-y-4 py-4">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => downloadText("ledgerly-budget-template.csv", BUDGET_IMPORT_TEMPLATE)}><Download className="mr-2 h-4 w-4" />Blank template</Button>
          <Button type="button" variant="outline" onClick={() => downloadText("ledgerly-budget-example.csv", BUDGET_IMPORT_EXAMPLE)}><Download className="mr-2 h-4 w-4" />Example CSV</Button>
        </div>
        <div className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">
          Supported layouts include category + amount lists, full category paths, annual budgets, and monthly matrices. Amounts must use USD with at most two decimal places. Blank cells are not zero; enter 0 for an explicit zero allocation.
        </div>
        <div
          className="flex min-h-44 cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 text-center hover:bg-muted/50"
          onDragOver={(event: DragEvent<HTMLDivElement>) => event.preventDefault()}
          onDrop={(event) => { event.preventDefault(); chooseFile(event.dataTransfer.files[0]); }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") fileInputRef.current?.click(); }}
          aria-label="Choose a budget CSV file"
        >
          <FileUp className="mb-3 h-10 w-10 text-muted-foreground" />
          <p className="text-sm"><span className="font-semibold">Click to choose</span> or drag and drop</p>
          <p className="text-xs text-muted-foreground">CSV, maximum 5 MB</p>
          <input ref={fileInputRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(event) => chooseFile(event.target.files?.[0])} />
        </div>
        {file ? <p className="text-center text-sm text-muted-foreground">{file.name} · ready to read</p> : null}
      </div>
      <DialogFooter>
        <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
        <Button onClick={() => void parseFile()} disabled={!file || busy}><Upload className="mr-2 h-4 w-4" />Read CSV<ArrowRight className="ml-2 h-4 w-4" /></Button>
      </DialogFooter>
    </>
  );

  const renderMapping = () => {
    const field = (label: string, key: keyof Omit<BudgetImportMapping, "monthColumns">, required = false) => (
      <div className="space-y-1" key={key}>
        <Label>{label}{required ? <span className="text-destructive"> *</span> : null}</Label>
        <Select value={mapping[key] || "__none__"} onValueChange={(value) => setMapping((current) => ({ ...current, [key]: value === "__none__" ? "" : value }))}>
          <SelectTrigger><SelectValue placeholder="Not mapped" /></SelectTrigger>
          <SelectContent>{mappingOptions(headers, mapping[key])}</SelectContent>
        </Select>
      </div>
    );
    return (
      <>
        <DialogHeader><DialogTitle>Step 2: Map columns</DialogTitle><DialogDescription>{file?.name} · {records.length} detected data rows. Choose the source columns; unresolved rows remain visible for correction.</DialogDescription></DialogHeader>
        <div className="max-h-[min(62vh,40rem)] space-y-5 overflow-y-auto py-4 pr-1">
          <div className="grid gap-4 sm:grid-cols-2">{field("Full category path", "categoryPath")} {field("Category", "category")} {field("Subcategory", "subcategory")} {field("Category ID", "categoryId")} {field("Amount", "amount")} {field("Period", "period")} {field("Year", "year")} {field("Month", "month")} {field("Budget ID", "budgetId")} {field("Allocation type", "allocationType")} {field("Allocation behavior", "allocationBehavior")}</div>
          <div className="grid gap-4 rounded-md border p-4 sm:grid-cols-3">
            <div className="sm:col-span-3"><p className="text-sm font-medium">Monthly matrix columns</p><p className="text-xs text-muted-foreground">If mapped, each nonblank month becomes its own month-specific budget. Do not also map Amount or Month.</p></div>
            {([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const).map((month) => <div className="space-y-1" key={month}><Label>{new Date(2020, month - 1, 1).toLocaleString("en-US", { month: "long" })}</Label><Select value={mapping.monthColumns[month] || "__none__"} onValueChange={(value) => setMapping((current) => ({ ...current, monthColumns: { ...current.monthColumns, [month]: value === "__none__" ? "" : value } }))}><SelectTrigger><SelectValue placeholder="Not mapped" /></SelectTrigger><SelectContent>{mappingOptions(headers, mapping.monthColumns[month] ?? "")}</SelectContent></Select></div>)}
          </div>
          <div className="grid gap-4 rounded-md border p-4 sm:grid-cols-3">
            <div className="space-y-1"><Label>Fallback year</Label><Input inputMode="numeric" placeholder="Required when CSV omits year" value={year} onChange={(event) => setYear(event.target.value)} /></div>
            <div className="space-y-1"><Label>Fallback period</Label><Select value={period || "__none__"} onValueChange={(value) => setPeriod(value === "__none__" ? "" : value as "monthly" | "yearly")}><SelectTrigger><SelectValue placeholder="Required when omitted" /></SelectTrigger><SelectContent><SelectItem value="__none__">Select period</SelectItem><SelectItem value="monthly">Monthly</SelectItem><SelectItem value="yearly">Annual</SelectItem></SelectContent></Select></div>
            <div className="space-y-1"><Label>Conflict mode</Label><Select value={mode} onValueChange={(value) => setMode(value as BudgetImportMode)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="create-only">Create new only</SelectItem><SelectItem value="update-only">Update existing only</SelectItem><SelectItem value="create-and-update">Create and update</SelectItem></SelectContent></Select></div>
          </div>
          <p className="text-xs text-muted-foreground">Quarterly, custom, and fiscal-year values are not collapsed into monthly or annual budgets. Ledgerly currently stores calendar-year monthly/yearly allocations only.</p>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setStep("upload")}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button><Button onClick={buildPlan}>Review budgets<ArrowRight className="ml-2 h-4 w-4" /></Button></DialogFooter>
      </>
    );
  };

  const renderReview = () => {
    if (!plan) return null;
    return (
      <>
        <DialogHeader><DialogTitle>Step 3: Review and validate</DialogTitle><DialogDescription>{formatBudgetImportSummary(plan)} Totals are calculated in integer cents and existing budgets are matched by category, period, year, and month.</DialogDescription></DialogHeader>
        <div className="space-y-4 py-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Card><CardHeader className="p-3"><CardDescription>Raw imported rows</CardDescription><CardTitle className="text-lg">${minorToMajor(plan.totals.rawProposedMinor).toFixed(2)}</CardTitle><p className="text-xs text-muted-foreground">Diagnostic sum; includes overlapping hierarchy rows.</p></CardHeader></Card><Card><CardHeader className="p-3"><CardDescription>Consolidated proposed</CardDescription><CardTitle className="text-lg">${minorToMajor(plan.totals.consolidatedProposedMinor).toFixed(2)}</CardTitle><p className="text-xs text-muted-foreground">Top-level effective allocation.</p></CardHeader></Card><Card><CardHeader className="p-3"><CardDescription>Net consolidated change</CardDescription><CardTitle className={cn("text-lg", plan.totals.consolidatedProposedMinor - plan.totals.consolidatedExistingMinor < 0 ? "text-emerald-700" : "text-amber-700")}>${minorToMajor(plan.totals.consolidatedProposedMinor - plan.totals.consolidatedExistingMinor).toFixed(2)}</CardTitle></CardHeader></Card><Card><CardHeader className="p-3"><CardDescription>Row allocation change</CardDescription><CardTitle className="text-lg">${minorToMajor(plan.totals.netChangeMinor).toFixed(2)}</CardTitle></CardHeader></Card></div>
          {plan.hierarchyDiagnostics.length > 0 ? <p className="text-xs text-muted-foreground">Hierarchy diagnostics: {plan.hierarchyDiagnostics.join(" ")}</p> : null}
          <Input placeholder="Search categories or validation messages" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search budget import rows" />
          <div className="flex w-fit rounded-lg border bg-card p-1" role="group" aria-label="Budget import preview basis">
            {(["monthly", "yearly"] as const).map((basis) => <Button key={basis} type="button" size="sm" variant={previewBasis === basis ? "default" : "ghost"} onClick={() => setPreviewBasis(basis)}>{basis === "monthly" ? "Monthly preview" : "Yearly preview"}</Button>)}
          </div>
          <div className="max-h-[min(48vh,30rem)] overflow-auto rounded-md border"><Table><TableHeader className="sticky top-0 z-10 bg-background"><TableRow><TableHead>Row</TableHead><TableHead>Category</TableHead><TableHead>Current</TableHead><TableHead>Proposed</TableHead><TableHead>Change</TableHead><TableHead>{previewBasis === "monthly" ? "Monthly equivalent" : "Yearly equivalent"}</TableHead><TableHead>Period</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Action</TableHead></TableRow></TableHeader><TableBody>{filteredRows.map((row) => { const currentMinor = row.existingBudget ? (row.existingBudget.amountMinor ?? Math.round(row.existingBudget.amount * 100)) : 0; const changeMinor = (row.amountMinor ?? 0) - currentMinor; const previewMinor = row.amountMinor === undefined || !row.period ? 0 : budgetViewMinor({ id: `row-${row.rowNumber}`, categoryId: row.categoryId ?? "", amount: minorToMajor(row.amountMinor), amountMinor: row.amountMinor, period: row.period, year: row.year ?? 0, ...(row.month === undefined ? {} : { month: row.month }) }, previewBasis, row.month ?? 1); return <TableRow key={`${row.rowNumber}-${row.month ?? ""}`}><TableCell>{row.rowNumber}{row.month ? ` · ${new Date(2020, row.month - 1, 1).toLocaleString("en-US", { month: "short" })}` : ""}</TableCell><TableCell className="min-w-[15rem] max-w-[24rem]"><div className="break-words font-medium">{row.categoryLabel || "—"}</div>{row.status === "category-required" || row.status === "conflict" || row.status === "unmatched" ? <CategorySelector categories={categories} type="expense" value={row.categoryId ?? ""} onValueChange={(value) => updateRow(row.rowNumber, { categoryId: value, categoryMatch: "manual", error: undefined })} placeholder="Choose category" className="mt-2 min-h-9" /> : null}</TableCell><TableCell className="whitespace-nowrap text-sm text-muted-foreground">${minorToMajor(currentMinor).toFixed(2)}</TableCell><TableCell className="min-w-32"><Input aria-label={`Proposed amount for row ${row.rowNumber}`} value={row.amountMinor === undefined ? "" : minorToMajor(row.amountMinor).toFixed(2)} onChange={(event) => { try { updateRow(row.rowNumber, { amountMinor: parseBudgetAmountToMinor(event.target.value), error: undefined }); } catch (error) { updateRow(row.rowNumber, { amountMinor: undefined, error: error instanceof Error ? error.message : "Invalid amount." }); } }} /><p className={cn("mt-1 text-xs", changeMinor > 0 ? "text-amber-700" : changeMinor < 0 ? "text-emerald-700" : "text-muted-foreground")}>Change: {changeMinor > 0 ? "+" : ""}${minorToMajor(changeMinor).toFixed(2)}</p></TableCell><TableCell className="whitespace-nowrap text-sm">${minorToMajor(previewMinor).toFixed(2)}</TableCell><TableCell>{row.period === "yearly" ? "Annual" : row.period === "monthly" ? (row.month ? `Monthly · ${row.month}` : "Monthly") : "—"}</TableCell><TableCell><Badge className={cn("whitespace-nowrap", statusClass(row.status))}>{STATUS_LABELS[row.status] ?? row.status}</Badge><p className="mt-1 max-w-64 text-xs text-muted-foreground">{row.message ?? row.error ?? "Ready"}</p></TableCell><TableCell className="text-right"><Button variant="ghost" size="sm" onClick={() => updateRow(row.rowNumber, { skipped: !row.skipped })}>{row.skipped ? "Include" : "Exclude"}</Button></TableCell></TableRow>; })}</TableBody></Table></div>
          {plan.counts.update > 0 ? <label className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm"><input type="checkbox" checked={confirmUpdates} onChange={(event) => setConfirmUpdates(event.target.checked)} className="mt-1" /><span>I reviewed the existing-budget changes and explicitly authorize updating {plan.counts.update} allocation{plan.counts.update === 1 ? "" : "s"}.</span></label> : null}
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setStep("mapping")}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button><Button onClick={() => void handleImport()} disabled={busy || isReadOnly || plan.counts.create + plan.counts.update === 0}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Confirm import</Button></DialogFooter>
      </>
    );
  };

  const renderResult = () => (
    <>
      <DialogHeader><DialogTitle>Budget import complete</DialogTitle><DialogDescription>Primary budget writes were acknowledged. Derived dashboards and the Budget Portal will reflect the saved allocations through their existing listeners.</DialogDescription></DialogHeader>
      <div className="space-y-4 py-5"><div className="rounded-md border bg-muted/30 p-4 text-sm">{result?.created ?? 0} created · {result?.updated ?? 0} updated · {result?.unchanged ?? 0} unchanged · {result?.skipped ?? 0} skipped · {result?.invalid ?? 0} invalid.</div><p className="text-sm text-muted-foreground">Import ID: <span className="font-mono">{result?.importId}</span></p><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => plan && downloadText("ledgerly-budget-import-results.csv", resultCsv(plan))}><Download className="mr-2 h-4 w-4" />Download result report</Button><Button variant="outline" onClick={() => { setStep("upload"); setFile(null); setRecords([]); setPlan(null); }}><RotateCcw className="mr-2 h-4 w-4" />Import another file</Button></div></div>
      <DialogFooter><DialogClose asChild><Button>Done</Button></DialogClose></DialogFooter>
    </>
  );

  return <Dialog open={open} onOpenChange={close}>{children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}<DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-6xl" onInteractOutside={(event) => { if (busy) event.preventDefault(); }}>{step === "upload" ? renderUpload() : step === "mapping" ? renderMapping() : step === "review" ? renderReview() : renderResult()}</DialogContent></Dialog>;
}

export function ExportBudgetsButton({ isReadOnly = false }: { isReadOnly?: boolean }) {
  const { budgets } = useBudgets();
  const { categories } = useCategories();
  return <Button variant="outline" disabled={isReadOnly || budgets.length === 0} onClick={() => downloadText("ledgerly-budgets-export.csv", exportBudgetsCsv(budgets, categories))}><Download className="mr-2 h-4 w-4" />Export budgets</Button>;
}
