import { describe, expect, it } from 'vitest';

import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  LOOK_EXPORT_CARRY_FIELDS,
  MAX_BATCH_EXPORT_FILE_AUTHOR_LENGTH,
  MAX_BATCH_EXPORT_FILE_COPYRIGHT_LENGTH,
  lookBatchExportSettings,
  normalizeBatchExportSettings,
  readRememberedBatchExportSettings,
  rememberLookExportChoices,
  writeRememberedBatchExportSettings,
  type BatchExportSettings,
} from './batchExportSettings';

/** main's rememberLookExportChoices before Author/Copyright were carried; the oracle for records without the two keys. */
function mainRememberLookExportChoices(draft: BatchExportSettings, previous: BatchExportSettings): BatchExportSettings {
  const {
    namingPattern, customPrefix, customSuffix, nameTemplate, includeExportListCsv, includeExportAuditCsv,
    altTextTemplate,
  } = normalizeBatchExportSettings(draft);
  const {
    customSuffix: _suffix, nameTemplate: _template, includeExportListCsv: _csv, includeExportAuditCsv: _audit,
    altTextTemplate: _altText,
    ...previousWithoutOptionalChoices
  } = previous;
  return {
    ...previousWithoutOptionalChoices,
    namingPattern,
    customPrefix,
    ...(customSuffix ? { customSuffix } : {}),
    ...(nameTemplate ? { nameTemplate } : {}),
    ...(includeExportListCsv ? { includeExportListCsv } : {}),
    ...(includeExportAuditCsv ? { includeExportAuditCsv } : {}),
    ...(altTextTemplate ? { altTextTemplate } : {}),
  };
}

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null,
    removeItem: key => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
  };
}

/** The dialog's Look submit: remember the Look choices over what is stored, then store the result. */
function submitLookExport(draft: BatchExportSettings, storage: Storage): void {
  writeRememberedBatchExportSettings(rememberLookExportChoices(draft, readRememberedBatchExportSettings(storage)), storage);
}

const lookDraft = (extra: Partial<BatchExportSettings>): BatchExportSettings =>
  ({ ...lookBatchExportSettings(false, DEFAULT_BATCH_EXPORT_SETTINGS), ...extra });

describe('Look exports carry the remembered Author and Copyright', () => {
  it('lists both fields in the carry list', () => {
    expect(LOOK_EXPORT_CARRY_FIELDS).toContain('fileAuthor');
    expect(LOOK_EXPORT_CARRY_FIELDS).toContain('fileCopyright');
  });

  it('remembers a typed Author and Copyright and pre-fills the next Look export with them', () => {
    const storage = memoryStorage();
    submitLookExport(lookDraft({ fileAuthor: 'A. Person', fileCopyright: '(c) 2026 Shop' }), storage);
    const stored = JSON.parse(storage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY) ?? '{}') as BatchExportSettings;
    expect(stored.fileAuthor).toBe('A. Person');
    expect(stored.fileCopyright).toBe('(c) 2026 Shop');
    const next = lookBatchExportSettings(false, readRememberedBatchExportSettings(storage));
    expect(next.fileAuthor).toBe('A. Person');
    expect(next.fileCopyright).toBe('(c) 2026 Shop');
    // Size and format still follow the Look, not the remembered ordinary export.
    expect(next.format).toBe('jpeg');
    expect(next.longEdgePreset).toBe('full');
  });

  it('carries the values typed in an ordinary export into the next Look export', () => {
    const storage = memoryStorage();
    writeRememberedBatchExportSettings({
      ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'webp', longEdgePreset: '2048', fileAuthor: 'A. Person', fileCopyright: '(c) 2026 Shop',
    }, storage);
    const look = lookBatchExportSettings(true, readRememberedBatchExportSettings(storage));
    expect(look).toMatchObject({ format: 'png', longEdgePreset: 'full', fileAuthor: 'A. Person', fileCopyright: '(c) 2026 Shop' });
  });

  it('drops a remembered Author when the Look draft empties it, keeping the Copyright', () => {
    const storage = memoryStorage();
    writeRememberedBatchExportSettings({ ...DEFAULT_BATCH_EXPORT_SETTINGS, fileAuthor: 'A. Person', fileCopyright: '(c) 2026 Shop' }, storage);
    const prefilled = lookBatchExportSettings(false, readRememberedBatchExportSettings(storage));
    submitLookExport({ ...prefilled, fileAuthor: '   ' }, storage);
    const stored = JSON.parse(storage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY) ?? '{}') as BatchExportSettings;
    expect('fileAuthor' in stored).toBe(false);
    expect(stored.fileCopyright).toBe('(c) 2026 Shop');
    submitLookExport({ ...prefilled, fileAuthor: undefined, fileCopyright: '' }, storage);
    const cleared = JSON.parse(storage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY) ?? '{}') as BatchExportSettings;
    expect('fileAuthor' in cleared || 'fileCopyright' in cleared).toBe(false);
  });

  it('normalises over-long and control-character values as normalizeBatchExportSettings does', () => {
    const longAuthor = `  A.\u0000 Person ${'x'.repeat(MAX_BATCH_EXPORT_FILE_AUTHOR_LENGTH + 40)}`;
    const longCopyright = `(c)\n2026 ${'y'.repeat(MAX_BATCH_EXPORT_FILE_COPYRIGHT_LENGTH + 40)}`;
    const draft = lookDraft({ fileAuthor: longAuthor, fileCopyright: longCopyright });
    const result = rememberLookExportChoices(draft, DEFAULT_BATCH_EXPORT_SETTINGS);
    const expected = normalizeBatchExportSettings(draft);
    expect(result.fileAuthor).toBe(expected.fileAuthor);
    expect(result.fileCopyright).toBe(expected.fileCopyright);
    expect(Array.from(result.fileAuthor ?? '')).toHaveLength(MAX_BATCH_EXPORT_FILE_AUTHOR_LENGTH);
    expect(Array.from(result.fileCopyright ?? '')).toHaveLength(MAX_BATCH_EXPORT_FILE_COPYRIGHT_LENGTH);
    expect(result.fileAuthor?.startsWith('A. Person')).toBe(true);
  });

  it('round-trips a record from main (no Author/Copyright keys) byte-identically', () => {
    const records: unknown[] = [
      { ...DEFAULT_BATCH_EXPORT_SETTINGS },
      { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'webp', longEdgePreset: 'custom', customLongEdgePx: 1500, quality: 80,
        namingPattern: 'template', nameTemplate: '{sku}-{seq:2}', customSuffix: 'web', includeExportListCsv: true,
        includeExportAuditCsv: true, altTextTemplate: '{title}', background: 'white', conflictPolicy: 'skip', maxFileKb: 300,
        folderTemplate: '{sku}', sourceChoice: 'originals' },
      { format: 'png', namingPattern: 'prefix-seq', customPrefix: 'shop' },
    ];
    for (const record of records) {
      const storage = memoryStorage();
      storage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, JSON.stringify(record));
      const read = readRememberedBatchExportSettings(storage);
      expect(JSON.stringify(writeRememberedBatchExportSettings(read, memoryStorage())))
        .toBe(JSON.stringify(normalizeBatchExportSettings(record)));
      for (const draft of [read, lookDraft({}), lookDraft({ customSuffix: 'x', includeExportListCsv: true })]) {
        const viaNew = rememberLookExportChoices(draft, read);
        const viaMain = mainRememberLookExportChoices(draft, read);
        expect(JSON.stringify(viaNew)).toBe(JSON.stringify(viaMain));
        const newStorage = memoryStorage();
        const mainStorage = memoryStorage();
        writeRememberedBatchExportSettings(viaNew, newStorage);
        writeRememberedBatchExportSettings(viaMain, mainStorage);
        expect(newStorage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY)).toBe(mainStorage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY));
      }
      expect(JSON.stringify(lookBatchExportSettings(false, read)))
        .toBe(JSON.stringify(mainRememberLookExportChoices(read, {
          ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'jpeg', longEdgePreset: 'full', quality: 90, sourceChoice: 'edited',
        })));
    }
  });

  it('changes only the two new fields relative to main when the record has them', () => {
    const previous: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'webp', customSuffix: 'old' };
    const draft = lookDraft({ customSuffix: 'new', fileAuthor: 'A. Person', fileCopyright: '(c) 2026 Shop' });
    const viaNew = rememberLookExportChoices(draft, previous);
    const viaMain = mainRememberLookExportChoices(draft, previous);
    expect(viaNew).toStrictEqual({ ...viaMain, fileAuthor: 'A. Person', fileCopyright: '(c) 2026 Shop' });
  });
});
