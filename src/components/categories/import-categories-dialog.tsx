"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCategories } from "@/hooks/use-categories";
import { useToast } from "@/hooks/use-toast";
import type { CategoryImportPlan } from "@/lib/category-import";

const count = (value: number) => `${value} categor${value === 1 ? "y" : "ies"}`;

export function ImportCategoriesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { planImport, importCategories } = useCategories();
  const { toast } = useToast();
  const [plan, setPlan] = useState<CategoryImportPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const close = () => { setPlan(null); setError(null); onOpenChange(false); };

  const read = async (file: File | undefined) => {
    setPlan(null);
    setError(null);
    if (!file) return;
    try {
      const { default: Papa } = await import("papaparse");
      const result = Papa.parse<Record<string, string>>(await file.text(), {
        header: true,
        skipEmptyLines: true,
        transformHeader: (header) => header.trim().toLowerCase(),
      });
      if (!["name", "type"].every((column) => result.meta.fields?.includes(column))) {
        return setError("The file needs a “name” column and a “type” column.");
      }
      const broken = result.errors.find((item) => item.type === "Quotes" || item.type === "FieldMismatch");
      if (broken) return setError(`Line ${(broken.row ?? 0) + 2} could not be read: ${broken.message}`);
      setPlan(planImport(result.data.map((row) => ({ name: row.name ?? "", type: row.type ?? "", parent_name: row.parent_name ?? "" }))));
    } catch (readError) {
      console.error(readError);
      setError("The file could not be read. Check that it is a CSV and try again.");
    }
  };

  const save = async () => {
    if (!plan) return;
    setSaving(true);
    setError(null);
    try {
      await importCategories(plan);
      toast({ title: `${count(plan.added.length)} added`, description: plan.skipped.length ? `${plan.skipped.length} row${plan.skipped.length === 1 ? " was" : "s were"} skipped.` : undefined });
      close();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The categories could not be saved. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import categories</DialogTitle>
          <DialogDescription>Use a CSV with the columns name, type (income or expense) and, for subcategories, parent_name.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="category-file">CSV file</Label>
          <Input id="category-file" type="file" accept=".csv,text/csv" className="h-auto py-2" onChange={(event) => void read(event.target.files?.[0])} />
        </div>
        {plan ? (
          <div className="space-y-4">
            <section aria-label="Categories to add">
              <h3 className="font-semibold">{plan.added.length ? `${count(plan.added.length)} to add` : "Nothing new to add"}</h3>
              {plan.added.length ? <ul className="mt-1 max-h-48 overflow-y-auto border-y border-rule text-sm">{plan.added.map((path, index) => <li key={`${path}-${index}`} className="border-b py-1.5 last:border-b-0">{path}</li>)}</ul> : null}
            </section>
            {plan.skipped.length ? (
              <section aria-label="Rows that will be skipped">
                <h3 className="font-semibold">{plan.skipped.length} row{plan.skipped.length === 1 ? "" : "s"} skipped</h3>
                <ul className="mt-1 max-h-40 overflow-y-auto border-y border-rule text-sm">
                  {plan.skipped.map((item) => <li key={item.row} className="border-b py-1.5 last:border-b-0">Line {item.row}, {item.name}. <span className="text-muted-foreground">{item.reason}</span></li>)}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}
        {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">{error}</p> : null}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={close}>Cancel</Button>
          <Button disabled={!plan?.added.length || saving} onClick={() => void save()}>{saving ? "Adding…" : plan?.added.length ? `Add ${count(plan.added.length)}` : "Add categories"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
