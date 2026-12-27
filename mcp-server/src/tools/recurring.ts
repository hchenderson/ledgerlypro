import { ledgerDateToDate } from "@/lib/ledger-date";
import { moneyMinor } from "@/lib/money";
import { nextRecurringDate, recurringOccurrenceDatesBetween } from "@/lib/recurring";
import { addDays, format } from "date-fns";
import * as z from "zod/v4";

import { assertAccounts, defaultAccountId, describeCategory } from "../finance/context";
import { money, moneySchema } from "../finance/money";
import { cleanText } from "../finance/text";
import { accountIds, categoryRef, defineTool } from "./shared";

const MAX_UPCOMING = 200;
const OVERDUE_WINDOW_DAYS = 45;
const OPEN = new Set(["expected", "partially-fulfilled", "exception"]);

const upcomingRow = z.object({
  schedule_id: z.string(), description: z.string(), due_date: z.string(), type: z.enum(["income", "expense"]),
  amount: moneySchema.describe("What is still expected."), status: z.enum(["expected", "partly_paid", "needs_checking"]),
});

export const getRecurringTransactions = defineTool({
  name: "get_recurring_transactions",
  title: "Recurring transactions",
  description: "List recurring bills and income, and what is due in the coming days. Use it for \"what bills are coming up?\". Items already matched to a payment, or skipped, are left out of upcoming. These are expectations from saved schedules, not money that has moved.",
  scope: "recurring:read",
  input: {
    days_ahead: z.number().int().min(1).max(366).default(30).describe("How many days to look ahead, counting from today."),
    type: z.enum(["income", "expense"]).optional(),
    account_ids: accountIds,
  },
  output: {
    from: z.string(), to: z.string(),
    schedules: z.array(z.object({
      id: z.string(), description: z.string(), type: z.enum(["income", "expense"]), amount: moneySchema,
      frequency: z.enum(["daily", "weekly", "monthly", "yearly"]), next_date: z.string().nullable().describe("The next date still open. Dates already paid or skipped are passed over."), category: categoryRef.nullable(), account_id: z.string().nullable(),
    })),
    upcoming: z.array(upcomingRow).describe(`Up to ${MAX_UPCOMING} rows, soonest first. Totals cover all of them.`),
    upcoming_count: z.number().int(),
    upcoming_expenses: moneySchema,
    upcoming_income: moneySchema,
    overdue: z.array(upcomingRow).describe(`Expected in the last ${OVERDUE_WINDOW_DAYS} days and not matched to a payment.`),
  },
  async run(input, { ledger, today }) {
    const [accounts, categories, all, occurrences] = await Promise.all([ledger.accounts(), ledger.categories(), ledger.recurring(), ledger.occurrences()]);
    assertAccounts(input.account_ids, accounts);
    const fallback = defaultAccountId(accounts);
    const schedules = all.filter((item) => (!input.type || item.type === input.type)
      && (!input.account_ids || input.account_ids.includes(item.accountId ?? fallback ?? "")));
    const start = ledgerDateToDate(today);
    const day = (date: Date) => format(date, "yyyy-MM-dd");
    const to = day(addDays(start, input.days_ahead));
    const byScheduleDay = new Map(occurrences.map((item) => [`${item.recurringTransactionId}|${item.originalDueDate.slice(0, 10)}`, item]));

    const isHandled = (schedule: (typeof schedules)[number], due: string) => {
      const occurrence = byScheduleDay.get(`${schedule.id}|${due}`);
      return Boolean(occurrence && !OPEN.has(occurrence.status));
    };
    const nextOpenDate = (schedule: (typeof schedules)[number]) => {
      let next = nextRecurringDate(schedule, start);
      while (next && isHandled(schedule, day(next))) next = nextRecurringDate(schedule, addDays(next, 1));
      return next && day(next);
    };

    type Row = z.input<typeof upcomingRow>;
    const describe = (schedule: (typeof schedules)[number], due: string): Row | null => {
      const occurrence = byScheduleDay.get(`${schedule.id}|${due}`);
      if (isHandled(schedule, due)) return null;
      const amount = occurrence?.status === "partially-fulfilled"
        ? moneyMinor({ amount: occurrence.remainingAmount ?? 0, amountMinor: occurrence.remainingAmountMinor })
        : moneyMinor(schedule);
      return {
        schedule_id: schedule.id, description: cleanText(schedule.description), due_date: due, type: schedule.type, amount: money(amount),
        status: occurrence?.status === "partially-fulfilled" ? "partly_paid" : occurrence?.status === "exception" ? "needs_checking" : "expected",
      };
    };
    const order = (a: Row, b: Row) => a.due_date.localeCompare(b.due_date) || a.schedule_id.localeCompare(b.schedule_id);
    const upcoming = schedules.flatMap((schedule) =>
      recurringOccurrenceDatesBetween(schedule, start, addDays(start, input.days_ahead))
        .flatMap((date) => describe(schedule, date.toISOString().slice(0, 10)) ?? [])).sort(order);
    const earliest = day(addDays(start, -OVERDUE_WINDOW_DAYS));
    // Only stored occurrences can be overdue. A bare schedule does not say whether it was paid.
    const overdue = occurrences.flatMap((item) => {
      const due = item.originalDueDate.slice(0, 10);
      const schedule = schedules.find((candidate) => candidate.id === item.recurringTransactionId);
      return schedule && due < today && due >= earliest ? describe(schedule, due) ?? [] : [];
    }).sort(order).slice(0, MAX_UPCOMING);
    const total = (type: Row["type"]) => money(upcoming.reduce((sum, row) => sum + (row.type === type ? row.amount.minor : 0), 0));
    return {
      from: today,
      to,
      schedules: schedules.slice(0, 500).map((item) => {
        return {
          id: item.id, description: cleanText(item.description), type: item.type, amount: money(moneyMinor(item)), frequency: item.frequency,
          next_date: nextOpenDate(item), category: describeCategory(item, categories), account_id: item.accountId ?? fallback ?? null,
        };
      }),
      upcoming: upcoming.slice(0, MAX_UPCOMING),
      upcoming_count: upcoming.length,
      upcoming_expenses: total("expense"),
      upcoming_income: total("income"),
      overdue,
    };
  },
});
