"use client";

import {
  addMonths,
  differenceInCalendarMonths,
  endOfMonth,
  endOfYear,
  format,
  isSameDay,
  startOfMonth,
  startOfYear,
  subDays,
  subMonths,
} from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { DateRange } from "react-day-picker";

import { CategoryMultiSelect } from "@/components/category-selector";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SearchableMultiSelect } from "@/components/ui/searchable-multi-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ReportComparisonMode, ReportFilterConfiguration } from "@/lib/report-analytics";

type Option = { value: string; label: string };

const PRESETS = [
  ["this-month", "This month"],
  ["last-month", "Last month"],
  ["this-year", "Full year"],
  ["year-to-date", "Year to date"],
  ["first-half", "First half (Jan–Jun)"],
  ["second-half", "Second half (Jul–Dec)"],
  ["last-30", "Last 30 days"],
  ["last-90", "Last 90 days"],
  ["q1", "Quarter 1"],
  ["q2", "Quarter 2"],
  ["q3", "Quarter 3"],
  ["q4", "Quarter 4"],
] as const;

export function safeRange(range: DateRange | undefined, fallback: DateRange) {
  return {
    from: range?.from ?? fallback.from!,
    to: range?.to ?? range?.from ?? fallback.to!,
  };
}

export function rangeLabel(range: { from: Date; to: Date }) {
  return `${format(range.from, "MMM d, yyyy")}–${format(range.to, "MMM d, yyyy")}`;
}

function getPresetRange(value: string, activeYear: number) {
  const now = new Date();
  const base = new Date(activeYear, now.getMonth(), now.getDate());
  if (value === "this-month") return { from: startOfMonth(base), to: endOfMonth(base) };
  if (value === "last-month") {
    const date = subMonths(base, 1);
    return { from: startOfMonth(date), to: endOfMonth(date) };
  }
  if (value === "this-year") return { from: startOfYear(base), to: endOfYear(base) };
  if (value === "year-to-date") return { from: startOfYear(base), to: base };
  if (value === "first-half") return { from: new Date(activeYear, 0, 1), to: new Date(activeYear, 5, 30) };
  if (value === "second-half") return { from: new Date(activeYear, 6, 1), to: new Date(activeYear, 11, 31) };
  if (value === "last-30") return { from: subDays(base, 29), to: base };
  if (value === "last-90") return { from: subDays(base, 89), to: base };
  const quarter = /^q([1-4])$/.exec(value);
  if (quarter) {
    const startMonth = (Number(quarter[1]) - 1) * 3;
    return {
      from: new Date(activeYear, startMonth, 1),
      to: new Date(activeYear, startMonth + 3, 0),
    };
  }
  return null;
}

/** The preset the current dates match, so the control always says what is shown. */
function matchingPreset(range: { from: Date; to: Date }, activeYear: number) {
  return PRESETS.find(([value]) => {
    const preset = getPresetRange(value, activeYear);
    return preset && isSameDay(preset.from, range.from) && isSameDay(preset.to, range.to);
  })?.[0];
}

/** One, three or six whole months, which is what the arrows can step by. */
function wholeMonths(range: { from: Date; to: Date }) {
  if (!isSameDay(range.from, startOfMonth(range.from)) || !isSameDay(range.to, endOfMonth(range.to))) return 0;
  const months = differenceInCalendarMonths(range.to, range.from) + 1;
  return [1, 3, 6].includes(months) ? months : 0;
}

/** The accounts and filters in words, for the line under a report's title. */
export function describeReportScope(
  filters: ReportFilterConfiguration,
  getAccountName: (id?: string) => string,
  categoryOptions: Option[],
) {
  const { accountIds, transactionTypes, includedCategoryKeys, excludedCategoryKeys, includePending } = filters;
  const categoryNames = (keys: string[]) =>
    keys.length > 3
      ? `${keys.length} categories`
      : keys.map((key) => categoryOptions.find((option) => option.value === key)?.label.replace(/^(Income|Expense)\s*[·•]\s*/i, "") ?? key).join(", ");
  return [
    accountIds.length === 0 ? "All accounts" : accountIds.map((id) => getAccountName(id)).join(", "),
    transactionTypes.length === 2 ? "" : transactionTypes[0] === "income" ? "income only" : "expenses only",
    includedCategoryKeys.length > 0 ? `only ${categoryNames(includedCategoryKeys)}` : "",
    excludedCategoryKeys.length > 0 ? `without ${categoryNames(excludedCategoryKeys)}` : "",
    includePending ? "posted and pending" : "posted only",
  ].filter(Boolean).join(", ");
}

/** Dates, comparison, accounts and filters. Every report that can be filtered uses these. */
export function ReportFilterControls({
  idPrefix,
  activeYear,
  primaryRange,
  dateRange,
  onDateRangeChange,
  comparisonMode,
  onComparisonModeChange,
  customComparisonRange,
  onCustomComparisonRangeChange,
  accountOptions,
  categoryOptions,
  filters,
  onFiltersChange,
  showTransfers = true,
}: {
  idPrefix: string;
  /** The year the period list and the arrows stay inside. */
  activeYear: number;
  primaryRange: { from: Date; to: Date };
  dateRange: DateRange | undefined;
  onDateRangeChange: (range: DateRange | undefined) => void;
  comparisonMode: ReportComparisonMode;
  onComparisonModeChange: (mode: ReportComparisonMode) => void;
  customComparisonRange: DateRange | undefined;
  onCustomComparisonRangeChange: (range: DateRange | undefined) => void;
  accountOptions: Option[];
  categoryOptions: Option[];
  filters: ReportFilterConfiguration;
  onFiltersChange: (filters: ReportFilterConfiguration) => void;
  /** Off for a report that has no list of transfers. */
  showTransfers?: boolean;
}) {
  const { accountIds, transactionTypes, includedCategoryKeys, excludedCategoryKeys, includePending, includeTransfers } = filters;
  const change = (next: Partial<ReportFilterConfiguration>) => onFiltersChange({ ...filters, ...next });
  const setAccountIds = (next: string[]) => change({ accountIds: next });
  const months = wholeMonths(primaryRange);
  const stepRange = (direction: -1 | 1) => {
    const from = addMonths(primaryRange.from, direction * months);
    return { from, to: endOfMonth(addMonths(from, months - 1)) };
  };
  const canStep = (direction: -1 | 1) => {
    const next = stepRange(direction);
    return next.from.getFullYear() === activeYear && next.to.getFullYear() === activeYear;
  };
  const filterCount =
    (transactionTypes.length === 2 ? 0 : 1) +
    (includedCategoryKeys.length > 0 ? 1 : 0) +
    (excludedCategoryKeys.length > 0 ? 1 : 0) +
    (includePending ? 1 : 0) +
    (includeTransfers ? 0 : 1);

  return (
    <>
      <div className="flex w-full items-center gap-1 sm:w-auto">
        {months ? (
          <Button variant="outline" size="icon" aria-label="Earlier period" disabled={!canStep(-1)} onClick={() => onDateRangeChange(stepRange(-1))}><ChevronLeft className="h-4 w-4" /></Button>
        ) : null}
        <Select
          value={matchingPreset(primaryRange, activeYear) ?? "custom"}
          onValueChange={(value) => {
            const next = getPresetRange(value, activeYear);
            if (next) onDateRangeChange(next);
          }}
        >
          <SelectTrigger aria-label="Period" className="w-full min-w-0 sm:w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            {PRESETS.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
            <SelectItem value="custom">Other dates</SelectItem>
          </SelectContent>
        </Select>
        {months ? (
          <Button variant="outline" size="icon" aria-label="Later period" disabled={!canStep(1)} onClick={() => onDateRangeChange(stepRange(1))}><ChevronRight className="h-4 w-4" /></Button>
        ) : null}
      </div>
      <Popover>
        <PopoverTrigger asChild><Button variant="outline" className="font-normal">Dates</Button></PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-0"><Calendar mode="range" defaultMonth={primaryRange.from} selected={dateRange} onSelect={onDateRangeChange} numberOfMonths={1} /></PopoverContent>
      </Popover>
      <Select value={comparisonMode} onValueChange={(value) => onComparisonModeChange(value as ReportComparisonMode)}>
        <SelectTrigger aria-label="Compare with" className="min-w-0 flex-1 basis-[65%] sm:w-52 sm:flex-none"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="none">No comparison</SelectItem>
          <SelectItem value="previous-period">Against the days before</SelectItem>
          <SelectItem value="previous-month">Against the month before</SelectItem>
          <SelectItem value="previous-quarter">Against the quarter before</SelectItem>
          <SelectItem value="previous-year">Against last year</SelectItem>
          <SelectItem value="custom">Against other dates</SelectItem>
        </SelectContent>
      </Select>
      {comparisonMode === "custom" ? (
        <Popover>
          <PopoverTrigger asChild><Button variant="outline" className="font-normal">{customComparisonRange?.from ? rangeLabel({ from: customComparisonRange.from, to: customComparisonRange.to ?? customComparisonRange.from }) : "Choose comparison dates"}</Button></PopoverTrigger>
          <PopoverContent align="start" className="w-auto p-0"><Calendar mode="range" selected={customComparisonRange} onSelect={onCustomComparisonRangeChange} numberOfMonths={1} /></PopoverContent>
        </Popover>
      ) : null}
      <div className="hidden w-40 sm:block">
        <SearchableMultiSelect options={accountOptions} selected={accountIds} onChange={setAccountIds} placeholder="All accounts" searchPlaceholder="Search accounts…" className="md:min-h-10" />
      </div>
      <Popover>
        <PopoverTrigger asChild><Button variant="outline" className="font-normal">{filterCount > 0 ? `Filters (${filterCount})` : "Filters"}</Button></PopoverTrigger>
        <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-types`}>Show</Label>
            <Select value={transactionTypes.length === 2 ? "both" : transactionTypes[0]} onValueChange={(value) => change({ transactionTypes: value === "both" ? ["income", "expense"] : [value as "income" | "expense"] })}>
              <SelectTrigger id={`${idPrefix}-types`}><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="both">Income and expenses</SelectItem><SelectItem value="income">Income only</SelectItem><SelectItem value="expense">Expenses only</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:hidden">
            <Label>Accounts</Label>
            <SearchableMultiSelect options={accountOptions} selected={accountIds} onChange={setAccountIds} placeholder="All accounts" searchPlaceholder="Search accounts…" />
          </div>
          <div className="space-y-1.5">
            <Label>Only these categories</Label>
            <CategoryMultiSelect options={categoryOptions} selected={includedCategoryKeys} onChange={(next) => change({ includedCategoryKeys: next, excludedCategoryKeys: excludedCategoryKeys.filter((key) => !next.includes(key)) })} placeholder="All categories" searchPlaceholder="Search categories…" />
          </div>
          <div className="space-y-1.5">
            <Label>Leave out these categories</Label>
            <CategoryMultiSelect options={categoryOptions} selected={excludedCategoryKeys} onChange={(next) => change({ excludedCategoryKeys: next, includedCategoryKeys: includedCategoryKeys.filter((key) => !next.includes(key)) })} placeholder="None" searchPlaceholder="Search categories…" />
          </div>
          <Label className="flex min-h-11 items-center gap-3 font-normal md:min-h-8"><Checkbox checked={includePending} onCheckedChange={(checked) => change({ includePending: Boolean(checked) })} /> Count pending bank entries</Label>
          {showTransfers ? (
            <Label className="flex min-h-11 items-center gap-3 font-normal md:min-h-8"><Checkbox checked={includeTransfers} onCheckedChange={(checked) => change({ includeTransfers: Boolean(checked) })} /> List transfers</Label>
          ) : null}
          {filterCount > 0 ? (
            <Button variant="outline" size="sm" onClick={() => change({ transactionTypes: ["income", "expense"], includedCategoryKeys: [], excludedCategoryKeys: [], includePending: false, includeTransfers: true })}>Clear filters</Button>
          ) : null}
        </PopoverContent>
      </Popover>
    </>
  );
}
