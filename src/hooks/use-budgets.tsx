"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import {
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { getYear } from "date-fns";

import { useAuth } from "@/hooks/use-auth";
import { useCategories } from "@/hooks/use-categories";
import {
  useFirestoreUserCollection,
  userCollectionRef,
} from "@/hooks/use-firestore-user-collection";
import { chunkArray } from "@/lib/batching";
import { moneyMinor, parseMoneyToMinor } from "@/lib/money";
import { ledgerDateToDate, transactionLedgerDate } from "@/lib/ledger-date";
import {
  calculateBudgetDetails,
  type BudgetDetails,
  type GetBudgetDetailsParams,
} from "@/lib/budget-analytics";
import {
  findCategoryByIdRecursive,
  getCategorySubtreeIdsAndNames,
} from "@/lib/category-tree";
import { db } from "@/lib/firebase";
import type { Budget, Transaction } from "@/types";
import {
  budgetAnnualMinor,
  budgetUpdateMoneyFields,
  canonicalBudgetAllocationFields,
} from "@/lib/budget-calculations";
import {
  budgetImportDocumentId,
  budgetImportRowsToWrite,
  type BudgetImportMode,
  type BudgetImportPlan,
} from "@/lib/budget-import";

export {
  calculateBudgetDetails,
  type BudgetDetails,
  type GetBudgetDetailsParams,
} from "@/lib/budget-analytics";

export interface BudgetsContextType {
  budgets: Budget[];
  loading: boolean;
  error: Error | null;
  addBudget: (budget: Omit<Budget, "id">) => Promise<void>;
  updateBudget: (
    id: string,
    values: Partial<Omit<Budget, "id">>,
  ) => Promise<void>;
  deleteBudget: (id: string) => Promise<void>;
  importBudgets: (
    plan: BudgetImportPlan,
    filename: string,
  ) => Promise<BudgetImportResult>;
  toggleFavoriteBudget: (id: string) => Promise<void>;
  getBudgetDetails: (
    params: GetBudgetDetailsParams,
  ) => BudgetDetails[];
}

export type BudgetImportResult = {
  importId: string;
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  invalid: number;
  totalExistingMinor: number;
  totalProposedMinor: number;
  netChangeMinor: number;
};

export class BudgetImportPersistenceError extends Error {
  readonly importId: string;
  readonly created: number;
  readonly updated: number;
  readonly acknowledged: number;
  readonly causeError: unknown;

  constructor(
    message: string,
    values: {
      importId: string;
      created: number;
      updated: number;
      acknowledged: number;
      causeError: unknown;
    },
  ) {
    super(message);
    this.name = "BudgetImportPersistenceError";
    this.importId = values.importId;
    this.created = values.created;
    this.updated = values.updated;
    this.acknowledged = values.acknowledged;
    this.causeError = values.causeError;
  }
}

const BudgetsContext = createContext<BudgetsContextType | null>(null);

export function BudgetsProvider({
  children,
  enabled = true,
}: {
  children: ReactNode;
  enabled?: boolean;
}) {
  const { user, firstYear } = useAuth();
  const { categories, loading: categoriesLoading } = useCategories();
  const {
    items: budgets,
    loading,
    error,
    collectionRef,
  } = useFirestoreUserCollection<Budget>("budgets", { enabled });
  const migrationUserRef = useRef<string | null>(null);

  useEffect(() => {
    if (!user) {
      migrationUserRef.current = null;
      return;
    }
    if (
      !enabled ||
      loading ||
      categoriesLoading ||
      migrationUserRef.current === user.uid
    ) {
      return;
    }

    const budgetsToMigrate = budgets.filter(
      (budget) => typeof budget.year !== "number",
    );
    migrationUserRef.current = user.uid;
    if (budgetsToMigrate.length === 0) return;

    const migrateBudgets = async () => {
      const transactionsSnapshot = await getDocs(
        query(userCollectionRef(user.uid, "transactions")),
      );
      const transactions = transactionsSnapshot.docs.map(
        (snapshot) =>
          ({
            ...snapshot.data(),
            id: snapshot.id,
          }) as Transaction,
      );

      const updates = budgetsToMigrate.map((budget) => {
        const category = findCategoryByIdRecursive(
          budget.categoryId,
          categories,
        );
        const subtree = category
          ? getCategorySubtreeIdsAndNames(category)
          : { ids: [], names: [] };
        const budgetTransactions = transactions
          .filter(
            (transaction) =>
              transaction.type === "expense" &&
              (transaction.categoryId
                ? subtree.ids.includes(transaction.categoryId)
                : subtree.names.includes(transaction.category)),
          )
          .sort(
            (first, second) =>
              transactionLedgerDate(first).localeCompare(transactionLedgerDate(second)),
          );
        return {
          id: budget.id,
          year:
            budgetTransactions.length > 0
              ? getYear(ledgerDateToDate(transactionLedgerDate(budgetTransactions[0])))
              : firstYear,
        };
      });

      const budgetsRef = userCollectionRef(user.uid, "budgets");
      for (const updateChunk of chunkArray(updates, 450)) {
        const batch = writeBatch(db);
        updateChunk.forEach((update) => {
          batch.update(doc(budgetsRef, update.id), {
            year: update.year,
          });
        });
        await batch.commit();
      }
      console.info(
        `Successfully migrated ${updates.length} legacy budgets.`,
      );
    };

    void migrateBudgets().catch((migrationError) => {
      migrationUserRef.current = null;
      console.error("Budget migration failed:", migrationError);
    });
  }, [
    budgets,
    categories,
    categoriesLoading,
    enabled,
    firstYear,
    loading,
    user,
  ]);

  const addBudget = useCallback(
    async (budget: Omit<Budget, "id">) => {
      if (!collectionRef) return;
      const newDocumentRef = doc(collectionRef);
      const amountMinor = parseMoneyToMinor(budget.amount);
      await setDoc(newDocumentRef, {
        ...budget,
        ...canonicalBudgetAllocationFields(amountMinor, budget.period, budget.month, budget.annualAmountMinor),
        id: newDocumentRef.id,
      });
    },
    [collectionRef],
  );

  const updateBudget = useCallback(
    async (
      id: string,
      values: Partial<Omit<Budget, "id">>,
    ) => {
      if (!collectionRef) return;
      const current = budgets.find((budget) => budget.id === id);
      if (!current) throw new Error("That budget is no longer available.");
      // Money fields are decided together, never copied from the form.
      const { amount, annualAmountMinor, amountMinor: _amountMinor, currency: _currency, period = current.period, ...rest } = values;
      const month = period === "yearly" ? undefined : values.month ?? current.month;
      const money = amount === undefined && period === current.period && month === current.month
        ? null
        : budgetUpdateMoneyFields(current, {
          amountMinor: amount === undefined ? moneyMinor(current) : parseMoneyToMinor(amount),
          period,
          month,
          annualAmountMinor,
        });
      await setDoc(doc(collectionRef, id), {
        ...rest,
        ...(money ? { ...money, period } : {}),
        // One month's budget has no separate yearly figure; clear a leftover one.
        ...(money && !("annualAmountMinor" in money) ? { annualAmountMinor: deleteField() } : {}),
      }, { merge: true });
    },
    [budgets, collectionRef],
  );

  const importBudgets = useCallback(
    async (plan: BudgetImportPlan, filename: string): Promise<BudgetImportResult> => {
      if (!user || !collectionRef) throw new Error("User is not authenticated.");
      const importId = crypto.randomUUID();
      const rowsToWrite = budgetImportRowsToWrite(plan);
      let created = 0;
      let updated = 0;
      let acknowledged = 0;
      const importCorrelationId = importId;

      const historyRef = doc(userCollectionRef(user.uid, "budgetImports"), importId);
      const historyPayload = (status: "completed" | "partial" | "failed") => ({
        id: importId,
        filename: filename.trim().slice(0, 240) || "budget-import.csv",
        importedAt: serverTimestamp(),
        mode: plan.mode satisfies BudgetImportMode,
        ...(plan.rows.find((row) => row.year)?.year === undefined
          ? {}
          : { year: plan.rows.find((row) => row.year)?.year }),
        createdCount: created,
        updatedCount: updated,
        unchangedCount: plan.counts.unchanged,
        skippedCount: plan.counts.skipped,
        invalidCount: plan.counts.invalid,
        status,
      });

      try {
        for (const [batchIndex, rows] of chunkArray(rowsToWrite, 400).entries()) {
          const batch = writeBatch(db);
          for (const row of rows) {
            if (!row.budget) continue;
            if (row.status === "new") {
              const budgetRef = doc(
                collectionRef,
                budgetImportDocumentId(row.identityKey ?? crypto.randomUUID()),
              );
              batch.set(budgetRef, {
                ...row.budget,
                id: budgetRef.id,
              });
            } else if (row.status === "update" && row.existingBudget) {
              // Merge only the reviewed canonical fields. This preserves legacy
              // fields and existing favorites while the rules validate the
              // changed budget values.
              batch.set(
                doc(collectionRef, row.existingBudget.id),
                {
                  ...row.budget,
                  id: row.existingBudget.id,
                  ...(row.budget.month === undefined ? {} : { annualAmountMinor: deleteField() }),
                },
                { merge: true },
              );
            }
          }
          await batch.commit();
          created += rows.filter((row) => row.status === "new").length;
          updated += rows.filter((row) => row.status === "update").length;
          acknowledged += rows.length;
          console.info("Budget import batch acknowledged", {
            operation: "budgets.import",
            stage: "budget-batch",
            importCorrelationId,
            batchNumber: batchIndex + 1,
            batchSize: rows.length,
            attemptedBudgetCount: rowsToWrite.length,
            acknowledgedBudgetCount: acknowledged,
            pathPattern: "users/{uid}/budgets/{budgetId}",
          });
        }

        await setDoc(historyRef, historyPayload("completed"));
      } catch (error) {
        console.error("Budget import persistence failed", {
          operation: "budgets.import",
          stage: "budget-batch",
          importCorrelationId,
          attemptedBudgetCount: rowsToWrite.length,
          acknowledgedBudgetCount: acknowledged,
          created,
          updated,
          pathPattern: "users/{uid}/budgets/{budgetId}",
          errorCode: typeof error === "object" && error && "code" in error
            ? String(error.code)
            : "unknown",
        });
        try {
          await setDoc(historyRef, historyPayload(acknowledged > 0 ? "partial" : "failed"));
        } catch (historyError) {
          console.error("Budget import history write failed", {
            operation: "budgets.import.history",
            importCorrelationId,
            errorCode: typeof historyError === "object" && historyError && "code" in historyError
              ? String(historyError.code)
              : "unknown",
          });
        }
        throw new BudgetImportPersistenceError(
          acknowledged > 0
            ? "The budget import partially completed. Retry the import to safely continue."
            : "The budget import could not be saved. Check your permissions and connection, then retry.",
          { importId, created, updated, acknowledged, causeError: error },
        );
      }

      return {
        importId,
        created,
        updated,
        unchanged: plan.counts.unchanged,
        skipped: plan.counts.skipped,
        invalid: plan.counts.invalid,
        totalExistingMinor: plan.totals.existingMinor,
        totalProposedMinor: plan.totals.proposedMinor,
        netChangeMinor: plan.totals.netChangeMinor,
      };
    },
    [collectionRef, user],
  );

  const deleteBudget = useCallback(
    async (id: string) => {
      if (!collectionRef) return;
      await deleteDoc(doc(collectionRef, id));
    },
    [collectionRef],
  );

  const toggleFavoriteBudget = useCallback(
    async (id: string) => {
      if (!collectionRef) return;
      const budgetDocumentRef = doc(collectionRef, id);
      const budgetSnapshot = await getDoc(budgetDocumentRef);
      if (!budgetSnapshot.exists()) return;
      await setDoc(
        budgetDocumentRef,
        { isFavorite: !budgetSnapshot.data().isFavorite },
        { merge: true },
      );
    },
    [collectionRef],
  );

  const getBudgetDetails = useCallback(
    (params: GetBudgetDetailsParams) =>
      calculateBudgetDetails(params, firstYear),
    [firstYear],
  );

  const value = useMemo<BudgetsContextType>(
    () => ({
      budgets,
      loading,
      error,
      addBudget,
      updateBudget,
      deleteBudget,
      importBudgets,
      toggleFavoriteBudget,
      getBudgetDetails,
    }),
    [
      addBudget,
      budgets,
      deleteBudget,
      error,
      getBudgetDetails,
      importBudgets,
      loading,
      toggleFavoriteBudget,
      updateBudget,
    ],
  );

  return (
    <BudgetsContext.Provider value={value}>
      {children}
    </BudgetsContext.Provider>
  );
}

export function useBudgets(): BudgetsContextType {
  const context = useContext(BudgetsContext);
  if (!context) {
    throw new Error(
      "useBudgets must be used within BudgetsProvider",
    );
  }
  return context;
}
