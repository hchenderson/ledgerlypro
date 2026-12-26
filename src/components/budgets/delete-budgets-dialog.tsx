"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { useCategories } from "@/hooks/use-categories";
import {
  deletionConfirmationPhrase,
  deletionTargetBudgets,
  type BudgetDeletionScope,
} from "@/lib/budget-deletion";
import { formatMoney } from "@/lib/format-money";
import { calculateHierarchicalBudgetRollup } from "@/lib/hierarchical-budget";
import type { Budget } from "@/types";

export interface BudgetDeletionRequest {
  scope: BudgetDeletionScope;
  ids: string[];
  year?: number;
}

interface DeletionPreview {
  count: number;
  years: number[];
  allocationMinor: number;
  portalAssignmentCount: number;
  ids: string[];
}

export function DeleteBudgetsDialog({
  request,
  budgets,
  onClose,
  onDeleted,
  onDownloadBackup,
}: {
  request: BudgetDeletionRequest | null;
  budgets: Budget[];
  onClose: () => void;
  onDeleted: (result: { deletedCount: number; updatedGrantCount?: number }) => void;
  onDownloadBackup: (budgets: Budget[]) => void;
}) {
  const { user } = useAuth();
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [backupDownloaded, setBackupDownloaded] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const { categories } = useCategories();
  // A parent already includes its lines, so adding up the deleted records would overstate the change.
  const totalFor = (items: Budget[]) => (preview?.years ?? []).reduce(
    (sum, year) => sum + calculateHierarchicalBudgetRollup({ budgets: items, categories, year }).consolidatedAllocationMinor,
    0,
  );
  const phrase = request ? deletionConfirmationPhrase(request.scope, request.year) : "";

  useEffect(() => {
    setPreview(null);
    setError(null);
    setBackupDownloaded(false);
    setConfirmation("");
    if (!request || !user) return;
    let current = true;
    void (async () => {
      const params = new URLSearchParams({ scope: request.scope });
      if (request.ids.length) params.set("selectedIds", request.ids.join(","));
      if (request.year !== undefined) params.set("year", String(request.year));
      const response = await fetch(`/api/budgets/bulk-delete?${params}`, {
        headers: { Authorization: `Bearer ${await user.getIdToken()}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (current) setPreview(data);
    })().catch((reason) => {
      if (current) setError((reason instanceof Error && reason.message) || "The budgets could not be checked. Close this and try again.");
    });
    return () => {
      current = false;
    };
  }, [request, user]);

  const confirm = async () => {
    if (!request || !user || !preview || !backupDownloaded || confirmation !== phrase) return;
    setDeleting(true);
    setError(null);
    try {
      const response = await fetch("/api/budgets/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
        body: JSON.stringify({
          scope: request.scope,
          selectedIds: request.ids,
          year: request.year,
          expectedIds: preview.ids,
          confirmation,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      onDeleted(data);
      onClose();
    } catch (reason) {
      setError((reason instanceof Error && reason.message) || "Some budgets may not have been deleted. Check the list and try again.");
    } finally {
      setDeleting(false);
    }
  };

  const title = request?.scope === "all"
    ? "Delete every budget?"
    : request?.scope === "year"
      ? `Delete all ${request.year} budgets?`
      : request?.ids.length === 1 ? "Delete this budget?" : `Delete ${request?.ids.length ?? 0} budgets?`;

  return (
    <Dialog open={request !== null} onOpenChange={(open) => { if (!open && !deleting) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            This cannot be undone. Your transactions, categories, accounts and history are not touched.
          </DialogDescription>
        </DialogHeader>
        {preview && request ? (
          <div className="space-y-5 text-[0.9375rem]">
            <dl className="border-t border-rule">
              {[
                ["Budgets", preview.count.toLocaleString()],
                ["Years", preview.years.join(", ") || "None"],
                ["Total budgeted now", formatMoney(totalFor(budgets) / 100)],
                ["After deletion", formatMoney(totalFor(budgets.filter((budget) => !preview.ids.includes(budget.id))) / 100)],
                ["Budget Portal viewers affected", preview.portalAssignmentCount.toLocaleString()],
              ].map(([term, detail]) => (
                <div key={term} className="flex justify-between gap-4 border-b py-1.5">
                  <dt className="text-muted-foreground">{term}</dt>
                  <dd className="text-right tabular-nums">{detail}</dd>
                </div>
              ))}
            </dl>
            {preview.portalAssignmentCount > 0 ? (
              <p>Viewers lose these budgets, and anyone left with none loses access. A backup does not restore that access.</p>
            ) : null}
            <div className="space-y-2">
              <p className="font-medium">1. Download a backup</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  onDownloadBackup(deletionTargetBudgets(budgets, request.scope, request.ids, request.year));
                  setBackupDownloaded(true);
                }}
              >
                {backupDownloaded ? "Download again" : "Download backup CSV"}
              </Button>
            </div>
            <div className="space-y-2">
              <Label htmlFor="delete-budgets-phrase" className="text-[0.9375rem]">2. Type {phrase}</Label>
              <Input
                id="delete-budgets-phrase"
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
              />
            </div>
          </div>
        ) : error ? null : (
          <p className="text-sm text-muted-foreground">Checking what will be deleted…</p>
        )}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={deleting} onClick={onClose}>Cancel</Button>
          <Button
            variant="destructive"
            disabled={!preview || !backupDownloaded || confirmation !== phrase || deleting}
            onClick={() => void confirm()}
          >
            {deleting ? "Deleting…" : "Delete budgets"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
