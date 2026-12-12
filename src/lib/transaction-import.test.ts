import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  prepareTransactionImport,
  TransactionImportPersistenceError,
  validateTransactionImport,
} from './transaction-import';
import type { Transaction } from '@/types';
import { parseMoneyToMinor } from './money';

const existing: Transaction = {
  id: 'existing',
  date: '2026-07-01T12:00:00.000Z',
  description: 'Neighborhood Market',
  amount: 42.15,
  type: 'expense',
  category: 'Groceries',
  categoryId: 'groceries',
};

describe('prepareTransactionImport', () => {
  it('keeps a retry idempotent after a prior chunk was acknowledged', () => {
    const imported = [
      { date: '2026-07-02', description: 'Coffee Shop', amount: 5, type: 'expense' as const, category: 'Dining' },
      { date: '2026-07-03', description: 'Book Store', amount: 25, type: 'expense' as const, category: 'Books' },
    ];
    const firstAttempt = prepareTransactionImport(imported, []);
    expect(firstAttempt.transactions).toHaveLength(2);
    const retry = prepareTransactionImport(imported, [
      { id: 'saved', ...imported[0] },
    ]);
    expect(retry.transactions).toEqual([imported[1]]);
    expect(retry.duplicates).toBe(1);
  });

  it('exposes partial-write metadata without treating it as a clean success', () => {
    const error = new TransactionImportPersistenceError('stopped', {
      imported: 225,
      duplicates: 2,
    });
    expect(error.imported).toBe(225);
    expect(error.duplicates).toBe(2);
    expect(error.name).toBe('TransactionImportPersistenceError');
  });

  it('skips probable duplicates already stored and repeated inside the CSV', () => {
    const newTransaction: Omit<Transaction, 'id'> = {
      date: '2026-07-02T12:00:00.000Z',
      description: 'Coffee Shop',
      amount: 5,
      type: 'expense',
      category: 'Dining',
    };
    const { id: _existingId, ...existingWithoutId } = existing;
    const result = prepareTransactionImport([
      existingWithoutId,
      newTransaction,
      { ...newTransaction, description: '  COFFEE   SHOP ' },
    ], [existing]);

    expect(result.transactions).toEqual([newTransaction]);
    expect(result.duplicates).toBe(2);
  });

  it('allows the same bank entry in a different account', () => {
    const checkingTransaction = {
      ...existing,
      accountId: 'checking',
    };
    const { id: _id, ...candidate } = checkingTransaction;
    const result = prepareTransactionImport(
      [{ ...candidate, accountId: 'savings' }],
      [checkingTransaction],
    );

    expect(result.transactions).toHaveLength(1);
    expect(result.duplicates).toBe(0);
  });
});

describe('validateTransactionImport', () => {
  const validImport = {
    date: '2026-07-02',
    ledgerDate: '2026-07-02',
    description: 'Coffee Shop',
    amount: 5,
    amountMinor: 500,
    currency: 'USD' as const,
    type: 'expense' as const,
    category: 'Dining',
    categoryId: 'dining',
    accountId: 'checking',
  };

  it('accepts the canonical CSV transaction shape', () => {
    expect(validateTransactionImport(validImport)).toBeNull();
  });

  it.each([
    [312.28, 31228],
    [132.89, 13289],
    [40.62, 4062],
    [276.90, 27690],
    [522.45, 52245],
  ])('accepts %s without binary floating-point rounding errors', (amount, amountMinor) => {
    expect(validateTransactionImport({
      ...validImport,
      amount,
      amountMinor,
    })).toBeNull();
  });

  it('rejects a genuine fractional-cent amount', () => {
    expect(validateTransactionImport({
      ...validImport,
      amount: 1.005,
      amountMinor: 100,
    })).toEqual({
      field: 'amountMinor',
      message: 'Amount must contain no more than two decimal places.',
    });
  });

  it('accepts and reconciles the 97-row production-shaped synthetic import', () => {
    const debitMinor = [
      31228, 4062, 27690, 52245,
      ...Array.from({ length: 47 }, () => 49632),
      49611,
    ];
    const creditMinor = [
      13289,
      ...Array.from({ length: 43 }, () => 53571),
      26,
    ];
    const dateAtOffset = (month: number, offset: number) =>
      new Date(Date.UTC(2026, month, 1 + offset)).toISOString().slice(0, 10);
    const transactions = [
      ...debitMinor.map((amountMinor, index) => ({
        ...validImport,
        date: dateAtOffset(7, index),
        ledgerDate: dateAtOffset(7, index),
        description: `Synthetic debit ${index + 1}`,
        amount: amountMinor / 100,
        amountMinor,
        type: 'expense' as const,
      })),
      ...creditMinor.map((amountMinor, index) => ({
        ...validImport,
        date: dateAtOffset(8, index),
        ledgerDate: dateAtOffset(8, index),
        description: `Synthetic credit ${index + 1}`,
        amount: amountMinor / 100,
        amountMinor,
        type: 'income' as const,
      })),
    ];

    expect(transactions).toHaveLength(97);
    expect(transactions.every((transaction) => validateTransactionImport(transaction) === null)).toBe(true);
    expect(debitMinor.reduce((total, amount) => total + amount, 0)).toBe(2_497_540);
    expect(creditMinor.reduce((total, amount) => total + amount, 0)).toBe(2_316_868);
    expect(creditMinor.reduce((total, amount) => total + amount, 0)
      - debitMinor.reduce((total, amount) => total + amount, 0)).toBe(-180_672);

    const prepared = prepareTransactionImport(transactions, []);
    expect(prepared.transactions).toHaveLength(97);
    const retry = prepareTransactionImport(transactions, prepared.transactions.map((transaction, index) => ({
      id: `saved-${index}`,
      ...transaction,
    })));
    expect(retry.transactions).toHaveLength(0);
    expect(retry.duplicates).toBe(97);
  });

  it('accepts the original-decimal 97-row CSV fixture', () => {
    const [, ...rows] = readFileSync(
      'tests/fixtures/csv-import-97-decimal-safe.csv',
      'utf8',
    ).trim().split('\n');
    const transactions = rows.map((row, index) => {
      const [date, description, credit, debit, category] = row.split(',');
      const rawAmount = (credit || debit).replace('$', '');
      const amountMinor = Math.abs(parseMoneyToMinor(rawAmount));
      return {
        ...validImport,
        date,
        ledgerDate: date,
        description,
        category,
        amount: amountMinor / 100,
        amountMinor,
        type: credit ? 'income' as const : 'expense' as const,
        accountId: `checking-${index}`,
      };
    });

    expect(transactions).toHaveLength(97);
    expect(transactions.every((transaction) => validateTransactionImport(transaction) === null)).toBe(true);
    expect(transactions
      .filter((transaction) => transaction.type === 'expense')
      .reduce((total, transaction) => total + transaction.amountMinor, 0)).toBe(2_497_540);
    expect(transactions
      .filter((transaction) => transaction.type === 'income')
      .reduce((total, transaction) => total + transaction.amountMinor, 0)).toBe(2_316_868);
  });

  it('identifies fields that Firestore rules would reject before a batch commit', () => {
    expect(validateTransactionImport({
      ...validImport,
      description: 'x'.repeat(501),
    })).toEqual({
      field: 'description',
      message: 'Description must be 500 characters or fewer.',
    });
    expect(validateTransactionImport({
      ...validImport,
      amountMinor: 501,
    })).toEqual({
      field: 'amountMinor',
      message: 'Amount must contain no more than two decimal places.',
    });
    expect(validateTransactionImport({
      ...validImport,
      source: 'plaid',
    })).toEqual({
      field: 'source',
      message: 'Imported transactions must use the actual source.',
    });
  });
});
