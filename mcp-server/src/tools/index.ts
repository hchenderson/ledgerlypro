import { getAccountBalances, getAccounts } from "./accounts";
import { getBudgets, getBudgetVsActual, getCategories } from "./budgets";
import { getRecurringTransactions } from "./recurring";
import { getCashFlow, getDataFreshness, getExpenseSummary, getFinancialReport, getIncomeSummary } from "./reports";
import type { ToolDefinition } from "./shared";
import { getTransactionDetails, getTransactions, getUncategorizedTransactions } from "./transactions";

export const TOOLS: readonly ToolDefinition[] = [
  getAccounts,
  getAccountBalances,
  getTransactions,
  getTransactionDetails,
  getCategories,
  getBudgets,
  getBudgetVsActual,
  getIncomeSummary,
  getExpenseSummary,
  getCashFlow,
  getRecurringTransactions,
  getUncategorizedTransactions,
  getFinancialReport,
  getDataFreshness,
];
