
import type { LucideIcon } from "lucide-react";
import { Timestamp } from "firebase/firestore";

export type BudgetingMode = "tracking" | "envelope" | "hybrid";

export interface EnvelopeSettings {
  minimumOperatingBalance: number;
  fundingSuggestions: boolean;
}

export type TransferPurpose =
  | "ordinary"
  | "fund-envelope"
  | "release-to-spend"
  | "return-unused"
  | "unassign"
  | "reallocate";

export type TransactionPostingStatus = "pending" | "posted" | "removed";

export type CategorizationStatus =
  | "needs-categorization"
  | "auto-categorized"
  | "manually-categorized"
  | "needs-review";

export type CategorizationSource =
  | "manual"
  | "rule"
  | "claude"
  | "plaid"
  | "uncategorized";

export type TransactionAllocation = {
  id: string;
  amount: number;
  amountMinor?: number;
  category: string;
  categoryId?: string;
  envelopeId?: string | null;
};

export type Transaction = {
  id: string;
  date: string;
  description: string;
  amount: number;
  /** Authoritative when present. `amount` remains as a rollout compatibility field. */
  amountMinor?: number;
  currency?: "USD";
  /** Date-only ledger date. Source timestamps remain in their provider fields. */
  ledgerDate?: string;
  type: "income" | "expense" | "transfer";
  category: string;
  categoryId?: string;
  accountId?: string;
  envelopeId?: string | null;
  transferId?: string;
  transferDirection?: "in" | "out";
  transferPurpose?: TransferPurpose;
  relatedEnvelopeId?: string;
  linkedTransactionId?: string;
  source?: "actual" | "recurring" | "baseline" | "plaid";
  postingStatus?: TransactionPostingStatus;
  provider?: "plaid";
  providerItemId?: string;
  providerAccountId?: string;
  providerTransactionId?: string;
  pendingProviderTransactionId?: string;
  providerDescription?: string;
  merchantName?: string;
  merchantLogoUrl?: string;
  authorizedDate?: string;
  providerCategoryPrimary?: string;
  providerCategoryDetailed?: string;
  providerCategoryConfidence?: string;
  providerLastSyncedAt?: string;
  sourceAmountMinor?: number;
  sourceCurrency?: string;
  sourceTransactionDate?: string;
  sourcePostedAt?: string;
  sourceAuthorizedAt?: string;
  providerRemovedAt?: string;
  categorizationStatus?: CategorizationStatus;
  categorizationSource?: CategorizationSource;
  categorizationRuleId?: string;
  categorizationConflictRuleIds?: string[];
  classificationLocked?: boolean;
  categorizedAt?: string;
  reviewedAt?: string;
  possibleTransfer?: boolean;
  allocations?: TransactionAllocation[];
  allocationStatus?: "complete" | "incomplete";
  allocationParentId?: string;
  allocationId?: string;
  recurringTransactionId?: string;
  recurringOccurrenceId?: string;
  recurringExpectationOnly?: boolean;
  recurringOriginalDueDate?: string;
  recurringExpectedAmount?: number;
  recurringReconciliationStatus?: "confirmed" | "exception";
  refundOfTransactionId?: string;
  refundStatus?: "confirmed" | "exception";
};

export type SplitTemplate = {
  id: string;
  name: string;
  type: "income" | "expense";
  lines: Array<{
    category: string;
    categoryId?: string;
    envelopeId?: string | null;
    percentage: number;
  }>;
  createdAt: string;
  updatedAt: string;
};

export type DesignatedFund = {
  id: string;
  name: string;
  incomeCategoryIds: string[];
  expenseCategoryIds: string[];
  openingBalance: number;
  openingBalanceDate: string;
  isArchived?: boolean;
  createdAt: string;
  updatedAt: string;
};

export type AccountType =
  | "checking"
  | "savings"
  | "credit"
  | "cash"
  | "other";

export type AccountClassification = "asset" | "liability";

export type AccountRole =
  | "operating"
  | "envelope"
  | "debt"
  | "standard";

export type Account = {
  id: string;
  name: string;
  type: AccountType;
  classification: AccountClassification;
  openingBalance: number;
  openingBalanceMinor?: number;
  institution?: string;
  lastFour?: string;
  currency: "USD";
  role?: AccountRole;
  isArchived?: boolean;
  isDefault?: boolean;
  createdAt: string;
  plaidItemId?: string;
  plaidAccountId?: string;
  institutionId?: string;
  institutionName?: string;
  institutionCurrentBalance?: number | null;
  institutionAvailableBalance?: number | null;
  institutionCreditLimit?: number | null;
  institutionBalanceUpdatedAt?: string;
  institutionBalanceIsRealtime?: boolean;
  plaidConnectionStatus?: PlaidItemStatus;
  openingBalanceEstimated?: boolean;
};

export type PlaidItemStatus =
  | "connecting"
  | "healthy"
  | "syncing"
  | "needs-attention"
  | "permission-expiring"
  | "delayed"
  | "disconnected";

export interface PlaidAvailableAccount {
  plaidAccountId: string;
  name: string;
  officialName?: string | null;
  mask?: string | null;
  type: string;
  subtype?: string | null;
  currentBalance?: number | null;
  availableBalance?: number | null;
  creditLimit?: number | null;
  currency?: string | null;
}

export interface PlaidItem {
  id: string;
  plaidItemId: string;
  institutionId?: string | null;
  institutionName?: string | null;
  environment?: "sandbox" | "production";
  status: PlaidItemStatus;
  syncCursor?: string | null;
  lastSuccessfulSync?: string;
  lastBalanceUpdate?: string;
  lastWebhookAt?: string;
  consentExpiresAt?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  availableAccounts?: PlaidAvailableAccount[];
  mappedAccountCount?: number;
  historyScope?: string;
  /** First day to import, by Plaid account ID. No entry means all the bank sends. */
  importStartDates?: Record<string, string>;
  products: string[];
  createdAt: string;
  updatedAt: string;
}

export type CategorizationRuleOperator = "exact" | "contains";

export interface CategorizationRule {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  conditions: {
    direction?: "income" | "expense";
    accountIds?: string[];
    merchantMatch?: {
      operator: CategorizationRuleOperator;
      value: string;
    };
    descriptionMatch?: {
      operator: CategorizationRuleOperator;
      value: string;
    };
    providerCategoryPrimary?: string;
    providerCategoryDetailed?: string;
    minimumAmount?: number;
    maximumAmount?: number;
  };
  actions: {
    categoryId: string;
    categoryName: string;
    envelopeId?: string | null;
    markReviewed: boolean;
  };
  createdAt: string;
  updatedAt: string;
}

export interface CategorizationAuditEvent {
  id: string;
  type: "rule-created" | "rule-updated" | "rule-deleted" | "bulk-applied" | "conflict";
  ruleId?: string;
  transactionId?: string;
  matchedCount?: number;
  note?: string;
  createdAt: string;
}

export interface PlaidSyncJob {
  id: string;
  plaidItemId: string;
  status: "queued" | "running" | "complete" | "failed";
  reason: "initial" | "webhook" | "manual" | "scheduled";
  attemptCount: number;
  error?: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface BalanceSnapshot {
  id: string;
  accountId: string;
  plaidItemId: string;
  currentBalance?: number | null;
  availableBalance?: number | null;
  creditLimit?: number | null;
  isRealtime: boolean;
  recordedAt: string;
}

export type AccountReconciliationStatus =
  | "reconciled"
  | "needs-review";

export type AccountReconciliation = {
  id: string;
  accountId: string;
  statementDate: string;
  statementBalance: number;
  ledgerBalance: number;
  difference: number;
  transactionCount: number;
  status: AccountReconciliationStatus;
  note?: string;
  createdAt: string;
};

export type NavItem = {
  title: string;
  href: string;
  icon: LucideIcon;
  variant: "default" | "ghost";
  badge?: string;
};

export type SubCategory = {
    id: string;
    name: string;
    icon?: string; // Storing icon name as string
    subCategories?: SubCategory[]; // Make sub-categories recursive
};

export type Category = {
    id: string;
    name: string;
    type: "income" | "expense";
    icon?: string; // Storing icon name as string
    subCategories?: SubCategory[];
};

export type Budget = {
  id: string;
  categoryId: string;
  amount: number;
  amountMinor?: number;
  /** Canonical annual allocation anchor for basis conversions. */
  annualAmountMinor?: number;
  currency?: "USD";
  period: "monthly" | "yearly";
  year: number;
  /** A month-specific allocation from a monthly budget matrix (1-12).
   * Omitted means the allocation recurs in every month. */
  month?: number;
  /**
   * How an explicitly assigned parent allocation relates to its children.
   * Legacy records omit this field and are treated as parent limits when they
   * have descendants, preserving their approved allocation without adding it
   * to the child allocations a second time.
   */
  allocationBehavior?: "limit" | "additive";
  isFavorite?: boolean;
};

export type EnvelopeType =
  | "monthly-spending"
  | "bills"
  | "sinking-fund"
  | "savings"
  | "buffer";

export type EnvelopeFundingFrequency =
  | "manual"
  | "monthly"
  | "paycheck"
  | "target-date";

export type EnvelopeRollover = "rollover" | "reset" | "sweep";

export type Envelope = {
  id: string;
  name: string;
  type: EnvelopeType;
  backingAccountId?: string;
  categoryIds: string[];
  targetAmount?: number;
  targetDate?: string;
  dueDay?: number;
  fundingFrequency: EnvelopeFundingFrequency;
  fundingAmount?: number;
  paycheckPercentage?: number;
  priority: number;
  rollover: EnvelopeRollover;
  color: string;
  icon: string;
  isArchived?: boolean;
  createdAt: string;
};

export type EnvelopeEventType =
  | "starting-allocation"
  | "fund"
  | "release"
  | "return"
  | "expense"
  | "refund"
  | "unassign"
  | "reassign-in"
  | "reassign-out"
  | "adjustment";

export type EnvelopeEvent = {
  id: string;
  envelopeId: string;
  type: EnvelopeEventType;
  amount: number;
  amountMinor?: number;
  currency?: "USD";
  date: string;
  transactionId?: string;
  transferId?: string;
  relatedEnvelopeId?: string;
  usesReleasedFunds?: boolean;
  note?: string;
  createdAt: string;
};

export type RecurringTransaction = {
  id: string;
  description: string;
  amount: number;
  amountMinor?: number;
  currency?: "USD";
  type: "income" | "expense";
  category: string;
  categoryId?: string;
  accountId?: string;
  envelopeId?: string;
  frequency: "daily" | "weekly" | "monthly" | "yearly";
  startDate: string;
  lastAddedDate?: string;
};

export type RecurringOccurrenceStatus =
  | "expected"
  | "partially-fulfilled"
  | "fulfilled"
  | "skipped"
  | "exception";

export type RecurringOccurrenceMatch = {
  transactionId: string;
  amount: number;
  amountMinor?: number;
  postingDate: string;
  confirmedAt: string;
  status: "confirmed" | "invalidated";
  invalidatedAt?: string;
  invalidationReason?: string;
};

export type RecurringOccurrence = {
  id: string;
  recurringTransactionId: string;
  originalDueDate: string;
  expectedAmount: number;
  expectedAmountMinor?: number;
  remainingAmount: number;
  remainingAmountMinor?: number;
  matchedAmount: number;
  matchedAmountMinor?: number;
  varianceAmount: number;
  varianceAmountMinor?: number;
  type: "income" | "expense";
  category: string;
  categoryId?: string;
  accountId?: string;
  envelopeId?: string;
  description: string;
  status: RecurringOccurrenceStatus;
  matches: RecurringOccurrenceMatch[];
  dismissedTransactionIds?: string[];
  skippedAt?: string;
  exceptionReason?: string;
  legacyTransactionId?: string;
  createdAt: string;
  updatedAt: string;
};

export type RecurringReconciliationEvent = {
  id: string;
  operationId: string;
  occurrenceId: string;
  transactionId?: string;
  action: "confirm" | "unlink" | "dismiss" | "undo-dismiss" | "skip" | "invalidate";
  createdAt: string;
  details?: Record<string, string | number | boolean | null>;
};

export type Goal = {
  id: string;
  name: string;
  targetAmount: number;
  savedAmount: number;
  targetDate?: string;
  linkedCategoryId?: string;
  linkedEnvelopeId?: string;
  contributionStartDate?: string;
}

export type ProcessedGoal = Goal & {
  autoTrackingActive: boolean;
  autoSavedAmount: number;
  contributingTransactions: Transaction[];
  contributionLedger?: {
    transactionId: string;
    date: string;
    amount: number;
    description: string;
    category: string;
  }[];
};


export interface Widget {
  id: string;
  title: string;
  type: 'metric' | 'bar' | 'line' | 'area' | 'pie' | 'scatter' | 'composed';
  size: 'small' | 'medium' | 'large';
  mainDataKey: string | null;
  comparisonKey: string | null;
  dataCategories: string[];
  enabled: boolean;
  position: number;
  colorTheme: string;
  showLegend: boolean;
  showGrid: boolean;
  showTargetLines: boolean;
  height: number;
  customFilters: { categories: string[] };
  formulaId: string | null;
  responsive: boolean;
  animateChart: boolean;
  legendPosition: 'top' | 'bottom' | 'left' | 'right';
  customColors?: string[];
}

export interface Formula {
  id: string;
  name: string;
  expression: string;
}

export interface QuarterlyReport {
  id: string;
  period: string;
  accountIds?: string[];
  accountLabel?: string;
  startDate: string;
  endDate: string;
  createdAt: Timestamp;
  calculationVersion?: number;
  snapshotKey?: string;
  revision?: number;
  revisionOf?: string;
  sourceDataMode?: "current-ledger-at-generation";
  effectiveFilters?: {
    dateFrom: string;
    dateTo: string;
    accountIds: string[];
    includedCategoryKeys: string[];
    excludedCategoryKeys: string[];
    transactionTypes: ("income" | "expense")[];
    includePending: boolean;
    includeTransfers: boolean;
    budgetIds: string[];
    reportingTimeZone?: string;
  };
  totalIncome?: number;
  totalExpenses?: number;
  transactionCount?: number;
  incomeSummary: Record<string, number>;
  expenseSummary: Record<string, number>;
  incomeCategories?: {
    key: string;
    categoryId: string | null;
    name: string;
    total: number;
    percentageOfTotal: number;
    status: "resolved" | "uncategorized" | "unresolved";
  }[];
  expenseCategories?: {
    key: string;
    categoryId: string | null;
    name: string;
    total: number;
    percentageOfTotal: number;
    status: "resolved" | "uncategorized" | "unresolved";
  }[];
  netIncome: number;
  budgetComparison: {
    budgetId?: string;
    categoryName: string;
    budget: number;
    actual: number;
    subtreeActual?: number;
    variance: number;
    percentUsed: number;
  }[];
  budgetComparisonTotals?: {
    budget: number;
    actual: number;
    variance: number;
    percentUsed: number;
  };
  goalsProgress: {
    id?: string;
    name: string;
    targetAmount: number;
    savedAmount?: number;
    progress?: number;
    historicalProgressAvailable?: boolean;
    historicalSavedAmount?: number | null;
    historicalProgress?: number | null;
    currentSavedAmount?: number;
    currentProgress?: number;
  }[];
  kpis: {
    profitMargin: number;
    expenseToIncomeRatio: number;
    savingsRate?: number;
    averageMonthlyNet?: number;
  };
  notes?: string;
}

export interface EOYReportData {
  year: number;
  totalIncome: number;
  totalExpenses: number;
  net: number;
  monthly: any[]; // Adjust if you have a specific type
  categories: any[]; // Adjust if you have a specific type
  mainCategories: any[]; // Add this line
}

export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: Date;
};

export interface ForecastSettings {
  baselineExclusions?: {
    categories?: string[];
    merchants?: string[];
  };
  givingCategories?: string[];
  baselineMode?: "category" | "merchant" | "hybrid";
}
