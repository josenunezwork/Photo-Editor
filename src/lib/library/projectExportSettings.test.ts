import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BATCH_EXPORT_SETTINGS_STORAGE_KEY, DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportSettings } from './batchExportSettings';
import {
  lastUsedExport, PROJECT_EXPORT_SETTINGS_KEY_PREFIX, readProjectExportSettings, startingExportSettings, writeProjectExportSettings,
} from './projectExportSettings';

const birch: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'prefix-seq', customPrefix: 'BIRCH', fileCopyright: '(c) Birch' };

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

describe('a project’s own export settings', () => {
  it('starts another project from the plain settings, never from the ones used last', () => {
    writeProjectExportSettings('birch', { settings: birch });
    expect(startingExportSettings('birch')).toMatchObject({ customPrefix: 'BIRCH', fileCopyright: '(c) Birch' });
    expect(startingExportSettings('elm')).toEqual(DEFAULT_BATCH_EXPORT_SETTINGS);
    expect(readProjectExportSettings('elm')).toBeNull();
  });

  it('never remembers Replace, and leaves what a newer version stored', () => {
    writeProjectExportSettings('birch', { settings: { ...birch, conflictPolicy: 'replace' } });
    expect(readProjectExportSettings('birch')?.conflictPolicy).toBeUndefined();
    const newer = '{"v":2,"settings":{"format":"heic"}}';
    localStorage.setItem(`${PROJECT_EXPORT_SETTINGS_KEY_PREFIX}elm`, newer);
    writeProjectExportSettings('elm', { settings: birch });
    expect(localStorage.getItem(`${PROJECT_EXPORT_SETTINGS_KEY_PREFIX}elm`)).toBe(newer);
    expect(readProjectExportSettings('elm')).toBeNull();
  });
});

describe('what another project went out with', () => {
  it('is offered with its newest owner, and only to a project without settings of its own', () => {
    vi.useFakeTimers({ now: 10 });
    writeProjectExportSettings('birch', { settings: birch });
    vi.setSystemTime(20);
    writeProjectExportSettings('elm', { settings: { ...birch, customPrefix: 'ELM' } });
    vi.useRealTimers();
    expect(lastUsedExport('dune', ['birch', 'elm', 'dune'])).toMatchObject({ projectId: 'elm', settings: { customPrefix: 'ELM' } });
    // A deleted project is not in the list, so it is not offered.
    expect(lastUsedExport('dune', ['birch', 'dune'])).toMatchObject({ projectId: 'birch' });
    expect(lastUsedExport('birch', ['birch', 'elm'])).toBeNull();
    // A newer plain export has nothing to offer and hides nobody's.
    writeProjectExportSettings('fern', { settings: DEFAULT_BATCH_EXPORT_SETTINGS });
    expect(lastUsedExport('dune', ['birch', 'elm', 'fern'])).toMatchObject({ projectId: 'elm' });
  });

  it('of the one set all projects shared before, no project gets anything by itself, and the offer names no owner', () => {
    localStorage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, JSON.stringify(birch));
    expect(readProjectExportSettings('elm')).toBeNull();
    expect(startingExportSettings('elm')).toEqual(DEFAULT_BATCH_EXPORT_SETTINGS);
    expect(lastUsedExport('elm', ['elm'])).toMatchObject({ projectId: null, settings: { fileCopyright: '(c) Birch' } });
  });
});
