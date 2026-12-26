"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatDistanceToNow } from "date-fns";

import { AssignedBudgetList } from "@/components/budget-portal/assigned-budget-list";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { useBudgets } from "@/hooks/use-budgets";
import { useCategories } from "@/hooks/use-categories";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { findCategoryWithPathById } from "@/lib/category-tree";
import type { BudgetPortalGrant, BudgetPortalSummaryResponse } from "@/lib/budget-portal-types";

/** A leader being invited (no `id`) or an existing one being changed. */
type AccessDraft = { id: string | null; email: string; displayName: string; budgetIds: string[] };
type AccessResponse = { grants: BudgetPortalGrant[]; reviewedThrough: string | null; error?: string };

export default function BudgetAccessPage() {
  const { user } = useAuth();
  const { budgets } = useBudgets();
  const { categories } = useCategories();
  const [grants, setGrants] = useState<BudgetPortalGrant[]>([]);
  const [loaded, setLoaded] = useState(false);
  const reviewDateLoaded = useRef(false);
  const [draft, setDraft] = useState<AccessDraft | null>(null);
  const [revoking, setRevoking] = useState<BudgetPortalGrant | null>(null);
  const [reviewedThrough, setReviewedThrough] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<BudgetPortalSummaryResponse | null>(null);

  const budgetOptions = useMemo(() => budgets
    .map((budget) => {
      const category = findCategoryWithPathById(budget.categoryId, categories);
      return { budget, label: category?.path.map((item) => item.name).join(" > ") ?? "Unknown category" };
    })
    .sort((a, b) => b.budget.year - a.budget.year || a.label.localeCompare(b.label)), [budgets, categories]);

  const load = useCallback(async () => {
    if (!user) return;
    const response = await authenticatedFetch(user, "/api/budget-portal/access", { cache: "no-store" });
    const data = await response.json() as AccessResponse;
    if (!response.ok) throw new Error(data.error || "Budget access could not be loaded.");
    setGrants(data.grants);
    // Later reloads must not replace a date that is being typed.
    if (!reviewDateLoaded.current) setReviewedThrough(data.reviewedThrough ?? "");
    reviewDateLoaded.current = true;
    setLoaded(true);
  }, [user]);

  useEffect(() => { void load().catch((loadError) => setError(loadError instanceof Error ? loadError.message : "Budget access could not be loaded.")); }, [load]);

  const call = async (method: "POST" | "PATCH", body: unknown) => {
    if (!user) throw new Error("Sign in again.");
    const response = await authenticatedFetch(user, "/api/budget-portal/access", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Budget access could not be updated.");
    return data;
  };

  /** Runs one change and reports a failure where the person is looking. */
  const run = async (failure: string, action: () => Promise<void>) => {
    setBusy(true); setError(null); setNotice(null);
    try { await action(); }
    catch (runError) { setError(runError instanceof Error ? runError.message : failure); }
    finally { setBusy(false); }
  };

  const saveDraft = () => run("Access could not be saved.", async () => {
    if (!draft) return;
    const displayName = draft.displayName.trim() || null;
    if (draft.id) {
      await call("PATCH", { action: "update", grantId: draft.id, displayName, budgetIds: draft.budgetIds });
      setNotice("Access updated.");
    } else {
      const data = await call("POST", { email: draft.email, displayName, budgetIds: draft.budgetIds });
      setNotice(data.invitationDelivery === "sent"
        ? "Access saved and the invitation was emailed."
        : "Access saved, but the invitation email was not delivered. They can still get a code from the sign-in page once email is working.");
    }
    setDraft(null);
    await load();
  });

  const revoke = (grant: BudgetPortalGrant) => run("Access could not be revoked.", async () => {
    await call("PATCH", { action: "revoke", grantId: grant.id });
    setNotice(`Access revoked for ${grant.displayName || grant.email}.`);
    await load();
  });

  const saveReviewedThrough = () => run("The review date could not be saved.", async () => {
    await call("PATCH", { action: "reviewed-through", reviewedThrough: reviewedThrough || null });
    setNotice(reviewedThrough ? "Review date saved." : "Review date cleared.");
  });

  const openPreview = (budgetIds: string[]) => run("The preview could not be loaded.", async () => {
    setPreview(await call("PATCH", { action: "preview", budgetIds }) as BudgetPortalSummaryResponse);
  });

  const status = (grant: BudgetPortalGrant) => {
    if (grant.status === "revoked") return "Revoked";
    if (!grant.lastSuccessfulPortalSignIn) return "Has not signed in yet";
    return `Signed in ${formatDistanceToNow(new Date(grant.lastSuccessfulPortalSignIn), { addSuffix: true })}`;
  };
  const newDraft = (): AccessDraft => ({ id: null, email: "", displayName: "", budgetIds: [] });
  const errorLine = error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-destructive">{error}</p> : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Budget access"
        meta={<span>Leaders see the budgets you choose, and nothing else in your books.</span>}
        actions={<Button size="sm" onClick={() => { setError(null); setDraft(newDraft()); }}>Invite a leader</Button>}
      />
      {draft ? null : errorLine}
      {notice ? <p role="status" className="border-l-2 border-primary pl-3">{notice}</p> : null}

      {!loaded ? (
        error ? null : <p role="status" className="text-muted-foreground">Loading…</p>
      ) : grants.length === 0 ? (
        <p className="border-y border-rule py-8 text-muted-foreground">No one has been invited yet. A leader signs in with a one-time code sent to their email, so they never need a password.</p>
      ) : (
        <ul className="border-t border-rule">
          {grants.map((grant) => (
            <li key={grant.id} className="flex flex-col gap-2 border-b py-3 md:flex-row md:items-center md:justify-between md:gap-6">
              <div className="min-w-0 md:flex md:flex-1 md:items-baseline md:gap-6">
                <p className="truncate font-semibold md:w-56 md:shrink-0">{grant.displayName || "No name given"}</p>
                <p className="min-w-0 flex-1 truncate text-sm">{grant.email} · {grant.budgetIds.length} budget{grant.budgetIds.length === 1 ? "" : "s"}</p>
                <p className="shrink-0 text-sm text-muted-foreground md:w-52">{status(grant)}</p>
              </div>
              <div className="flex gap-2 md:w-64 md:justify-end">
                {grant.status === "revoked" ? (
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => { setError(null); setDraft({ id: null, email: grant.email, displayName: grant.displayName ?? "", budgetIds: grant.budgetIds.filter((id) => budgets.some((budget) => budget.id === id)) }); }}>Invite again</Button>
                ) : (
                  <>
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => void openPreview(grant.budgetIds)}>Preview</Button>
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => { setError(null); setDraft({ id: grant.id, email: grant.email, displayName: grant.displayName ?? "", budgetIds: [...grant.budgetIds] }); }}>Edit</Button>
                    <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => setRevoking(grant)}>Revoke…</Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <section aria-labelledby="review-heading" className="max-w-xl pt-4">
        <h2 id="review-heading" className="font-semibold">Reviewed through</h2>
        <p className="mb-3 mt-1 text-sm text-muted-foreground">Tells leaders how far you have checked the whole ledger. It is separate from the last bank update.</p>
        <div className="flex gap-2">
          <Input type="date" aria-label="Reviewed through" className="max-w-48" value={reviewedThrough} onChange={(event) => setReviewedThrough(event.target.value)} />
          <Button variant="outline" disabled={busy || !loaded} onClick={() => void saveReviewedThrough()}>Save date</Button>
        </div>
      </section>

      <Dialog open={Boolean(draft)} onOpenChange={(open) => { if (!open) { setDraft(null); setError(null); } }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Edit budget assignment" : "Invite a leader"}</DialogTitle>
            <DialogDescription>{draft?.id ? "Changes apply the next time their page refreshes." : "They sign in with a one-time code sent to this email."}</DialogDescription>
          </DialogHeader>
          {draft ? (
            <form id="budget-access-form" className="space-y-4" onSubmit={(event) => { event.preventDefault(); void saveDraft(); }}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="leader-email">Email</Label>
                  <Input id="leader-email" type="email" autoComplete="off" required disabled={Boolean(draft.id)} value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="leader-name">Name (optional)</Label>
                  <Input id="leader-name" autoComplete="off" value={draft.displayName} onChange={(event) => setDraft({ ...draft, displayName: event.target.value })} />
                </div>
              </div>
              <BudgetChoices options={budgetOptions} value={draft.budgetIds} onChange={(budgetIds) => setDraft({ ...draft, budgetIds })} />
              {errorLine}
            </form>
          ) : null}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" disabled={busy || !draft?.budgetIds.length} onClick={() => { if (draft) void openPreview(draft.budgetIds); }}>Preview what they see</Button>
            <Button type="submit" form="budget-access-form" disabled={busy || !draft?.email || !draft.budgetIds.length}>{busy ? "Working…" : draft?.id ? "Save assignment" : "Grant access"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(preview)} onOpenChange={(open) => { if (!open) setPreview(null); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Leader preview</DialogTitle>
            <DialogDescription>{preview?.period?.label ? `What they see for ${preview.period.label}.` : "What they see."} {preview?.notice}</DialogDescription>
          </DialogHeader>
          {preview ? <AssignedBudgetList budgets={preview.budgets} periodLabel={preview.period?.label} /> : null}
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(revoking)} onOpenChange={(open) => { if (!open) setRevoking(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke budget access?</AlertDialogTitle>
            <AlertDialogDescription>{revoking?.displayName || revoking?.email} will stop seeing these budgets the next time their page refreshes. You can invite them again later.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep access</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => { if (revoking) void revoke(revoking); }}>Revoke access</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function BudgetChoices({ options, value, onChange }: {
  options: Array<{ budget: { id: string; year: number; period: string }; label: string }>;
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  // Chosen budgets stay listed while searching, so nothing is shared out of sight.
  const shown = options.filter(({ budget, label }) => !words || value.includes(budget.id) || `${label} ${budget.year}`.toLowerCase().includes(words));

  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">Budgets they can see{value.length ? ` (${value.length})` : ""}</legend>
      {options.length > 8 ? <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search budgets" aria-label="Search budgets" className="mb-2" /> : null}
      {options.length === 0 ? <p className="text-sm text-muted-foreground">Add a budget before inviting anyone.</p> : (
        <div className="relative max-h-64 overflow-y-auto border-y border-rule">
          {shown.length === 0 ? <p className="py-3 text-sm text-muted-foreground">No budgets match.</p> : shown.map(({ budget, label }) => (
            <label key={budget.id} className="flex min-h-11 cursor-pointer items-center gap-3 border-b px-1 last:border-b-0 hover:bg-muted md:min-h-9">
              <Checkbox checked={value.includes(budget.id)} onCheckedChange={() => onChange(value.includes(budget.id) ? value.filter((id) => id !== budget.id) : [...value, budget.id])} />
              <span className="min-w-0 flex-1 text-sm">{label}</span>
              <span className="shrink-0 text-sm text-muted-foreground">{budget.year}, {budget.period}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
