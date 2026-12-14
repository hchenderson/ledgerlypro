export type BudgetPortalFreshness = {
  summaryUpdatedAt: string;
  latestTransactionDate: string | null;
  bankActivitySyncedAt: string | null;
  bankCoverage: "current" | "stale" | "partial" | "failed" | "unknown";
  reviewedThrough: string | null;
  reviewedThroughScope: "ledger";
};

export type BudgetPortalCategoryLine = {
  categoryId: string | null;
  name: string;
  spendingMinor: number;
};

export type BudgetPortalBudgetSummary = {
  id: string;
  name: string;
  period: "monthly" | "yearly";
  month?: number;
  periodLabel: string;
  budgetedMinor: number;
  spendingMinor: number;
  remainingMinor: number;
  percentageUsed: number | null;
  overBudget: boolean;
  categoryBreakdown: BudgetPortalCategoryLine[];
  overlapsOtherAssignedBudget: boolean;
  rollupKind?: "calculated" | "parent-limit" | "additive" | "explicit";
  unallocatedMinor?: number;
  overallocatedMinor?: number;
  monthBreakdown?: Array<{
    month: string;
    budgetedMinor: number;
    spendingMinor: number;
    remainingMinor: number;
  }>;
};

export type BudgetPortalSummaryResponse = {
  viewer: { displayName: string | null };
  viewBasis?: "monthly" | "yearly";
  period?: {
    preset: string;
    startMonth: string;
    endMonth: string;
    label: string;
    months: Array<{ key: string; year: number; month: number }>;
  };
  budgets: BudgetPortalBudgetSummary[];
  unavailableAssignments: number;
  freshness: BudgetPortalFreshness;
  notice: string | null;
};

export type BudgetPortalGrant = {
  id: string;
  email: string;
  displayName: string | null;
  budgetIds: string[];
  status: "pending" | "active" | "revoked";
  createdAt: string | null;
  updatedAt: string | null;
  lastSuccessfulPortalSignIn: string | null;
};
