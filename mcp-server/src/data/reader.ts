import * as z from "zod/v4";

import { DEFAULT_REPORTING_TIME_ZONE, isValidReportingTimeZone, transactionLedgerDate } from "@/lib/ledger-date";
import type {
  Account,
  Budget,
  Category,
  RecurringOccurrence,
  RecurringTransaction,
  Transaction,
} from "@/types";

import { ToolError } from "../errors";

/**
 * The only collections and fields this server can ask for. Bank tokens, provider
 * account numbers, sync cursors and error text are left out on purpose.
 */
export const READABLE = {
  accounts: [
    "name", "type", "classification", "openingBalance", "openingBalanceMinor", "institution", "currency", "role",
    "isArchived", "isDefault", "createdAt", "institutionName", "institutionCurrentBalance",
    "institutionAvailableBalance", "institutionBalanceUpdatedAt", "plaidConnectionStatus", "openingBalanceEstimated",
  ],
  transactions: [
    "date", "ledgerDate", "description", "amount", "amountMinor", "currency", "type", "category", "categoryId",
    "accountId", "transferId", "transferDirection", "linkedTransactionId", "source", "postingStatus", "merchantName",
    "authorizedDate", "providerRemovedAt", "categorizationStatus", "categorizationSource", "possibleTransfer",
    "allocations", "recurringTransactionId", "recurringOccurrenceId", "recurringExpectationOnly",
    "recurringReconciliationStatus", "refundOfTransactionId", "refundStatus",
  ],
  categories: ["name", "type", "subCategories"],
  budgets: [
    "categoryId", "amount", "amountMinor", "annualAmountMinor", "currency", "period", "year", "month", "allocationBehavior",
  ],
  recurringTransactions: [
    "description", "amount", "amountMinor", "currency", "type", "category", "categoryId", "accountId", "frequency", "startDate",
  ],
  recurringOccurrences: [
    "recurringTransactionId", "originalDueDate", "expectedAmount", "expectedAmountMinor", "remainingAmount",
    "remainingAmountMinor", "status",
  ],
  plaidItems: ["status", "institutionName", "lastSuccessfulSync"],
} as const;

export type ReadableCollection = keyof typeof READABLE;
export type RawDocument = { id: string } & Record<string, unknown>;

/** Everything a data source has to offer. There is no way to write through it. */
export interface DocumentSource {
  readonly kind: "synthetic" | "emulator" | "live";
  collection(uid: string, name: ReadableCollection, limit: number): Promise<RawDocument[]>;
  reportingTimeZone(uid: string): Promise<string | undefined>;
}

export interface BankConnection {
  id: string;
  status: string;
  institutionName: string | null;
  lastSuccessfulSync: string | null;
}

const amount = z.number();
const minor = z.number().int().optional();
const usd = z.literal("USD").optional();
const checks: Record<ReadableCollection, z.ZodType> = {
  accounts: z.object({ name: z.string(), type: z.string(), classification: z.enum(["asset", "liability"]), openingBalance: amount, openingBalanceMinor: minor, currency: usd }),
  transactions: z.object({
    date: z.string(), ledgerDate: z.string().optional(), description: z.string(), amount, amountMinor: minor, currency: usd,
    type: z.enum(["income", "expense", "transfer"]), category: z.string(),
    allocations: z.array(z.object({ id: z.string(), amount, amountMinor: minor, category: z.string() })).nullish(),
  }),
  categories: z.object({ name: z.string(), type: z.enum(["income", "expense"]) }),
  budgets: z.object({ categoryId: z.string(), amount, amountMinor: minor, currency: usd, period: z.enum(["monthly", "yearly"]), year: z.number().int() }),
  recurringTransactions: z.object({
    description: z.string(), amount, amountMinor: minor, currency: usd, type: z.enum(["income", "expense"]),
    frequency: z.enum(["daily", "weekly", "monthly", "yearly"]), startDate: z.string().refine((value) => !Number.isNaN(Date.parse(value))),
  }),
  recurringOccurrences: z.object({ recurringTransactionId: z.string(), originalDueDate: z.string(), status: z.string() }),
  plaidItems: z.object({ status: z.string() }),
};

const SMALL_COLLECTION_LIMIT = 10_000;

/** One person's ledger, read once and reused for a few seconds. */
export class LedgerSnapshot {
  private readonly memo = new Map<string, Promise<unknown>>();
  private readonly skipped = new Map<ReadableCollection, number>();

  constructor(
    private readonly source: DocumentSource,
    private readonly uid: string,
    private readonly maxTransactions: number,
    readonly loadedAt: Date,
  ) {}

  get kind() { return this.source.kind; }

  private once<T>(key: string, load: () => Promise<T>): Promise<T> {
    let value = this.memo.get(key) as Promise<T> | undefined;
    if (!value) {
      value = load();
      this.memo.set(key, value);
      value.catch(() => this.memo.delete(key));
    }
    return value;
  }

  private read<T>(name: ReadableCollection, map: (document: RawDocument) => T): Promise<T[]> {
    return this.once(name, async () => {
      const limit = name === "transactions" ? this.maxTransactions : SMALL_COLLECTION_LIMIT;
      const documents = await this.source.collection(this.uid, name, limit + 1);
      if (documents.length > limit) {
        throw new ToolError("LEDGER_TOO_LARGE", `This ledger has more than ${limit.toLocaleString("en-US")} ${name}, over this server's limit. No partial totals were calculated.`);
      }
      const results: T[] = [];
      let skipped = 0;
      for (const document of documents) {
        try {
          if (!checks[name].safeParse(document).success) throw new Error("Unexpected record shape.");
          results.push(map(document));
        } catch {
          skipped += 1;
        }
      }
      this.skipped.set(name, skipped);
      return results;
    });
  }

  /** Counts of records that could not be read, so an answer never hides them. */
  warnings(): string[] {
    return [...this.skipped].filter(([, count]) => count > 0).map(([name, count]) =>
      `${count} ${name} record${count === 1 ? "" : "s"} could not be read (invalid date, amount or currency) and ${count === 1 ? "is" : "are"} not included.`);
  }

  timeZone() {
    return this.once("timeZone", async () => {
      const zone = await this.source.reportingTimeZone(this.uid);
      return zone && isValidReportingTimeZone(zone) ? zone : DEFAULT_REPORTING_TIME_ZONE;
    });
  }

  accounts() { return this.read("accounts", (document) => document as unknown as Account); }
  categories() { return this.read("categories", (document) => document as unknown as Category); }
  budgets() { return this.read("budgets", (document) => document as unknown as Budget); }
  recurring() { return this.read("recurringTransactions", (document) => document as unknown as RecurringTransaction); }
  occurrences() { return this.read("recurringOccurrences", (document) => document as unknown as RecurringOccurrence); }
  connections() {
    return this.read("plaidItems", (document): BankConnection => ({
      id: document.id,
      status: String(document.status),
      institutionName: typeof document.institutionName === "string" ? document.institutionName : null,
      lastSuccessfulSync: typeof document.lastSuccessfulSync === "string" ? document.lastSuccessfulSync : null,
    }));
  }

  /** Every entry gets one accounting date in the owner's zone, as Ledgerly's quarterly report does. */
  async transactions(): Promise<Transaction[]> {
    const zone = await this.timeZone();
    return this.read("transactions", (document) => {
      const transaction = document as unknown as Transaction;
      const ledgerDate = transactionLedgerDate(transaction, zone);
      return { ...transaction, allocations: transaction.allocations ?? undefined, date: ledgerDate, ledgerDate };
    });
  }
}

/** Hands out snapshots. A snapshot is tied to one uid and never shared between people. */
export class LedgerProvider {
  private readonly cache = new Map<string, LedgerSnapshot>();

  constructor(
    private readonly source: DocumentSource,
    private readonly options: { cacheSeconds: number; maxTransactions: number; allowedUids?: readonly string[] },
  ) {}

  forUser(uid: string): LedgerSnapshot {
    if (this.options.allowedUids?.length && !this.options.allowedUids.includes(uid)) {
      throw new ToolError("FORBIDDEN", "This server is not set up for this Ledgerly user.");
    }
    const now = Date.now();
    const stale = (snapshot: LedgerSnapshot) => now - snapshot.loadedAt.getTime() >= this.options.cacheSeconds * 1000;
    for (const [key, snapshot] of this.cache) if (stale(snapshot)) this.cache.delete(key);
    let snapshot = this.cache.get(uid);
    if (!snapshot) {
      snapshot = new LedgerSnapshot(this.source, uid, this.options.maxTransactions, new Date(now));
      if (this.options.cacheSeconds > 0) this.cache.set(uid, snapshot);
    }
    return snapshot;
  }
}
