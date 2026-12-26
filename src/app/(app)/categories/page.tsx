"use client";

import { useMemo, useState, type FormEvent } from "react";
import { format } from "date-fns";

import { ImportCategoriesDialog } from "@/components/categories/import-categories-dialog";
import { PageHeader } from "@/components/page-header";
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { useBudgets } from "@/hooks/use-budgets";
import { useCategories } from "@/hooks/use-categories";
import { useToast } from "@/hooks/use-toast";
import { useAllTransactions } from "@/hooks/use-transactions";
import { expandTransactionsForReporting } from "@/lib/transaction-allocations";
import type { Category, SubCategory } from "@/types";

const MAX_LEVELS = 3;

/** A category with its place in the tree. `parentPath` holds subcategory ids between the main category and this one. */
type Row = { node: Category | SubCategory; root: Category; level: number; parentPath: string[]; ids: string[] };
type Draft =
  | { kind: "main"; name: string; type: Category["type"] }
  | { kind: "sub"; name: string; parent: Row }
  | { kind: "rename"; name: string; row: Row };

function flatten(root: Category): Row[] {
  const visit = (node: Category | SubCategory, level: number, parentPath: string[]): Row[] => {
    const childPath = level === 0 ? [] : [...parentPath, node.id];
    const children = (node.subCategories ?? []).flatMap((child) => visit(child, level + 1, childPath));
    return [{ node, root, level, parentPath, ids: [node.id, ...children.map((child) => child.node.id)] }, ...children];
  };
  return visit(root, 0, []);
}

const plural = (value: number, word: string) => `${value.toLocaleString("en-US")} ${word}${value === 1 ? "" : "s"}`;

export default function CategoriesPage() {
  const { categories, addCategory, addSubCategory, updateCategory, updateSubCategory, deleteCategory, deleteSubCategory, loading } = useCategories();
  const { transactions } = useAllTransactions({ respectAccountFilter: false });
  const { budgets } = useBudgets();
  const { activeYear } = useAuth();
  const { toast } = useToast();
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [importing, setImporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pastYear = activeYear < new Date().getFullYear();

  const usage = useMemo(() => {
    const counts = new Map<string, number>();
    for (const transaction of expandTransactionsForReporting(transactions)) {
      if (transaction.categoryId) counts.set(transaction.categoryId, (counts.get(transaction.categoryId) ?? 0) + 1);
    }
    return counts;
  }, [transactions]);
  const used = (row: Row) => row.ids.reduce((sum, id) => sum + (usage.get(id) ?? 0), 0);
  const budgeted = (row: Row) => budgets.filter((budget) => row.ids.includes(budget.categoryId)).length;

  const words = query.trim().toLowerCase();
  const sections = (["income", "expense"] as const).map((type) => ({
    type,
    label: type === "income" ? "Income" : "Expenses",
    rows: categories.filter((category) => category.type === type).flatMap((category) => {
      const rows = flatten(category);
      // A match keeps the categories above it, so its place stays clear.
      const kept = new Set(rows.filter((row) => row.node.name.toLowerCase().includes(words)).flatMap((row) => [row.root.id, ...row.parentPath, row.node.id]));
      return rows.filter((row) => kept.has(row.node.id));
    }),
  }));
  const found = sections.some((section) => section.rows.length > 0);

  const open = (next: Draft) => { setError(null); setDraft(next); };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const name = draft.name.trim();
    if (name.length < 2) return setError("Enter a name with at least two letters.");
    const siblings = draft.kind === "main"
      ? categories.filter((category) => category.type === draft.type)
      : draft.kind === "sub" ? draft.parent.node.subCategories ?? [] : [];
    if (siblings.some((item) => item.name.trim().toLowerCase() === name.toLowerCase())) return setError("That name is already used here.");

    setSaving(true);
    setError(null);
    try {
      if (draft.kind === "main") await addCategory({ name, type: draft.type, icon: "Sparkles" });
      else if (draft.kind === "sub") {
        const { root, level, node, parentPath } = draft.parent;
        await addSubCategory(root.id, { name, icon: "Sparkles" }, level === 0 ? [] : [...parentPath, node.id]);
      } else if (name !== draft.row.node.name) {
        const { root, level, node, parentPath } = draft.row;
        if (level === 0) await updateCategory(node.id, node.name, name);
        else await updateSubCategory(root.id, node.id, node.name, name, parentPath);
      }
      toast({ title: draft.kind === "rename" ? "Category renamed" : "Category added", description: name });
      setDraft(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "It could not be saved. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (row: Row) => {
    try {
      if (row.level === 0) await deleteCategory(row.node.id);
      else await deleteSubCategory(row.root.id, row.node.id, row.parentPath);
      toast({ title: "Category deleted", description: row.node.name });
    } catch (removeError) {
      toast({ variant: "destructive", title: "The category was not deleted", description: removeError instanceof Error ? removeError.message : "Try again." });
    }
  };

  const exportCsv = async () => {
    const { default: Papa } = await import("papaparse");
    const rows = categories.flatMap(flatten).map((row) => ({
      name: row.node.name,
      type: row.root.type,
      parent_name: row.level === 0 ? "" : row.level === 1 ? row.root.name : flatten(row.root).find((item) => item.node.id === row.parentPath.at(-1))?.node.name ?? "",
    }));
    const url = URL.createObjectURL(new Blob([Papa.unparse(rows)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `ledgerly-categories-${format(new Date(), "yyyy-MM-dd")}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const deleteNote = (row: Row) => {
    const inside = row.ids.length - 1;
    const transactionCount = used(row);
    const budgetCount = budgeted(row);
    return [
      inside ? `The ${plural(inside, "category").replace(/ys$/, "ies")} inside it will be deleted too.` : "",
      transactionCount ? `${plural(transactionCount, "transaction")} will stay in your books under the old name, but will no longer belong to a category. Move them first if you want them in reports under another one.` : "No transactions use it.",
      budgetCount ? `${plural(budgetCount, "budget")} will be left without a category.` : "",
      "This cannot be undone.",
    ].filter(Boolean).join(" ");
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Categories"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={pastYear} onClick={() => setImporting(true)}>Import</Button>
            <Button variant="outline" size="sm" disabled={categories.length === 0} onClick={() => void exportCsv()}>Export</Button>
            <Button size="sm" disabled={pastYear} onClick={() => open({ kind: "main", name: "", type: "expense" })}>Add category</Button>
          </div>
        }
      />
      {pastYear ? <p className="border-l-2 border-warning pl-3">You are viewing {activeYear}. Switch to the current year to change categories.</p> : null}

      {loading ? <Skeleton className="h-96" /> : categories.length === 0 ? (
        <p className="border-y border-rule py-8 text-muted-foreground">No categories yet. Add one, or import a list.</p>
      ) : (
        <>
          <Input type="search" aria-label="Search categories" placeholder="Search categories" className="max-w-sm" value={query} onChange={(event) => setQuery(event.target.value)} />
          {!found ? <p className="border-y border-rule py-8 text-muted-foreground">No categories match “{query.trim()}”.</p> : null}
          {sections.filter((section) => section.rows.length > 0).map((section) => (
            <section key={section.type} aria-labelledby={`${section.type}-categories`}>
              <h2 id={`${section.type}-categories`} className="mb-2 font-semibold">{section.label}</h2>
              <ul className="border-t border-rule">
                {section.rows.map((row) => {
                  const transactionCount = usage.get(row.node.id) ?? 0;
                  const linkClass = "text-link min-h-11 disabled:opacity-60 md:min-h-8";
                  return (
                    <li key={row.node.id} className="flex flex-col border-b py-1.5 text-[length:var(--table-text)] md:flex-row md:items-center md:gap-6 md:py-0.5" style={{ paddingLeft: `${row.level * 1.5}rem` }}>
                      <span className="flex min-w-0 flex-1 items-baseline justify-between gap-4 md:justify-start">
                        <span className={row.level === 0 ? "truncate font-semibold" : "truncate"}>{row.node.name}</span>
                        <span className="shrink-0 text-sm text-muted-foreground">{transactionCount ? plural(transactionCount, "transaction") : ""}</span>
                      </span>
                      <span className="flex shrink-0 gap-5 text-sm">
                        {row.level < MAX_LEVELS - 1 ? <button type="button" className={linkClass} disabled={pastYear} aria-label={`Add a category inside ${row.node.name}`} onClick={() => open({ kind: "sub", name: "", parent: row })}>Add inside</button> : null}
                        <button type="button" className={linkClass} disabled={pastYear} aria-label={`Rename ${row.node.name}`} onClick={() => open({ kind: "rename", name: row.node.name, row })}>Rename</button>
                        <button type="button" className="min-h-11 text-destructive underline-offset-4 hover:underline disabled:opacity-60 md:min-h-8" disabled={pastYear} aria-label={`Delete ${row.node.name}`} onClick={() => setDeleting(row)}>Delete…</button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </>
      )}

      <Dialog open={Boolean(draft)} onOpenChange={(next) => { if (!next) setDraft(null); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{draft?.kind === "rename" ? `Rename ${draft.row.node.name}` : draft?.kind === "sub" ? `Add inside ${draft.parent.node.name}` : "Add category"}</DialogTitle>
            <DialogDescription>{draft?.kind === "rename" ? "Transactions in this category take the new name." : draft?.kind === "sub" ? "Its spending counts toward the category above it." : "A main category can hold others inside it."}</DialogDescription>
          </DialogHeader>
          {draft ? (
            <form onSubmit={save} className="space-y-4">
              {draft.kind === "main" ? <Segmented label="Type" value={draft.type} options={[["expense", "Expense"], ["income", "Income"]] as const} onChange={(type) => setDraft({ ...draft, type })} /> : null}
              <div className="space-y-1.5">
                <Label htmlFor="category-name">Name</Label>
                <Input id="category-name" autoComplete="off" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
              </div>
              {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">{error}</p> : null}
              <DialogFooter className="gap-2 sm:gap-0">
                <Button type="button" variant="outline" onClick={() => setDraft(null)}>Cancel</Button>
                <Button type="submit" disabled={saving}>{saving ? "Saving…" : draft.kind === "rename" ? "Rename" : "Add"}</Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(deleting)} onOpenChange={(next) => { if (!next) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.node.name}?</AlertDialogTitle>
            <AlertDialogDescription>{deleting ? deleteNote(deleting) : ""}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => { if (deleting) void remove(deleting); }}>Delete category</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <ImportCategoriesDialog open={importing} onOpenChange={setImporting} />
    </div>
  );
}
