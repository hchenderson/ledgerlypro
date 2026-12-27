import { calculateAccountBalanceAsOf } from "@/lib/accounts";
import { buildCashPosition } from "@/lib/home-summary";
import * as z from "zod/v4";

import { assertAccounts } from "../finance/context";
import { majorMoney, moneySchema } from "../finance/money";
import { dateSchema } from "../finance/period";
import { cleanText } from "../finance/text";
import { ToolError } from "../errors";
import { assertLedgerDate } from "@/lib/ledger-date";
import { accountIds, defineTool } from "./shared";

export const getAccounts = defineTool({
  name: "get_accounts",
  title: "Accounts",
  description: "List the person's Ledgerly accounts with their IDs, types and roles. Use it first to turn an account name into an ID for other tools. For balances, use get_account_balances.",
  scope: "accounts:read",
  input: { include_archived: z.boolean().default(false).describe("Also list archived accounts.") },
  output: {
    accounts: z.array(z.object({
      id: z.string(), name: z.string(), type: z.string(), classification: z.enum(["asset", "liability"]), role: z.string(),
      institution: z.string().nullable(), currency: z.literal("USD"), is_default: z.boolean(), is_archived: z.boolean(),
      bank_connection: z.string().nullable(),
    })),
  },
  async run({ include_archived }, { ledger }) {
    const accounts = await ledger.accounts();
    return {
      accounts: accounts.filter((account) => include_archived || !account.isArchived).map((account) => ({
        id: account.id,
        name: cleanText(account.name, 80),
        type: cleanText(account.type, 20),
        classification: account.classification,
        role: cleanText(account.role ?? "standard", 20),
        institution: cleanText(account.institutionName ?? account.institution, 80) || null,
        currency: "USD" as const,
        is_default: Boolean(account.isDefault),
        is_archived: Boolean(account.isArchived),
        bank_connection: cleanText(account.plaidConnectionStatus, 40) || null,
      })),
    };
  },
});

export const getAccountBalances = defineTool({
  name: "get_account_balances",
  title: "Account balances",
  description: "Get account balances and total cash on hand, today or at the end of a past day. Use it for questions like \"how much cash do I have?\". A balance is the opening balance plus every posted entry, including transfers. Pending entries are not counted. cash_on_hand is money in asset accounts; after_cards subtracts what is owed on credit cards.",
  scope: "accounts:read",
  input: { as_of: dateSchema.optional().describe("End of this day, YYYY-MM-DD. Default: today."), account_ids: accountIds },
  output: {
    as_of: z.string(),
    accounts: z.array(z.object({
      id: z.string(), name: z.string(), classification: z.enum(["asset", "liability"]), is_archived: z.boolean(),
      balance: moneySchema.describe("Negative on a credit card means money is owed."),
      amount_owed: moneySchema.nullable(),
      opening_balance_estimated: z.boolean(),
      bank_reported: z.object({ balance: moneySchema, updated_at: z.string().nullable() }).nullable().describe("What the bank last reported. It can include pending items, so it may differ."),
    })),
    cash_on_hand: moneySchema,
    after_cards: moneySchema,
    entries_without_account: moneySchema.describe("Entries whose account no longer exists. Included in cash_on_hand, as on Ledgerly's Home page."),
  },
  async run({ as_of, account_ids }, { ledger, today }) {
    const [accounts, transactions] = await Promise.all([ledger.accounts(), ledger.transactions()]);
    assertAccounts(account_ids, accounts);
    let asOf = today;
    if (as_of) {
      try {
        asOf = assertLedgerDate(as_of);
      } catch {
        throw new ToolError("INVALID_INPUT", `${as_of} is not a real calendar date.`);
      }
    }
    const position = buildCashPosition(accounts, transactions, account_ids ?? [], asOf);
    const byId = new Map(accounts.map((account) => [account.id, account]));
    return {
      as_of: asOf,
      accounts: position.accounts.map((row) => {
        const account = byId.get(row.id)!;
        const balance = calculateAccountBalanceAsOf(account, transactions, asOf);
        const reported = account.institutionCurrentBalance;
        return {
          id: row.id,
          name: cleanText(row.name, 80),
          classification: account.classification,
          is_archived: Boolean(account.isArchived),
          balance: majorMoney(balance),
          amount_owed: row.isLiability ? majorMoney(Math.max(0, -balance)) : null,
          opening_balance_estimated: Boolean(account.openingBalanceEstimated),
          bank_reported: typeof reported === "number"
            ? { balance: majorMoney(reported), updated_at: cleanText(account.institutionBalanceUpdatedAt, 40) || null }
            : null,
        };
      }),
      cash_on_hand: majorMoney(position.cashOnHand),
      after_cards: majorMoney(position.afterCards),
      entries_without_account: majorMoney(position.unassigned),
    };
  },
});
