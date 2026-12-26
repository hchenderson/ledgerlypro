import { describe, expect, it } from "vitest";

import {
  nextRecurringDate,
  scheduleDateFromInput,
  scheduleDateToInput,
  planRecurringOccurrences,
  recurringOccurrenceDatesBetween,
  recurringOccurrenceId,
} from "./recurring";
import type { RecurringTransaction } from "@/types";

const recurring: RecurringTransaction = {
  id: "rent",
  description: "Rent",
  amount: 1_200,
  type: "expense",
  category: "Housing",
  frequency: "monthly",
  startDate: "2025-01-01T12:00:00.000Z",
  accountId: "checking",
};

describe("planRecurringOccurrences", () => {
  it("creates deterministic occurrence IDs so retries are idempotent", () => {
    const first = planRecurringOccurrences(recurring, new Date("2025-03-15T12:00:00.000Z"));
    const retry = planRecurringOccurrences(recurring, new Date("2025-03-15T12:00:00.000Z"));

    expect(first.occurrences.map(({ id }) => id)).toEqual(
      retry.occurrences.map(({ id }) => id)
    );
    expect(first.occurrences).toHaveLength(3);
    expect(first.occurrences[0].id).toBe(
      recurringOccurrenceId("rent", new Date("2025-01-01T00:00:00.000Z"))
    );
    expect(first.occurrences[0].accountId).toBe("checking");
  });

  it("continues after the last materialized occurrence", () => {
    const result = planRecurringOccurrences(
      { ...recurring, lastAddedDate: "2025-02-01T00:00:00.000Z" },
      new Date("2025-03-15T12:00:00.000Z")
    );

    expect(result.occurrences.map(({ originalDueDate }) => originalDueDate.slice(0, 10))).toEqual([
      "2025-03-01",
    ]);
  });

  it("reports when bounded processing has more work", () => {
    const result = planRecurringOccurrences(
      { ...recurring, frequency: "daily" },
      new Date("2025-12-31T12:00:00.000Z"),
      10
    );

    expect(result.occurrences).toHaveLength(10);
    expect(result.hasMore).toBe(true);
  });

  it("shares month-end and leap-year calendar identities with forecasts", () => {
    const monthEnd = recurringOccurrenceDatesBetween(
      { startDate: "2026-01-31T00:00:00.000Z", frequency: "monthly" },
      new Date(2026, 0, 1),
      new Date(2026, 2, 31),
    );
    expect(monthEnd.map((date) => date.toISOString().slice(0, 10))).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
    ]);

    const leap = recurringOccurrenceDatesBetween(
      { startDate: "2028-02-29T00:00:00.000Z", frequency: "yearly" },
      new Date(2028, 0, 1),
      new Date(2029, 11, 31),
    );
    expect(leap.map((date) => date.toISOString().slice(0, 10))).toEqual([
      "2028-02-29",
      "2029-02-28",
    ]);
  });
});

describe("nextRecurringDate", () => {
  const monthly = { id: "rent", startDate: "2026-11-07", frequency: "monthly" as const };
  const key = (date: Date | null) =>
    date && [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");

  it("gives the next payment, not the end of the prepared schedule", () => {
    expect(key(nextRecurringDate({ ...monthly, lastAddedDate: "2027-03-07" } as typeof monthly, new Date(2026, 11, 26)))).toBe("2027-1-7");
  });

  it("counts a payment due today and keeps the calendar day", () => {
    expect(key(nextRecurringDate(monthly, new Date(2026, 11, 7)))).toBe("2026-12-7");
  });

  it("gives the first date of a schedule that has not started", () => {
    expect(key(nextRecurringDate({ ...monthly, startDate: "2028-05-02" }, new Date(2026, 0, 1)))).toBe("2028-5-2");
  });
});

describe("schedule date fields", () => {
  it("keeps the chosen day through saving and reopening", () => {
    expect(scheduleDateToInput(scheduleDateFromInput("2026-12-26"))).toBe("2026-12-26");
  });

  it("shows the same day the schedule runs on for older saved values", () => {
    // Saved at 8 PM Central on December 26, which the schedule already treats as the 27th.
    expect(scheduleDateToInput("2026-12-27T02:00:00.000Z")).toBe("2026-12-27");
    expect(scheduleDateToInput("2026-11-07")).toBe("2026-11-07");
  });
});
