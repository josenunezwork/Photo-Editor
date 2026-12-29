import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BATCH_EXPORT_SETTINGS_STORAGE_KEY, DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportSettings } from './batchExportSettings';
import { recordProjectExportReceipt } from './projectExportActivity';
import {
  PROJECT_EXPORT_SETTINGS_KEY_PREFIX, readProjectExportSettings, settleOldExportSettings, startingExportSettings,
  writeProjectExportSettings, type OldExportEvidence,
} from './projectExportSettings';

const birch: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'prefix-seq', customPrefix: 'BIRCH', fileCopyright: '(c) Birch' };

const exported = (projectId: string, at: number, requested = 60) => recordProjectExportReceipt({
  id: `${projectId}-${at}`, projectId, projectCreatedAt: 1, at, delivery: 'zip', total: 60, requested, failed: 60 - requested, unrequested: 0, outcome: 'completed',
});
const evidence = (names: Record<string, string[]>, toDestinations: string[] = []): OldExportEvidence => ({
  destinationReceipts: async () => new Set(toDestinations),
  fileNames: async (_project, receiptId) => names[receiptId] ?? [],
});

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

describe('a project’s own export settings', () => {
  it('starts another project from the plain settings, never from the ones used last', () => {
    writeProjectExportSettings('birch', birch);
    expect(startingExportSettings('birch')).toMatchObject({ customPrefix: 'BIRCH', fileCopyright: '(c) Birch' });
    expect(startingExportSettings('elm')).toEqual(DEFAULT_BATCH_EXPORT_SETTINGS);
    expect(readProjectExportSettings('elm')).toBeNull();
  });

  it('never remembers Replace, and leaves what a newer version stored', () => {
    writeProjectExportSettings('birch', { ...birch, conflictPolicy: 'replace' });
    expect(readProjectExportSettings('birch')?.conflictPolicy).toBeUndefined();
    const newer = '{"v":2,"settings":{"format":"heic"}}';
    localStorage.setItem(`${PROJECT_EXPORT_SETTINGS_KEY_PREFIX}elm`, newer);
    writeProjectExportSettings('elm', birch);
    expect(localStorage.getItem(`${PROJECT_EXPORT_SETTINGS_KEY_PREFIX}elm`)).toBe(newer);
    expect(readProjectExportSettings('elm')).toBeNull();
  });
});

describe('the settings from before, one set for the whole device', () => {
  beforeEach(() => { localStorage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, JSON.stringify(birch)); });

  it('go to the project that used them last, past an export to destinations, and to no other', async () => {
    exported('birch', 10); exported('dune', 20);
    await settleOldExportSettings(evidence({ 'birch-10': ['BIRCH_001.jpg'], 'dune-20': ['dune-IMG_1.jpg'] }, ['dune-20']));
    expect(readProjectExportSettings('birch')).toMatchObject({ customPrefix: 'BIRCH' });
    expect(readProjectExportSettings('dune')).toBeNull();
    // The old value stays for an older window beside this one.
    expect(localStorage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY)).toBe(JSON.stringify(birch));
  });

  it.each([
    ['the last export wrote other names', { 'elm-30': ['ELM_001.jpg'] }, 60],
    ['its names are not known', {}, 60],
    ['nothing of it was written', { 'elm-30': [] }, 0],
  ])('go to nobody when %s', async (_why, names, requested) => {
    exported('birch', 10); exported('elm', 30, requested);
    await settleOldExportSettings(evidence({ 'birch-10': ['BIRCH_001.jpg'], ...names }));
    expect(readProjectExportSettings('elm')).toBeNull();
    expect(readProjectExportSettings('birch')).toBeNull();
  });

  it('are looked for once, and never replace what the project chose since', async () => {
    exported('birch', 10);
    writeProjectExportSettings('birch', { ...birch, customPrefix: 'NEW' });
    await settleOldExportSettings(evidence({ 'birch-10': ['BIRCH_001.jpg'] }));
    expect(readProjectExportSettings('birch')?.customPrefix).toBe('NEW');
    localStorage.removeItem(`${PROJECT_EXPORT_SETTINGS_KEY_PREFIX}birch`);
    await settleOldExportSettings(evidence({ 'birch-10': ['BIRCH_001.jpg'] }));
    expect(readProjectExportSettings('birch')).toBeNull();
  });
});
