// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { forgetProjectRowsForTests } from '@/lib/library/projectRows';
import { fakeLocks } from '@/test/fakeLocks';
import { PROJECT_EXPORT_ACTIVITY_COPY } from '@/ui/hub/projectExportActivityCopy';

import { readLastProjectExport, recordProjectExportReceipt, subscribeLastProjectExports } from './lastProjectExports';
import { PROJECT_EXPORT_ACTIVITY_KEY, PROJECT_EXPORT_ACTIVITY_LIMIT, PROJECT_EXPORTS_IN_FLIGHT_KEY, beginProjectExportInFlight, parseProjectExportReceipt, projectExportReceiptStatus, readProjectExportActivity, type ProjectExportReceipt } from './projectExportActivity';

const receipt = (overrides: Partial<ProjectExportReceipt> = {}): ProjectExportReceipt => ({
  id: 'r-1', projectId: 'library-project-1', projectCreatedAt: 10, at: 100, delivery: 'zip',
  total: 3, requested: 3, failed: 0, unrequested: 0, outcome: 'completed', ...overrides,
});

beforeEach(() => localStorage.clear());
afterEach(() => { vi.restoreAllMocks(); Reflect.deleteProperty(navigator, 'locks'); });

it('accepts only the scalar schema: no path, name, handle, error or provider field', () => {
  expect(parseProjectExportReceipt(receipt())).toEqual(receipt());
  for (const extra of [
    { path: '/Users/person/Exports/catalogue.zip' }, { fileName: 'catalogue.zip' }, { projectName: 'Catalogue' },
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
  const skippedReceipt = receipt({ delivery: 'folder', total: 250, requested: 155, skippedExisting: 95, failed: 0, unrequested: 0 });
  expect(parseProjectExportReceipt(skippedReceipt)).toEqual(skippedReceipt);
  expect(projectExportReceiptStatus(skippedReceipt)).toBe('complete');
  expect(PROJECT_EXPORT_ACTIVITY_COPY.summary(skippedReceipt, 'complete')).toBe('Saved to folder · 155 saved · 95 were already there');
  expect(PROJECT_EXPORT_ACTIVITY_COPY.detail(skippedReceipt, 'complete')).toBe('');
  const broken = receipt({ delivery: 'folder', total: 250, requested: 25, failed: 0, unrequested: 225, outcome: 'interrupted' });
  expect(PROJECT_EXPORT_ACTIVITY_COPY.summary(broken, 'interrupted')).toBe('Export interrupted · at least 25 of 250 photos saved');
});

it('stores versioned receipts newest first, keeps 50 and ignores a replayed attempt', () => {
  const listener = vi.fn();
  const unsubscribe = subscribeLastProjectExports(listener);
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

const start = (id = 'run-1') => ({ id, projectId: 'library-project-1', projectCreatedAt: 10, delivery: 'folder' as const, total: 5 });
const inFlight = () => (JSON.parse(localStorage.getItem(PROJECT_EXPORTS_IN_FLIGHT_KEY) ?? '{"exports":[]}') as { exports: ProjectExportReceipt[] }).exports;
const settle = async () => { for (let turn = 0; turn < 6; turn += 1) await Promise.resolve(); };

it('keeps a running export as the receipt it would leave, and takes it away when the export ends', async () => {
  fakeLocks();
  const running = beginProjectExportInFlight(start());
  await settle();
  expect(inFlight()).toEqual([expect.objectContaining({ id: 'run-1', total: 5, requested: 0, failed: 0, unrequested: 5, outcome: 'interrupted' })]);
  running.update({ requested: 2, failed: 1 });
  expect(inFlight()).toEqual([expect.objectContaining({ requested: 2, failed: 1, unrequested: 2 })]);
  expect(readProjectExportActivity()).toEqual([]);
  running.end();
  running.update({ requested: 3, failed: 1 });
  expect(inFlight()).toEqual([]);
  await settle();
  const unsubscribe = subscribeLastProjectExports(vi.fn());
  await settle();
  unsubscribe();
  expect(readProjectExportActivity()).toEqual([]);
});

it('files an export whose tab ended, once, and leaves one still running in another tab alone', async () => {
  const locks = fakeLocks();
  const old = receipt({ id: 'r-old', at: 5 });
  localStorage.setItem(PROJECT_EXPORT_ACTIVITY_KEY, JSON.stringify({ version: 1, receipts: [old] }));
  const left = { ...start('run-other'), requested: 3, failed: 0, unrequested: 2, at: 50, outcome: 'interrupted' as const };
  localStorage.setItem(PROJECT_EXPORTS_IN_FLIGHT_KEY, JSON.stringify({ version: 1, exports: [left] }));
  const otherTab = locks.hold('gimpshop-project-export:run-other');
  const listener = vi.fn();
  const first = subscribeLastProjectExports(listener);
  const second = subscribeLastProjectExports(vi.fn());
  await settle();
  expect(readProjectExportActivity()).toEqual([old]);
  otherTab();
  await settle();
  expect(readProjectExportActivity()).toEqual([left, old]);
  expect(projectExportReceiptStatus(readProjectExportActivity()[0]!)).toBe('interrupted');
  expect(inFlight()).toEqual([]);
  expect(listener).toHaveBeenCalledTimes(1);
  first();
  second();
});

it('never stores more running exports than receipts, and stores none where a dead tab cannot be told from a live one', async () => {
  beginProjectExportInFlight(start());
  await settle();
  expect(inFlight()).toEqual([]);
  fakeLocks();
  const running = Array.from({ length: PROJECT_EXPORT_ACTIVITY_LIMIT + 3 }, (_, index) => beginProjectExportInFlight(start(`run-${index}`)));
  await settle();
  expect(inFlight()).toHaveLength(PROJECT_EXPORT_ACTIVITY_LIMIT);
  for (const entry of running) entry.end();
  expect(inFlight()).toEqual([]);
});

it('leaves lists a newer version of the app stored exactly as they are', async () => {
  fakeLocks();
  const newer = JSON.stringify({ version: 2, receipts: [receipt()], exports: [receipt()] });
  localStorage.setItem(PROJECT_EXPORT_ACTIVITY_KEY, newer);
  localStorage.setItem(PROJECT_EXPORTS_IN_FLIGHT_KEY, newer);
  const running = beginProjectExportInFlight(start());
  await settle();
  running.end();
  expect(recordProjectExportReceipt(receipt({ id: 'r-9' }))).toBe(false);
  expect(localStorage.getItem(PROJECT_EXPORT_ACTIVITY_KEY)).toBe(newer);
  expect(localStorage.getItem(PROJECT_EXPORTS_IN_FLIGHT_KEY)).toBe(newer);
});

it('gives other tabs time to see that an export ended before its lock comes free', async () => {
  vi.useFakeTimers();
  try {
    fakeLocks();
    const running = beginProjectExportInFlight(start());
    await settle();
    const otherTab = vi.fn();
    void navigator.locks.request('gimpshop-project-export:run-1', otherTab);
    running.end();
    await settle();
    expect(otherTab).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(otherTab).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

it('still knows a project’s last export after 60 exports of others, also one an earlier build kept only in the list', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  forgetProjectRowsForTests();
  const before = receipt({ id: 'before', projectId: 'project-before', at: 1 });
  localStorage.setItem(PROJECT_EXPORT_ACTIVITY_KEY, JSON.stringify({ version: 1, receipts: [before] }));
  for (let index = 0; index < 60; index += 1) recordProjectExportReceipt(receipt({ id: `run-${index}`, projectId: `project-${index}`, at: 100 + index }));
  expect(readProjectExportActivity().some(entry => entry.projectId === 'project-0')).toBe(false);
  for (const [projectId, id] of [['project-0', 'run-0'], ['project-59', 'run-59'], ['project-before', 'before']] as const) {
    await vi.waitFor(() => expect(readLastProjectExport({ projectId, projectCreatedAt: 10 })?.id).toBe(id));
  }
  await vi.waitFor(() => expect(readLastProjectExport({ projectId: 'project-0', projectCreatedAt: 11 })).toBeNull());
  vi.unstubAllGlobals();
});
