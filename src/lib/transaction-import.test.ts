import { describe, expect, it } from 'vitest';

import {
  prepareTransactionImport,
  TransactionImportPersistenceError,
  validateTransactionImport,
} from './transaction-import';
import type { Transaction } from '@/types';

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
