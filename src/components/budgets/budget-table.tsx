"use client";

import { ChevronDown, ChevronRight, Pencil, Star } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { BudgetTableRow } from "@/lib/budget-table";
import { formatMoney } from "@/lib/format-money";
import { cn } from "@/lib/utils";

export interface BudgetTotals {
  allocationMinor: number;
  spendingMinor: number;
  remainingMinor: number;
  progress: number;
}

interface BudgetTableProps {
  rows: BudgetTableRow[];
  /** Shown only while the table lists every budget. */
  totals: BudgetTotals | null;
  expandedCategoryIds: ReadonlySet<string>;
  selectedBudgetIds: ReadonlySet<string>;
  selectableIds: string[];
  visibleColumns: ReadonlySet<string>;
  isReadOnly: boolean;
  isMobile: boolean;
  onToggleExpanded: (categoryId: string) => void;
  onToggleSelected: (budgetId: string) => void;
  onToggleAll: (selected: boolean) => void;
  onEdit: (row: BudgetTableRow) => void;
  onFavorite: (row: BudgetTableRow) => void;
}

const singleBudgetId = (row: BudgetTableRow) =>
  !row.isCalculated && row.sourceBudgetIds?.length === 1 ? row.sourceBudgetIds[0] : null;

/** Spending with nothing budgeted for it. A saved budget of $0 is a real budget. */
const hasNoBudget = (row: BudgetTableRow) => row.effectiveAllocationMinor === 0 && !row.sourceBudgetIds?.length;

/** Says how a parent relates to its lines, and only when that matters. */
export function budgetNote(row: BudgetTableRow): { text: string; warning: boolean } | null {
  if ((row.overallocatedMinor ?? 0) > 0) {
    return { text: `Lines exceed this by ${formatMoney((row.overallocatedMinor ?? 0) / 100)}`, warning: true };
  }
  if ((row.sourceBudgetIds?.length ?? 0) > 1) return { text: "More than one budget is saved here", warning: true };
  if (row.isCalculated) return row.hasChildren ? { text: "Total of its lines", warning: false } : null;
  if (row.rollupKind === "additive") return { text: "Added to its lines", warning: false };
  if (row.hasChildren && (row.unallocatedMinor ?? 0) > 0) {
    return { text: `${formatMoney((row.unallocatedMinor ?? 0) / 100)} not given to a line`, warning: false };
  }
  return null;
}

function UsedBar({ progress }: { progress: number }) {
  const over = progress > 100;
  return (
    <span className="block h-1.5 w-full bg-rule/40" aria-hidden="true">
      <span
        className={cn("block h-full", over ? "bg-destructive" : "bg-primary")}
        style={{ width: `${Math.max(0, Math.min(progress, 100))}%` }}
      />
    </span>
  );
}

function ExpandButton({ row, expanded, onToggle }: { row: BudgetTableRow; expanded: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="-my-1 flex h-8 w-6 shrink-0 items-center justify-center text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      onClick={onToggle}
      aria-label={`${expanded ? "Collapse" : "Expand"} ${row.leafName}`}
      aria-expanded={expanded}
    >
      {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
    </button>
  );
}

const indent = (row: BudgetTableRow, step: number) => ({ paddingInlineStart: `${Math.min(row.depth ?? 0, 6) * step}rem` });

function PhoneBudgets(props: BudgetTableProps) {
  return (
    <ul className="border-t border-rule">
      {props.rows.map((row) => {
        const editable = singleBudgetId(row) !== null && !props.isReadOnly;
        const note = budgetNote(row);
        return (
          <li key={row.categoryId} className="flex items-start gap-1 border-b py-3" style={indent(row, 0.75)}>
            {row.hasChildren ? (
              <ExpandButton
                row={row}
                expanded={props.expandedCategoryIds.has(row.categoryId)}
                onToggle={() => props.onToggleExpanded(row.categoryId)}
              />
            ) : (
              <span className="w-6 shrink-0" />
            )}
            <button
              type="button"
              className="min-w-0 flex-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
              disabled={!editable}
              onClick={() => props.onEdit(row)}
            >
              <span className="flex justify-between gap-3">
                <span className={cn("min-w-0 break-words", (row.depth ?? 0) === 0 && "font-semibold")}>{row.leafName}</span>
                <span className={cn("shrink-0 tabular-nums", row.remaining < 0 && "text-destructive")}>
                  {formatMoney(Math.abs(row.remaining))} {hasNoBudget(row) ? "spent" : row.remaining < 0 ? "over" : "left"}
                </span>
              </span>
              {hasNoBudget(row) ? <span className="block text-sm text-warning">No budget</span> : <>
              <span className="my-1.5 block"><UsedBar progress={row.progress} /></span>
              <span className="flex justify-between gap-3 text-sm text-muted-foreground">
                <span className="tabular-nums">
                  {formatMoney((row.totalSpendingMinor ?? 0) / 100)} of {formatMoney(row.effectiveAllocationMinor / 100)}
                </span>
                <span className="tabular-nums">{Math.round(row.progress)}%</span>
              </span>
              </>}
              {note?.warning ? <span className="block text-sm text-warning">{note.text}</span> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function BudgetTable(props: BudgetTableProps) {
  if (props.isMobile) return <PhoneBudgets {...props} />;
  const { visibleColumns, totals } = props;
  const show = (column: string) => visibleColumns.has(column);
  const selectedCount = props.selectableIds.filter((id) => props.selectedBudgetIds.has(id)).length;
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="w-9">
            <Checkbox
              className="block"
              aria-label="Select all shown budgets"
              disabled={props.isReadOnly || props.selectableIds.length === 0}
              checked={selectedCount > 0 && (selectedCount === props.selectableIds.length || "indeterminate")}
              onCheckedChange={(checked) => props.onToggleAll(checked === true)}
            />
          </TableHead>
          <TableHead>Category</TableHead>
          {show("budgeted") ? <TableHead className="text-right">Budgeted</TableHead> : null}
          {show("actual") ? <TableHead className="text-right">Spent</TableHead> : null}
          {show("remaining") ? <TableHead className="text-right">Remaining</TableHead> : null}
          {show("utilized") ? <TableHead className="text-right lg:w-44">Used</TableHead> : null}
          {show("status") ? <TableHead className="hidden pl-8 lg:table-cell">Notes</TableHead> : null}
          {show("actions") ? <TableHead className="w-10 lg:w-20"><span className="sr-only">Actions</span></TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {props.rows.map((row) => {
          const budgetId = singleBudgetId(row);
          const note = budgetNote(row);
          const top = (row.depth ?? 0) === 0;
          return (
            <TableRow key={row.categoryId} className={cn(top && "font-semibold")}>
              <TableCell>
                {budgetId ? (
                  <Checkbox
                    className="block"
                    aria-label={`Select ${row.pathLabel} budget`}
                    checked={props.selectedBudgetIds.has(budgetId)}
                    onCheckedChange={() => props.onToggleSelected(budgetId)}
                    disabled={props.isReadOnly}
                  />
                ) : null}
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-1" style={indent(row, 1.25)}>
                  {row.hasChildren ? (
                    <ExpandButton
                      row={row}
                      expanded={props.expandedCategoryIds.has(row.categoryId)}
                      onToggle={() => props.onToggleExpanded(row.categoryId)}
                    />
                  ) : (
                    <span className="w-6 shrink-0" />
                  )}
                  <span className="min-w-0 break-words" title={row.pathLabel}>{row.leafName}</span>
                </div>
              </TableCell>
              {show("budgeted") ? (
                <TableCell className="whitespace-nowrap text-right tabular-nums">
                  {hasNoBudget(row) ? <span className="font-normal text-warning">No budget</span> : formatMoney(row.effectiveAllocationMinor / 100)}
                </TableCell>
              ) : null}
              {show("actual") ? (
                <TableCell className="whitespace-nowrap text-right tabular-nums">{formatMoney((row.totalSpendingMinor ?? 0) / 100)}</TableCell>
              ) : null}
              {show("remaining") ? (
                <TableCell className={cn("whitespace-nowrap text-right tabular-nums", row.remaining < 0 && "text-destructive")}>
                  {formatMoney(row.remaining)}
                </TableCell>
              ) : null}
              {show("utilized") ? (
                <TableCell>
                  {hasNoBudget(row) ? null : <span className="flex items-center justify-end gap-2">
                    <span className="hidden min-w-12 flex-1 lg:block"><UsedBar progress={row.progress} /></span>
                    <span className={cn("w-12 text-right tabular-nums", row.progress > 100 && "text-destructive")}>
                      {Math.round(row.progress)}%
                    </span>
                  </span>}
                </TableCell>
              ) : null}
              {show("status") ? (
                <TableCell className={cn("hidden pl-8 text-sm font-normal lg:table-cell", note?.warning ? "text-warning" : "text-muted-foreground")}>
                  {note?.text}
                </TableCell>
              ) : null}
              {show("actions") ? (
                <TableCell className="py-0">
                  {budgetId ? (
                    <div className="flex justify-end">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="hidden h-8 w-8 lg:inline-flex"
                        disabled={props.isReadOnly}
                        onClick={() => props.onFavorite(row)}
                        aria-label={row.isFavorite ? `Remove ${row.leafName} from favorites` : `Add ${row.leafName} to favorites`}
                      >
                        <Star className={cn("h-4 w-4", row.isFavorite ? "fill-current text-primary" : "text-muted-foreground")} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        disabled={props.isReadOnly}
                        onClick={() => props.onEdit(row)}
                        aria-label={`Edit ${row.leafName} budget`}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    </div>
                  ) : null}
                </TableCell>
              ) : null}
            </TableRow>
          );
        })}
      </TableBody>
      {totals ? (
        <TableFooter>
          <TableRow className="hover:bg-transparent">
            <TableCell />
            <TableCell className="pl-[2.375rem]">Total</TableCell>
            {show("budgeted") ? <TableCell className="text-right tabular-nums">{formatMoney(totals.allocationMinor / 100)}</TableCell> : null}
            {show("actual") ? <TableCell className="text-right tabular-nums">{formatMoney(totals.spendingMinor / 100)}</TableCell> : null}
            {show("remaining") ? (
              <TableCell className={cn("text-right tabular-nums", totals.remainingMinor < 0 && "text-destructive")}>
                {formatMoney(totals.remainingMinor / 100)}
              </TableCell>
            ) : null}
            {show("utilized") ? <TableCell className="text-right tabular-nums">{Math.round(totals.progress)}%</TableCell> : null}
            {show("status") ? <TableCell className="hidden lg:table-cell" /> : null}
            {show("actions") ? <TableCell /> : null}
          </TableRow>
        </TableFooter>
      ) : null}
    </Table>
  );
}
