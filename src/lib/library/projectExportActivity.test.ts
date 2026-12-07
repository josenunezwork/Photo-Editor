// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  PROJECT_EXPORT_ACTIVITY_KEY,
  PROJECT_EXPORT_ACTIVITY_LIMIT,
  parseProjectExportReceipt,
  projectExportReceiptStatus,
  readProjectExportActivity,
  recordProjectExportReceipt,
  subscribeProjectExportActivity,
  type ProjectExportReceipt,
} from './projectExportActivity';

const receipt = (overrides: Partial<ProjectExportReceipt> = {}): ProjectExportReceipt => ({
  id: 'r-1', projectId: 'library-project-1', projectCreatedAt: 10, at: 100, delivery: 'zip',
  total: 3, requested: 3, failed: 0, unrequested: 0, outcome: 'completed', ...overrides,
});

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

it('accepts only the scalar schema: no path, name, handle, error or provider field', () => {
  expect(parseProjectExportReceipt(receipt())).toEqual(receipt());
  for (const extra of [
    { path: '/Users/someone/Exports/catalogue.zip' }, { fileName: 'catalogue.zip' }, { projectName: 'Catalogue' },
    { handle: {} }, { error: 'QuotaExceededError: detail' }, { provider: 'any' }, { scope: 'Kept photos' },
  ]) expect(parseProjectExportReceipt({ ...receipt(), ...extra })).toBeNull();
  expect(parseProjectExportReceipt({ ...receipt(), projectId: '../Exports/catalogue' })).toBeNull();
  expect(parseProjectExportReceipt({ ...receipt(), projectId: 'C:\\Exports' })).toBeNull();
  expect(parseProjectExportReceipt({ ...receipt(), id: 'has space' })).toBeNull();
  const { outcome: _outcome, ...missing } = receipt();
  expect(parseProjectExportReceipt(missing)).toBeNull();
});

it('rejects negative, fractional, overflowing and inconsistent counts', () => {
  for (const bad of [
    { requested: -1, unrequested: 4 }, { requested: 1.5, unrequested: 1.5 }, { total: Number.MAX_SAFE_INTEGER + 2 },
    { total: 2_000_000, requested: 2_000_000 }, { requested: 2 }, { total: 0, requested: 0 }, { delivery: 'email' },
    { outcome: 'exported' }, { at: Number.NaN }, { projectCreatedAt: -1 },
  ]) expect(parseProjectExportReceipt(receipt(bad as Partial<ProjectExportReceipt>))).toBeNull();
});

it('calls only a complete attempt complete', () => {
  expect(projectExportReceiptStatus(receipt())).toBe('complete');
  expect(projectExportReceiptStatus(receipt({ total: 300, requested: 3, failed: 297 }))).toBe('partial');
  expect(projectExportReceiptStatus(receipt({ total: 300, requested: 3, unrequested: 297 }))).toBe('partial');
  expect(projectExportReceiptStatus(receipt({ requested: 0, failed: 3 }))).toBe('failed');
  expect(projectExportReceiptStatus(receipt({ outcome: 'stopped' }))).toBe('stopped');
  expect(projectExportReceiptStatus(receipt({ outcome: 'unconfirmed', requested: 2, unrequested: 1 }))).toBe('unconfirmed');
});

it('stores versioned receipts newest first, keeps 50 and ignores a replayed attempt', () => {
  const listener = vi.fn();
  const unsubscribe = subscribeProjectExportActivity(listener);
  for (let index = 0; index < PROJECT_EXPORT_ACTIVITY_LIMIT + 1; index += 1) {
    expect(recordProjectExportReceipt(receipt({ id: `r-${index}`, at: 1_000 + index }))).toBe(true);
  }
  expect(recordProjectExportReceipt(receipt({ id: 'r-50', at: 1_050 }))).toBe(true);
  unsubscribe();
  const stored = readProjectExportActivity();
  expect(stored).toHaveLength(PROJECT_EXPORT_ACTIVITY_LIMIT);
  expect(stored[0]?.id).toBe('r-50');
  expect(stored.at(-1)?.id).toBe('r-1');
  expect(stored.filter(entry => entry.id === 'r-50')).toHaveLength(1);
  expect(listener).toHaveBeenCalledTimes(PROJECT_EXPORT_ACTIVITY_LIMIT + 1);
  expect(JSON.parse(localStorage.getItem(PROJECT_EXPORT_ACTIVITY_KEY)!)).toMatchObject({ version: 1 });
  expect(recordProjectExportReceipt({ ...receipt({ id: 'r-path', at: 5_000 }), path: '/tmp/x' } as ProjectExportReceipt)).toBe(false);
  expect(readProjectExportActivity().some(entry => entry.id === 'r-path')).toBe(false);
});

it('reads corrupt, legacy-absent and wrong-version data as empty and drops invalid rows', () => {
  expect(readProjectExportActivity()).toEqual([]);
  localStorage.setItem(PROJECT_EXPORT_ACTIVITY_KEY, '{not json');
  expect(readProjectExportActivity()).toEqual([]);
  localStorage.setItem(PROJECT_EXPORT_ACTIVITY_KEY, JSON.stringify({ version: 2, receipts: [receipt()] }));
  expect(readProjectExportActivity()).toEqual([]);
  localStorage.setItem(PROJECT_EXPORT_ACTIVITY_KEY, JSON.stringify({ version: 1,
    receipts: [receipt(), { ...receipt({ id: 'r-2' }), path: '/x' }, receipt({ id: 'r-3', requested: -1, unrequested: 4 })] }));
  expect(readProjectExportActivity()).toEqual([receipt()]);
});

it('never throws when storage refuses reads or writes', () => {
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
  expect(recordProjectExportReceipt(receipt())).toBe(false);
  vi.spyOn(localStorage, 'getItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
  expect(readProjectExportActivity()).toEqual([]);
  expect(() => recordProjectExportReceipt(receipt({ id: 'r-2' }))).not.toThrow();
});
