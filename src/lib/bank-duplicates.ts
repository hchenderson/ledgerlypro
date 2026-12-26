import { isRecurringExpectationTransaction, PRIMARY_ACCOUNT_ID } from "@/lib/accounts";
import { ledgerDateToDate, transactionLedgerDate } from "@/lib/ledger-date";
import { moneyMinor } from "@/lib/money";
import type { Transaction } from "@/types";

/**
 * A bank entry that looks like one already in the books. It is kept beside the ledger, in
 * `categorizationAudit/duplicate-{transactionId}`, and is not a transaction until the owner
 * says it is a separate one. So nothing is counted twice while it waits.
 */
export interface BankDuplicate {
  id: string;
  type: "bank-duplicate";
  status: "waiting" | "same" | "separate";
  transactionId: string;
  matchedTransactionId: string;
  plaidItemId: string;
  transaction: Transaction;
  createdAt: string;
  updatedAt: string;
}

/** People often write an entry down a few days before the bank posts it. */
const MAXIMUM_DAYS_APART = 3;
const DAY_IN_MS = 86_400_000;

export const bankDuplicateId = (transactionId: string) => `duplicate-${transactionId}`;

const moneyIn = (transaction: Transaction) =>
  transaction.type === "transfer" ? transaction.transferDirection === "in" : transaction.type === "income";

const daysApart = (left: Transaction, right: Transaction) =>
  Math.round(Math.abs(
    ledgerDateToDate(transactionLedgerDate(left)).getTime() - ledgerDateToDate(transactionLedgerDate(right)).getTime(),
  ) / DAY_IN_MS);

/**
 * The entry already in the books that this bank entry probably repeats: same account, same cents,
 * same direction, a few days apart at most. Entries from the same connection are never compared,
 * because the bank does not send one twice. Each existing entry answers for one bank entry only.
 */
export function findBankDuplicate(
  incoming: Transaction,
  existing: Transaction[],
  claimed: ReadonlySet<string>,
  primaryAccountId?: string,
): Transaction | undefined {
  const accountOf = (transaction: Transaction) =>
    !transaction.accountId || transaction.accountId === PRIMARY_ACCOUNT_ID
      ? primaryAccountId ?? PRIMARY_ACCOUNT_ID
      : transaction.accountId;
  return existing
    .filter((transaction) =>
      transaction.id !== incoming.id &&
      !claimed.has(transaction.id) &&
      transaction.providerItemId !== incoming.providerItemId &&
      transaction.postingStatus !== "removed" &&
      !transaction.providerRemovedAt &&
      !isRecurringExpectationTransaction(transaction) &&
      accountOf(transaction) === accountOf(incoming) &&
      moneyMinor(transaction) === moneyMinor(incoming) &&
      moneyIn(transaction) === moneyIn(incoming) &&
      daysApart(transaction, incoming) <= MAXIMUM_DAYS_APART,
    )
    .sort((left, right) => daysApart(left, incoming) - daysApart(right, incoming) || left.id.localeCompare(right.id))[0];
}
