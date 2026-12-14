"use client";

import { ChevronDown, ChevronRight, Star, Trash2 } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { BudgetTableRow } from "@/lib/budget-table";
import type { BudgetViewBasis } from "@/lib/budget-calculations";
import { cn } from "@/lib/utils";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

type BudgetTableProps = {
  rows: BudgetTableRow[];
  expandedCategoryIds: ReadonlySet<string>;
  selectedBudgetIds: ReadonlySet<string>;
  visibleColumns: ReadonlySet<string>;
  density: "compact" | "comfortable";
  viewBasis: BudgetViewBasis;
  isReadOnly: boolean;
  onToggleExpanded: (categoryId: string) => void;
  onToggleSelected: (budgetId: string) => void;
  renderEdit: (row: BudgetTableRow) => ReactNode;
  onDelete: (row: BudgetTableRow) => void;
  onFavorite: (row: BudgetTableRow) => void;
};

function statusLabel(row: BudgetTableRow): string {
  if (row.isCalculated) return "Calculated total";
  if ((row.overallocatedMinor ?? 0) > 0) return "Overallocated";
  if (row.rollupKind === "parent-limit") return "Parent limit";
  if (row.rollupKind === "additive") return "Additional allocation";
  return "Explicit allocation";
}

export function BudgetTable({
  rows,
  expandedCategoryIds,
  selectedBudgetIds,
  visibleColumns,
  density,
  viewBasis,
  isReadOnly,
  onToggleExpanded,
  onToggleSelected,
  renderEdit,
  onDelete,
  onFavorite,
}: BudgetTableProps) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <Table className="min-w-[980px]">
        <TableHeader className="sticky top-0 z-10 bg-background">
          <TableRow>
            <TableHead className="w-12" aria-label="Select" />
            <TableHead>Category</TableHead>
            {visibleColumns.has("budgeted") && <TableHead className="text-right">Budgeted</TableHead>}
            {visibleColumns.has("actual") && <TableHead className="text-right">Actual</TableHead>}
            {visibleColumns.has("remaining") && <TableHead className="text-right">Remaining</TableHead>}
            {visibleColumns.has("utilized") && <TableHead className="w-40 text-right">Utilized</TableHead>}
            {visibleColumns.has("status") && <TableHead>Allocation status</TableHead>}
            {visibleColumns.has("actions") && <TableHead className="w-28 text-right">Actions</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const budgetId = row.sourceBudgetIds?.length === 1 ? row.sourceBudgetIds[0] : null;
            const selected = budgetId ? selectedBudgetIds.has(budgetId) : false;
            return (
              <TableRow key={row.categoryId} className={cn(row.isCalculated && "bg-muted/20", density === "compact" ? "h-11" : "h-16")}>
                <TableCell>
                  {budgetId ? <Checkbox checked={selected} onCheckedChange={() => onToggleSelected(budgetId)} aria-label={`Select ${row.pathLabel} budget`} disabled={isReadOnly} /> : <span className="block w-4" />}
                </TableCell>
                <TableCell>
                  <div className="flex min-w-0 items-start gap-1" style={{ paddingInlineStart: `${Math.min((row.depth ?? 0) * 1.25, 8)}rem` }}>
                    {row.hasChildren ? <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={() => onToggleExpanded(row.categoryId)} aria-label={`${expandedCategoryIds.has(row.categoryId) ? "Collapse" : "Expand"} ${row.leafName}`} aria-expanded={expandedCategoryIds.has(row.categoryId)}>{expandedCategoryIds.has(row.categoryId) ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</Button> : <span className="w-7 shrink-0" />}
                    <div className="min-w-0">
                      <div className="break-words font-medium">{row.leafName}</div>
                      <div className="break-words text-xs text-muted-foreground">{row.contextLabel} · {viewBasis === "yearly" ? "Year" : "Month"}</div>
                    </div>
                  </div>
                </TableCell>
                {visibleColumns.has("budgeted") && <TableCell className="whitespace-nowrap text-right font-medium">{money.format(row.effectiveAllocationMinor / 100)}</TableCell>}
                {visibleColumns.has("actual") && <TableCell className="whitespace-nowrap text-right">{money.format((row.totalSpendingMinor ?? 0) / 100)}</TableCell>}
                {visibleColumns.has("remaining") && <TableCell className={cn("whitespace-nowrap text-right", row.remaining < 0 && "font-medium text-destructive")}>{money.format(row.remaining)}</TableCell>}
                {visibleColumns.has("utilized") && <TableCell><div className="flex items-center justify-end gap-2"><span className="w-14 text-right text-xs tabular-nums">{row.progress.toFixed(1)}%</span><Progress value={Math.min(row.progress, 100)} className={cn("w-20", row.progress > 100 && "[&>div]:bg-destructive")} aria-label={`${row.progress.toFixed(1)} percent utilized`} /></div></TableCell>}
                {visibleColumns.has("status") && <TableCell><div className="flex flex-wrap items-center gap-1"><Badge variant={row.remaining < 0 || (row.overallocatedMinor ?? 0) > 0 ? "destructive" : "secondary"}>{statusLabel(row)}</Badge>{(row.unallocatedMinor ?? 0) > 0 && <span className="text-xs text-muted-foreground">Unallocated {money.format((row.unallocatedMinor ?? 0) / 100)}</span>}</div></TableCell>}
                {visibleColumns.has("actions") && <TableCell><div className="flex justify-end gap-1"><Button variant="ghost" size="icon" disabled={isReadOnly || row.isCalculated} onClick={() => onFavorite(row)} aria-label={row.isFavorite ? `Remove ${row.leafName} from favorites` : `Favorite ${row.leafName}`}><Star className={cn("h-4 w-4", row.isFavorite && "fill-yellow-400 text-yellow-400")} /></Button>{renderEdit(row)}<Button variant="ghost" size="icon" disabled={isReadOnly || row.isCalculated || (row.sourceBudgetIds?.length ?? 0) !== 1} onClick={() => onDelete(row)} aria-label={`Delete ${row.leafName} budget`}><Trash2 className="h-4 w-4 text-destructive" /></Button></div></TableCell>}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
