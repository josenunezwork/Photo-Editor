import { describe, expect, it, vi } from 'vitest';

import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  LOOK_EXPORT_CARRY_FIELDS,
  batchExportConflictPolicy,
  isTransparentLookBackground,
  lookBatchExportSettings,
  normalizeBatchExportSettings,
  quoteCsvCell,
  readRememberedBatchExportSettings,
  rememberLookExportChoices,
  resolveBatchExportLongEdgePx,
  serializeBatchExportListCsv,
  writeRememberedBatchExportSettings,
  type BatchExportSettings, parseAltTextTemplate, renderBatchExportAltText, type BatchExportListRow, MAX_BATCH_EXPORT_FILE_AUTHOR_LENGTH, MAX_BATCH_EXPORT_FILE_COPYRIGHT_LENGTH,
} from './batchExportSettings';
import { planConfiguredBatchExportNames, type BatchExportNamingPlan } from './batchExportNamePlanner';
import { lastWrittenNamesOf } from './exportRecord/exportChanged';
import {
  addBatchExportPreset, applyPresetToDraft, readBatchExportPresets, writeBatchExportPresets,
} from './batchExportPresets';
import {
  runControlledProjectExport, type BatchExportPlanEntry, type NamedExportSubject, type ProjectExportDeps,
} from './batchExport';
import type { LibraryDocumentRef } from './types';
import { parseNameTemplate } from './batchExportNameTemplate';

/** An export nobody stops or edits underneath: every handoff stays current. */
const runProjectExport = async (documents: readonly LibraryDocumentRef[], deps: ProjectExportDeps) =>
  (await runControlledProjectExport(documents, deps, {
    current: () => true, sourceCurrent: () => true, sourceChangedReason: 'changed', progress: () => {},
  })).summary;

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('export audit settings', () => {
  it('keeps audit off for legacy, malformed and corrupt settings', () => {
    const storage = memoryStorage();
    expect(DEFAULT_BATCH_EXPORT_SETTINGS.includeExportAuditCsv).toBeUndefined();
    for (const value of [undefined, false, 'true', 1]) {
      storage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, JSON.stringify({
        includeExportListCsv: true, includeExportAuditCsv: value,
      }));
      const settings = readRememberedBatchExportSettings(storage);
      expect(settings.includeExportListCsv).toBe(true);
      expect(settings.includeExportAuditCsv).toBeUndefined();
    }
    storage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, '{');
    expect(readRememberedBatchExportSettings(storage).includeExportAuditCsv).toBeUndefined();
  });

  it('round trips the audit opt-in and carries it through a Look export', () => {
    const storage = memoryStorage();
    const draft = { ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportAuditCsv: true };
    writeRememberedBatchExportSettings(draft, storage);
    expect(readRememberedBatchExportSettings(storage)).toEqual(draft);
    expect(normalizeBatchExportSettings(draft)).toEqual(draft);
    expect(lookBatchExportSettings(false, draft).includeExportAuditCsv).toBe(true);
    expect(rememberLookExportChoices(draft, DEFAULT_BATCH_EXPORT_SETTINGS)).toEqual(draft);
    expect(rememberLookExportChoices(DEFAULT_BATCH_EXPORT_SETTINGS, draft)).toEqual(DEFAULT_BATCH_EXPORT_SETTINGS);
    writeRememberedBatchExportSettings({ ...draft, includeExportAuditCsv: false }, storage);
    expect(readRememberedBatchExportSettings(storage)).toEqual(DEFAULT_BATCH_EXPORT_SETTINGS);
  });

  it('shares the existing list quoting contract for formulas and multiline text', () => {
    const fileName = ' =HYPERLINK("x,y")\nnext';
    expect(quoteCsvCell(fileName)).toBe(`"'${fileName.replaceAll('"', '""')}"`);
    expect(serializeBatchExportListCsv([{ fileName, sku: '', width: 1, height: 1 }]))
      .toContain(`\r\n${quoteCsvCell(fileName)},"","1","1","1x1"\r\n`);
  });
});

describe('catalogue naming context', () => {
  const planWithContext: (
    subjects: readonly NamedExportSubject[],
    projectName: string,
    settings: BatchExportSettings,
    previous?: BatchExportNamingPlan,
    context?: readonly NamedExportSubject[],
  ) => BatchExportPlanEntry[] = planConfiguredBatchExportNames;
  const jpeg = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'jpeg' } as const;
  const skuSettings = { ...jpeg, namingPattern: 'sku' } as const;
  const collisionSubjects = Object.freeze([
    Object.freeze({ id: 'x-first', title: 'door.jpg', product: Object.freeze({ sku: 'X', imagePosition: 1 }) }),
    Object.freeze({ id: 'x-second', title: 'door.jpg', product: Object.freeze({ sku: 'X', imagePosition: 2 }) }),
    Object.freeze({ id: 'real-x-dash-2', title: 'dash.jpg', product: Object.freeze({ sku: 'X-2' }) }),
    Object.freeze({ id: 'real-x-under-2', title: 'underscore.jpg', product: Object.freeze({ sku: 'X_2' }) }),
    Object.freeze({ id: 'reserved-device', title: 'Device', product: Object.freeze({ sku: 'CON' }) }),
  ]);

  it('keeps view-seven SKU names when only three catalogue photos are exported', () => {
    const context = ['041', '042'].flatMap(code => Array.from({ length: 7 }, (_, index) => {
      const imagePosition = index + 1;
      return {
        id: `${code}-${imagePosition}`,
        title: `photo-${code}-${imagePosition}.jpg`,
        product: { sku: `SKU-${code}`, imagePosition },
      };
    }));
    const unmatched = { id: 'unmatched', title: 'unmatched.jpg' };

    expect(planWithContext([context[6]!, context[13]!, unmatched], 'Catalogue', skuSettings, undefined, [...context, unmatched])).toEqual([
      { id: '041-7', title: 'photo-041-7.jpg', fileName: 'SKU-041_7.jpg' },
      { id: '042-7', title: 'photo-042-7.jpg', fileName: 'SKU-042_7.jpg' },
      { ...unmatched, fileName: 'unmatched.jpg' },
    ]);
  });

  it('reserves an absent real SKU before naming a selected duplicate', () => {
    expect(planWithContext([collisionSubjects[1]!], 'Catalogue', skuSettings, undefined, collisionSubjects)[0]?.fileName)
      .toBe('X_3.jpg');
  });

  it.each([
    ['title', 'door (2).jpg'],
    ['prefix-title', 'shop_door (2).jpg'],
  ] as const)('keeps the second title collision with %s naming', (namingPattern, expectedName) => {
    const settings = { ...jpeg, namingPattern, customPrefix: 'shop' };
    expect(planWithContext([collisionSubjects[1]!], 'Catalogue', settings, undefined, collisionSubjects)[0]?.fileName)
      .toBe(expectedName);
  });

  it('preserves existing plans when context equals subjects or is omitted', () => {
    const patterns = ['sku', 'title', 'prefix-title', 'project-seq', 'title-seq', 'prefix-seq'] as const;
    for (const namingPattern of patterns) {
      for (const format of ['jpeg', 'png', 'webp'] as const) {
        const settings = { ...jpeg, format, namingPattern, customPrefix: 'shop', customSuffix: 'web' };
        const existingNames = planConfiguredBatchExportNames(collisionSubjects, 'Catalogue', settings);
        expect(planWithContext(collisionSubjects, 'Catalogue', settings)).toEqual(existingNames);
        expect(planWithContext(collisionSubjects, 'Catalogue', settings, undefined, collisionSubjects)).toEqual(existingNames);
      }
    }
  });

  it.each([
    ['project-seq', ['Catalogue_001.jpg', 'Catalogue_002.jpg', 'Catalogue_003.jpg']],
    ['title-seq', ['door_001.jpg', 'door_002.jpg', 'dash_003.jpg']],
    ['prefix-seq', ['shop_001.jpg', 'shop_002.jpg', 'shop_003.jpg']],
  ] as const)('keeps %s numbering local to the included subjects', (namingPattern, expectedNames) => {
    const subjects = collisionSubjects.slice(0, 3);
    const earlierPhotos = Array.from({ length: 1000 }, (_, index) => ({ id: `other-${index}`, title: 'Other' }));
    const settings = { ...jpeg, namingPattern, customPrefix: 'shop' };
    expect(planWithContext(subjects, 'Catalogue', settings, undefined, [...earlierPhotos, ...subjects]).map(entry => entry.fileName))
      .toEqual(expectedNames);
  });

  it.each(['prefix-title', 'prefix-seq'] as const)('uses a compatible complete %s resume before catalogue projection', namingPattern => {
    const settings = { ...jpeg, namingPattern, customPrefix: 'shop' };
    const subjects = [collisionSubjects[1]!, collisionSubjects[2]!];
    const names = subjects.map(({ id }) => ({ id, title: 'Saved title', fileName: `saved-${id}.jpg` }));
    const previous = { settings, names: [...names].reverse() };
    expect(planWithContext(subjects, 'Catalogue', settings, previous, collisionSubjects)).toEqual(
      names.map((entry, index) => ({ ...entry, title: subjects[index]!.title })),
    );
    for (const changedSettings of [
      { ...settings, format: 'png' as const },
      { ...settings, customPrefix: 'new' },
      { ...settings, customSuffix: 'web' },
    ]) {
      expect(planWithContext(subjects, 'Catalogue', changedSettings, previous, collisionSubjects)).toEqual(
        planWithContext(subjects, 'Catalogue', changedSettings, undefined, collisionSubjects),
      );
    }
    expect(planWithContext(subjects, 'Catalogue', settings, { settings, names: names.slice(0, 1) }, collisionSubjects)
      .map(entry => entry.fileName)).toEqual(namingPattern === 'prefix-title'
      ? ['shop_door (2).jpg', 'shop_dash.jpg']
      : ['shop_001.jpg', 'shop_002.jpg']);
  });

  it('appends missing subjects in subject order and uses captured metadata by ID', () => {
    const captured = Object.freeze({ id: 'first', title: 'door.jpg' });
    const first = Object.freeze({ ...captured, title: 'Renamed.jpg' });
    const second = Object.freeze({ id: 'second', title: 'door.jpg' });
    const third = Object.freeze({ id: 'third', title: 'door.jpg' });
    const context = Object.freeze([captured]);
    const subjects = Object.freeze([third, first, second]);
    const expected = [
      { ...third, fileName: 'door (2).jpg' },
      { ...first, fileName: 'door.jpg' },
      { ...second, fileName: 'door (3).jpg' },
    ];
    expect(planWithContext(subjects, 'Catalogue', jpeg, undefined, context)).toEqual(expected);
    expect(planWithContext(subjects, 'Catalogue', jpeg, undefined, context)).toEqual(expected);
    expect(planWithContext(subjects, 'Catalogue', jpeg, undefined, [])).toEqual(
      planConfiguredBatchExportNames(subjects, 'Catalogue', jpeg),
    );
    expect(planWithContext([], 'Catalogue', jpeg, undefined, context)).toEqual([]);
  });

  it('leaves missing positions empty in full and subset exports', () => {
    const second = collisionSubjects[1]!;
    const fourth = { id: 'fourth', title: 'rear.jpg', product: { sku: 'X', imagePosition: 4 } };
    const unpositioned = { id: 'extra', title: 'extra.jpg', product: { sku: 'X' } };
    const unmatched = { id: 'unmatched-x', title: 'X.jpg' };
    const subjects = [second, unpositioned, fourth, unmatched];
    expect(planWithContext(subjects, 'Catalogue', skuSettings).map(entry => entry.fileName))
      .toEqual(['X_2.jpg', 'X_5.jpg', 'X_4.jpg', 'X_6.jpg']);
    expect(planWithContext([fourth, second], 'Catalogue', skuSettings, undefined, subjects).map(entry => entry.fileName))
      .toEqual(['X_4.jpg', 'X_2.jpg']);
    expect(planWithContext([fourth], 'Catalogue', skuSettings).map(entry => entry.fileName)).toEqual(['X_4.jpg']);
  });

  it('keeps sparse positions reserved when a real SKU or repeated position collides', () => {
    const second = collisionSubjects[1]!;
    const repeat = { ...second, id: 'repeat' };
    const fourth = { id: 'fourth', title: 'rear.jpg', product: { sku: 'X', imagePosition: 4 } };
    const realSku = collisionSubjects[3]!;
    expect(planWithContext([second, repeat, realSku, fourth], 'Catalogue', skuSettings).map(entry => entry.fileName))
      .toEqual(['X_5.jpg', 'X_6.jpg', 'X_2.jpg', 'X_4.jpg']);
  });

  it('retains a saved SKU name when resuming an export already in progress', () => {
    const second = collisionSubjects[1]!;
    const previous = { settings: skuSettings, names: [{ id: second.id, title: second.title, fileName: 'X.jpg' }] };
    expect(planWithContext([second], 'Catalogue', skuSettings, previous)).toEqual(previous.names);
    expect(planWithContext([second], 'Catalogue', { ...skuSettings, format: 'png' }, previous)[0]?.fileName).toBe('X_2.png');
  });

  it.each([
    ['jpeg', '', '.jpg'],
    ['png', 'web', '_web.png'],
    ['webp', 'web', '_web.webp'],
  ] as const)('preserves exact complete-position filenames for %s exports', (format, customSuffix, ending) => {
    const subjects = [
      { id: 'fourth', title: 'rear.jpg', product: { sku: 'X', imagePosition: 4 } },
      collisionSubjects[0]!,
      collisionSubjects[1]!,
      { id: 'third', title: 'detail.jpg', product: { sku: 'X', imagePosition: 3 } },
      collisionSubjects[3]!,
      collisionSubjects[4]!,
    ];
    const settings = { ...skuSettings, format, customSuffix };
    expect(planWithContext(subjects, 'Catalogue', settings).map(entry => entry.fileName))
      .toEqual(['X_5', 'X', 'X_3', 'X_4', 'X_2', 'CON_'].map(stem => stem + ending));
    expect(planWithContext(subjects.slice(0, 4), 'Catalogue', settings).map(entry => entry.fileName))
      .toEqual(['X_4', 'X', 'X_2', 'X_3'].map(stem => stem + ending));
  });
});

describe('batchExportSettings', () => {
  it('keeps original sequence numbers and collision suffixes when planning the remaining photos', () => {
    const subjects = ['first', 'next', 'last'].map(id => ({ id, title: 'Photo' }));
    for (const namingPattern of ['title', 'project-seq'] as const) {
      const settings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern };
      const names = planConfiguredBatchExportNames(subjects, 'Catalogue', settings);
      expect(planConfiguredBatchExportNames(subjects.slice(1), 'Catalogue', settings, { settings, names })).toEqual(names.slice(1));
    }
  });

  it('remembers an explicit background and adds a suffix after a filename sequence', () => {
    const storage = memoryStorage();
    const settings = writeRememberedBatchExportSettings({
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      format: 'png', namingPattern: 'title-seq', customPrefix: 'ignored', customSuffix: 'listing', background: 'black',
    }, storage);
    expect(readRememberedBatchExportSettings(storage)).toMatchObject({ background: 'black', customSuffix: 'listing' });
    expect(planConfiguredBatchExportNames([{ id: '1', title: 'SKU-61362GY-A.png' }], 'Shop', settings)[0]?.fileName)
      .toBe('SKU-61362GY-A_001_listing.png');
    expect(planConfiguredBatchExportNames([{ id: '1', title: 'Photo', product: { sku: '61362GY-A' } }], 'Shop', {
      ...settings, namingPattern: 'sku', customSuffix: 'web/v2.1',
    })[0]?.fileName).toBe('61362GY-A_web_v2.1.png');
  });

  it('persists and restores remembered format, size, quality, and naming choices', () => {
    const storage = memoryStorage();
    expect(readRememberedBatchExportSettings(storage)).toEqual(DEFAULT_BATCH_EXPORT_SETTINGS);

    const chosen: BatchExportSettings = {
      format: 'webp',
      longEdgePreset: '2048',
      customLongEdgePx: 1800,
      quality: 84,
      namingPattern: 'prefix-seq',
      customPrefix: 'spring-lookbook',
      sourceChoice: 'originals',
    };
    writeRememberedBatchExportSettings(chosen, storage);
    expect(storage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY)).toBeTruthy();
    expect(readRememberedBatchExportSettings(storage)).toEqual({
      ...chosen,
    });
    expect(resolveBatchExportLongEdgePx(chosen)).toBe(2048);
  });

  it('falls back safely when persisted JSON is corrupt or out of bounds', () => {
    const storage = memoryStorage();
    storage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, '{bad-json');
    expect(readRememberedBatchExportSettings(storage)).toEqual(DEFAULT_BATCH_EXPORT_SETTINGS);

    storage.setItem(
      BATCH_EXPORT_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        format: 'unknown',
        longEdgePreset: 'custom',
        customLongEdgePx: 999999,
        quality: -5,
        namingPattern: 'title',
      }),
    );
    const normalized = readRememberedBatchExportSettings(storage);
    expect(normalized.format).toBe('jpeg');
    expect(resolveBatchExportLongEdgePx(normalized)).toBe(16_384);
    expect(normalized.quality).toBe(10);
  });

  it('plans unique filenames across naming patterns and honors planFileNames in the export run', async () => {
    const subjects = [
      { id: '1', title: 'studio-sample-card.png' },
      { id: '2', title: 'Studio Sample Card.jpg' },
    ];
    expect(
      planConfiguredBatchExportNames(subjects, 'Spring Catalogue', {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        format: 'jpeg',
        namingPattern: 'project-seq',
      }).map((entry) => entry.fileName),
    ).toEqual(['Spring Catalogue_001.jpg', 'Spring Catalogue_002.jpg']);

    expect(
      planConfiguredBatchExportNames(subjects, 'Spring Catalogue', {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        format: 'png',
        namingPattern: 'prefix-title',
        customPrefix: 'shop',
      }).map((entry) => entry.fileName),
    ).toEqual([
      'shop_studio-sample-card.png',
      'shop_Studio Sample Card.png',
    ]);

    const downloaded: string[] = [];
    const docs: LibraryDocumentRef[] = subjects.map((subject, idx) => ({
      id: subject.id,
      title: subject.title,
      width: 100,
      height: 100,
      layerCount: 1,
      thumbnail: null,
      addedAt: idx,
      source: { kind: 'handle', handle: {} as FileSystemFileHandle },
    }));
    await runProjectExport(docs, {
      planFileNames: (items) =>
        planConfiguredBatchExportNames(items, 'Spring Catalogue', {
          ...DEFAULT_BATCH_EXPORT_SETTINGS,
          format: 'jpeg',
          namingPattern: 'title-seq',
        }),
      resolveFile: async (ref) => new File(['bytes'], ref.title, { type: 'image/jpeg' }),
      download: (_file, fileName) => { downloaded.push(fileName); },
    });
    expect(downloaded).toEqual([
      'studio-sample-card_001.jpg',
      'Studio Sample Card_002.jpg',
    ]);
  });

  it('preserves real shop SKU names (hyphens, underscores, dots) in Export Kept Photos naming and changes only filesystem-unsafe characters', () => {
    const shopSubjects = [
      { id: '1', title: '4C-horizontal-mailbox_front-loading.jpg' },
      { id: '2', title: '15-4b-horizontal-mailbox-5-door-high-unit-15-a-doors-14-usable-.jpg' },
      { id: '3', title: '01-61362GY-A_f1.jpg' },
      { id: '4', title: '54-High_School-Double_Std.jpg' },
      { id: '5', title: '2.5-inch-brass-number.jpg' },
      { id: '6', title: 'photo_1_.jpg' },
      { id: '7', title: 'custom/4C:mailbox*front?.jpg' },
    ];
    expect(
      planConfiguredBatchExportNames(shopSubjects, 'Mailboxes', lookBatchExportSettings(false))
        .map((entry) => entry.fileName),
    ).toEqual([
      '4C-horizontal-mailbox_front-loading.jpg',
      '15-4b-horizontal-mailbox-5-door-high-unit-15-a-doors-14-usable-.jpg',
      '01-61362GY-A_f1.jpg',
      '54-High_School-Double_Std.jpg',
      '2.5-inch-brass-number.jpg',
      'photo_1_.jpg',
      'custom_4C_mailbox_front.jpg',
    ]);
  });

  it('reserves every real SKU first, numbers duplicates with _2 / imagePosition without colliding with real SKUs, and suffixes Windows reserved names', () => {
    const subjects = [
      {
        id: 'detail-shot',
        title: '05-vertical-mailbox-detail',
        product: { sku: 'MB-3705D', imagePosition: 4 },
      },
      {
        id: 'hero-shot',
        title: '05-vertical-mailbox-main',
        product: { sku: 'MB-3705D', imagePosition: 1 },
      },
      {
        id: 'extra-shot',
        title: '05-vertical-mailbox-back',
        product: { sku: 'MB-3705D' },
      },
      {
        id: 'unmatched-room',
        title: '67-band-room-1',
      },
    ];

    const planned = planConfiguredBatchExportNames(subjects, 'Mailboxes', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      format: 'jpeg',
      namingPattern: 'sku',
    });

    expect(planned).toEqual([
      { id: 'detail-shot', title: '05-vertical-mailbox-detail', fileName: 'MB-3705D_4.jpg' },
      { id: 'hero-shot', title: '05-vertical-mailbox-main', fileName: 'MB-3705D.jpg' },
      { id: 'extra-shot', title: '05-vertical-mailbox-back', fileName: 'MB-3705D_5.jpg' },
      { id: 'unmatched-room', title: '67-band-room-1', fileName: '67-band-room-1.jpg' },
    ]);

    // Real SKUs X, X-2, and X_2 each keep their own primary name even when X has duplicates.
    const collisionSubjects = [
      { id: 'x-first', title: 'x-front', product: { sku: 'X', imagePosition: 1 } },
      { id: 'x-second', title: 'x-side', product: { sku: 'X', imagePosition: 2 } },
      { id: 'real-x-dash-2', title: 'x-dash-2', product: { sku: 'X-2' } },
      { id: 'real-x-under-2', title: 'x-under-2', product: { sku: 'X_2' } },
    ];
    expect(
      planConfiguredBatchExportNames(collisionSubjects, 'Lockers', {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        format: 'jpeg',
        namingPattern: 'sku',
      }).map((entry) => ({ id: entry.id, fileName: entry.fileName })),
    ).toEqual([
      { id: 'x-first', fileName: 'X.jpg' },
      { id: 'x-second', fileName: 'X_3.jpg' },
      { id: 'real-x-dash-2', fileName: 'X-2.jpg' },
      { id: 'real-x-under-2', fileName: 'X_2.jpg' },
    ]);

    // Windows reserved device names get an underscore suffix.
    const reservedSubjects = ['CON', 'nul', 'PRN', 'AUX', 'COM1', 'COM9', 'LPT1', 'LPT9'].map(
      (code, idx) => ({
        id: `win-${idx.toString()}`,
        title: `photo-${idx.toString()}`,
        product: { sku: code },
      }),
    );
    expect(
      planConfiguredBatchExportNames(reservedSubjects, 'Catalogue', {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        format: 'jpeg',
        namingPattern: 'sku',
      }).map((entry) => entry.fileName),
    ).toEqual([
      'CON_.jpg',
      'nul_.jpg',
      'PRN_.jpg',
      'AUX_.jpg',
      'COM1_.jpg',
      'COM9_.jpg',
      'LPT1_.jpg',
      'LPT9_.jpg',
    ]);

    const storage = memoryStorage();
    writeRememberedBatchExportSettings(
      {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        namingPattern: 'sku',
        includeExportListCsv: true,
      },
      storage,
    );
    expect(readRememberedBatchExportSettings(storage)).toMatchObject({
      namingPattern: 'sku',
      includeExportListCsv: true,
    });

    const csv = serializeBatchExportListCsv([
      { fileName: 'MB-3705D.jpg', sku: 'MB-3705D', width: 1000, height: 1000 },
      { fileName: 'evil.jpg', sku: '=CMD|\' /C calc\'!A0', width: 320, height: 320 },
    ]);
    expect(csv).toBe(
      [
        '"File Name","SKU","Width","Height","Pixel Size"',
        '"MB-3705D.jpg","MB-3705D","1000","1000","1000x1000"',
        '"evil.jpg","\'=CMD|\' /C calc\'!A0","320","320","320x320"',
      ].join('\r\n') + '\r\n',
    );
  });

  it('inherits remembered Look naming and CSV without inheriting rendering settings', () => {
    const storage = memoryStorage();
    const remembered = writeRememberedBatchExportSettings({
      format: 'webp',
      longEdgePreset: '2048',
      customLongEdgePx: 1536,
      quality: 70,
      namingPattern: 'sku',
      customPrefix: 'shop',
      customSuffix: '-web',
      background: 'black',
      sourceChoice: 'originals',
      includeExportListCsv: true,
    }, storage);
    vi.stubGlobal('localStorage', storage);
    try {
      const expected = {
        format: 'jpeg',
        longEdgePreset: 'full',
        customLongEdgePx: 2048,
        quality: 90,
        namingPattern: 'sku',
        customPrefix: 'shop',
        customSuffix: '-web',
        sourceChoice: 'edited',
        includeExportListCsv: true,
      };
      expect(lookBatchExportSettings(false)).toStrictEqual(expected);
      expect(lookBatchExportSettings(true)).toStrictEqual({ ...expected, format: 'png' });
      expect(lookBatchExportSettings(false, DEFAULT_BATCH_EXPORT_SETTINGS)).toStrictEqual(DEFAULT_BATCH_EXPORT_SETTINGS);
      expect(lookBatchExportSettings(true, remembered)).toStrictEqual({ ...expected, format: 'png' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('detects transparent Look backgrounds', () => {
    expect(isTransparentLookBackground('#ffffff')).toBe(false);
    expect(isTransparentLookBackground('#ffffff00')).toBe(true);
    expect(isTransparentLookBackground('transparent')).toBe(true);
  });

  it.each([
    ['absent', null],
    ['corrupt', '{'],
    ['default', JSON.stringify(DEFAULT_BATCH_EXPORT_SETTINGS)],
    ['unavailable', null],
    ['throwing', null],
  ])('keeps the legacy Look object with %s storage', (kind, saved) => {
    const storage = memoryStorage();
    if (saved !== null) storage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, saved);
    if (kind === 'throwing') {
      storage.getItem = () => { throw new DOMException('Storage refused', 'SecurityError'); };
    }
    vi.stubGlobal('localStorage', kind === 'unavailable' ? undefined : storage);
    const defaults = {
      format: 'jpeg',
      longEdgePreset: 'full',
      customLongEdgePx: 2048,
      quality: 90,
      namingPattern: 'title',
      customPrefix: 'catalogue',
      sourceChoice: 'edited',
    };
    try {
      expect(lookBatchExportSettings(false)).toStrictEqual(defaults);
      expect(lookBatchExportSettings(true)).toStrictEqual({ ...defaults, format: 'png' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('replaces exactly the frozen Look carry fields without mutating inputs', () => {
    const previous: BatchExportSettings = Object.freeze({
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      format: 'webp',
      longEdgePreset: 'custom',
      customLongEdgePx: 1536,
      quality: 70,
      background: 'black',
      sourceChoice: 'originals',
    });
    const draft: BatchExportSettings = Object.freeze({
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      format: 'png',
      background: 'white',
      namingPattern: 'template',
      customPrefix: ' shop ',
      customSuffix: ' -web ',
      nameTemplate: ' {sku}-{seq:2} ',
      includeExportListCsv: true,
      includeExportAuditCsv: true,
      altTextTemplate: ' {title} on white ',
      fileAuthor: ' A.  Person ',
      fileCopyright: ' (c) 2026 Shop ',
    });
    const result = rememberLookExportChoices(draft, previous);
    expect(Object.isFrozen(LOOK_EXPORT_CARRY_FIELDS)).toBe(true);
    expect(LOOK_EXPORT_CARRY_FIELDS).toStrictEqual(['namingPattern', 'customPrefix', 'customSuffix', 'nameTemplate', 'includeExportListCsv', 'includeExportAuditCsv', 'altTextTemplate', 'fileAuthor', 'fileCopyright']);
    expect(Object.keys(result).filter(key => result[key as keyof BatchExportSettings] !== previous[key as keyof BatchExportSettings]).sort())
      .toEqual([...LOOK_EXPORT_CARRY_FIELDS].sort());
    expect(result).not.toBe(previous);
    expect(result).toStrictEqual({
      ...previous,
      namingPattern: 'template',
      customPrefix: 'shop',
      customSuffix: '-web',
      nameTemplate: '{sku}-{seq:2}',
      includeExportListCsv: true,
      includeExportAuditCsv: true,
      altTextTemplate: '{title} on white',
      fileAuthor: 'A. Person',
      fileCopyright: '(c) 2026 Shop',
    });
  });

  it('clears remembered Look suffix and CSV when the draft clears them', () => {
    const storage = memoryStorage();
    const ordinary = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'webp', background: 'black' } as const;
    const previous = { ...ordinary, customSuffix: 'listing', includeExportListCsv: true };
    const draft = { ...DEFAULT_BATCH_EXPORT_SETTINGS, customSuffix: '  ', includeExportListCsv: false };
    const result = rememberLookExportChoices(draft, previous);
    expect(result).toStrictEqual(ordinary);
    writeRememberedBatchExportSettings(result, storage);
    expect(readRememberedBatchExportSettings(storage)).toStrictEqual(ordinary);
  });
});

describe('folder conflict policy settings', () => {
  it('admits the three policies and maps unknown values and absence to keep-both', () => {
    expect(batchExportConflictPolicy(normalizeBatchExportSettings({}))).toBe('keep-both');
    for (const value of ['overwrite', 'REPLACE', 1, null, true, {}]) {
      const settings = normalizeBatchExportSettings({ conflictPolicy: value });
      expect(settings.conflictPolicy).toBeUndefined();
      expect(batchExportConflictPolicy(settings)).toBe('keep-both');
    }
    expect(normalizeBatchExportSettings({ conflictPolicy: 'keep-both' })).toEqual(normalizeBatchExportSettings({}));
    expect(normalizeBatchExportSettings({ conflictPolicy: 'skip' }).conflictPolicy).toBe('skip');
    expect(normalizeBatchExportSettings({ conflictPolicy: 'replace' }).conflictPolicy).toBe('replace');
  });

  it('reads an existing record without a policy unchanged', () => {
    const storage = memoryStorage();
    const legacy = JSON.stringify({ format: 'png', quality: 80, namingPattern: 'sku', customPrefix: 'p', sourceChoice: 'edited' });
    storage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, legacy);
    const settings = readRememberedBatchExportSettings(storage);
    expect(settings).not.toHaveProperty('conflictPolicy');
    expect(batchExportConflictPolicy(settings)).toBe('keep-both');
    writeRememberedBatchExportSettings(settings, storage);
    expect(storage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY)).not.toContain('conflictPolicy');
  });

  it('remembers skip but never persists replace, while this export still gets replace', () => {
    const storage = memoryStorage();
    writeRememberedBatchExportSettings({ ...DEFAULT_BATCH_EXPORT_SETTINGS, conflictPolicy: 'skip' }, storage);
    expect(readRememberedBatchExportSettings(storage).conflictPolicy).toBe('skip');

    const forThisExport = writeRememberedBatchExportSettings(
      { ...DEFAULT_BATCH_EXPORT_SETTINGS, quality: 75, conflictPolicy: 'replace' },
      storage,
    );
    expect(forThisExport.conflictPolicy).toBe('replace');
    const stored = storage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY) ?? '';
    expect(stored).not.toContain('replace');
    expect(JSON.parse(stored)).toMatchObject({ quality: 75 });
    expect(batchExportConflictPolicy(readRememberedBatchExportSettings(storage))).toBe('keep-both');
  });

  it('does not restore replace from a record that holds it', () => {
    const storage = memoryStorage();
    storage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, JSON.stringify({ conflictPolicy: 'replace', quality: 70 }));
    const settings = readRememberedBatchExportSettings(storage);
    expect(batchExportConflictPolicy(settings)).toBe('keep-both');
    expect(settings.quality).toBe(70);
  });
});

describe('custom name template settings', () => {
  it('reads a record main writes today unchanged', () => {
    const storage = memoryStorage();
    // The shape main stores: no nameTemplate, one of the six patterns.
    const mainRecord = {
      format: 'webp', longEdgePreset: '1600', customLongEdgePx: 2048, quality: 80, namingPattern: 'prefix-seq',
      customPrefix: 'shop', sourceChoice: 'edited', customSuffix: 'web', includeExportListCsv: true,
    };
    storage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, JSON.stringify(mainRecord));
    expect(readRememberedBatchExportSettings(storage)).toStrictEqual(mainRecord);
  });

  it('keeps a valid trimmed template and the template pattern', () => {
    expect(normalizeBatchExportSettings({ namingPattern: 'template', nameTemplate: '  {sku}-{seq:2}-1600 ' }))
      .toMatchObject({ namingPattern: 'template', nameTemplate: '{sku}-{seq:2}-1600' });
  });

  it.each([
    ['absent', undefined],
    ['empty', '   '],
    ['unknown token', '{colour}'],
    ['unclosed brace', '{sku'],
    ['over-long', `{sku}${'x'.repeat(120)}`],
    ['not a string', 42],
  ])('falls back to the default pattern for a stored template that is %s, without throwing', (_label, nameTemplate) => {
    const settings = normalizeBatchExportSettings({ namingPattern: 'template', nameTemplate });
    expect(settings.namingPattern).toBe(DEFAULT_BATCH_EXPORT_SETTINGS.namingPattern);
    expect(settings).not.toHaveProperty('nameTemplate');
  });

  it('round-trips a template through remembered settings and the Look carry', () => {
    const storage = memoryStorage();
    const draft = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'template', nameTemplate: '{title}_{seq}' } as const;
    writeRememberedBatchExportSettings(draft, storage);
    expect(readRememberedBatchExportSettings(storage)).toStrictEqual(draft);
    const previous = { ...DEFAULT_BATCH_EXPORT_SETTINGS, nameTemplate: '{sku}' };
    expect(rememberLookExportChoices({ ...DEFAULT_BATCH_EXPORT_SETTINGS }, previous)).not.toHaveProperty('nameTemplate');
    expect(rememberLookExportChoices(draft, DEFAULT_BATCH_EXPORT_SETTINGS))
      .toMatchObject({ namingPattern: 'template', nameTemplate: '{title}_{seq}' });
  });

  it('carries the template through a preset', () => {
    const settings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'template', nameTemplate: '{sku}-{seq:2}' } as const;
    const added = addBatchExportPreset([], 'Shop sheet', settings);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const storage = memoryStorage();
    writeBatchExportPresets(added.presets, storage);
    const [read] = readBatchExportPresets(storage);
    expect(read?.settings).toMatchObject({ namingPattern: 'template', nameTemplate: '{sku}-{seq:2}' });
    expect(applyPresetToDraft(DEFAULT_BATCH_EXPORT_SETTINGS, read!)).toMatchObject({ nameTemplate: '{sku}-{seq:2}' });
  });
});

describe('preserveCatalogueSequence for Export Changed', () => {
  const thousand = Array.from({ length: 1000 }, (_, index) => ({
    id: `p-${index + 1}`,
    title: `shot-${index + 1}.png`,
    product: { sku: 'ALL' },
  }));
  const changed = [thousand[41]!, thousand[316]!];

  it('keeps catalogue numbers and 4-digit padding for sequence patterns and {seq} templates', () => {
    const projectSeq: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'project-seq' };
    expect(
      planConfiguredBatchExportNames(changed, 'Summer', projectSeq, undefined, thousand, undefined, { preserveCatalogueSequence: true })
        .map(entry => entry.fileName),
    ).toEqual(['Summer_0042.jpg', 'Summer_0317.jpg']);

    const titleSeq: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'title-seq' };
    expect(
      planConfiguredBatchExportNames(changed, 'Summer', titleSeq, undefined, thousand, undefined, { preserveCatalogueSequence: true })
        .map(entry => entry.fileName),
    ).toEqual(['shot-42_0042.jpg', 'shot-317_0317.jpg']);

    const prefixSeq: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'prefix-seq', customPrefix: 'item' };
    expect(
      planConfiguredBatchExportNames(changed, 'Summer', prefixSeq, undefined, thousand, undefined, { preserveCatalogueSequence: true })
        .map(entry => entry.fileName),
    ).toEqual(['item_0042.jpg', 'item_0317.jpg']);

    const seqTemplate: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'template', nameTemplate: '{project}_{seq}' };
    expect(
      planConfiguredBatchExportNames(changed, 'Summer', seqTemplate, undefined, thousand, undefined, { preserveCatalogueSequence: true })
        .map(entry => entry.fileName),
    ).toEqual(['Summer_0042.jpg', 'Summer_0317.jpg']);
  });

  it('preserves per-subfolder catalogue sequence numbers in foldered presets', () => {
    const folderedSeq: BatchExportSettings = {
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      namingPattern: 'project-seq',
      folderTemplate: '{sku}',
    };
    expect(
      planConfiguredBatchExportNames(changed, 'Summer', folderedSeq, undefined, thousand, undefined, { preserveCatalogueSequence: true })
        .map(entry => entry.fileName),
    ).toEqual(['ALL/Summer_0042.jpg', 'ALL/Summer_0317.jpg']);
  });
});

describe('lastWrittenNames reuse for Export Changed', () => {
  const H = '1'.repeat(64);
  const exportedRow = (seq: number, refId: string, fileName: string, receiptId = 'r-1') => ({
    type: 'exported', seq, at: seq, refId, receiptId, fileName, fileDigest: H, fileByteLength: 100, contentKey: null,
  });
  const subjects = [
    { id: 'p1', title: 'Chair.png', product: { sku: 'SKU-A' } },
    { id: 'p2', title: 'Stool.png', product: { sku: 'SKU-A' } },
    { id: 'p3', title: 'Lamp.png', product: { sku: 'SKU-A' } },
    { id: 'p4', title: 'Table.png', product: { sku: 'SKU-A' } },
    { id: 'p5', title: 'Bench.png', product: { sku: 'SKU-B' } },
  ];
  const projectSeq: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'project-seq' };

  it('reuses each photo’s last written name when an earlier export left held photos out or sort order changed', () => {
    // Export 1 left out held p2, so p3 was written as Summer_002.jpg (not _003) and p4 as Summer_003.jpg.
    const record = lastWrittenNamesOf([
      exportedRow(1, 'p1', 'Summer_001.jpg', 'r-1'),
      exportedRow(2, 'p3', 'Summer_002.jpg', 'r-1'),
      exportedRow(3, 'p4', 'Summer_003.jpg', 'r-1'),
      // Export 2 re-exported p4 only; p3 must still reuse Summer_002.jpg from Export 1.
      exportedRow(4, 'p4', 'Summer_003.jpg', 'r-2'),
    ]);
    // Even with reversed sort order, p3 keeps Summer_002.jpg and p1 keeps Summer_001.jpg.
    const reversed = [...subjects].reverse();
    expect(
      planConfiguredBatchExportNames([subjects[2]!, subjects[0]!], 'Summer', projectSeq, undefined, reversed, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: record,
      }).map(entry => entry.fileName),
    ).toEqual(['Summer_002.jpg', 'Summer_001.jpg']);
  });

  it('assigns new or previously-held photos the next free sequence numbers so Replace never overwrites another photo', () => {
    const record = lastWrittenNamesOf([
      exportedRow(1, 'p1', 'Summer_001.jpg'),
      exportedRow(2, 'p3', 'Summer_002.jpg'),
      exportedRow(3, 'p4', 'Summer_003.jpg'),
    ]);
    // p2 (was held) and p5 (new) must get 004 and 005 — never 002 (owned by p3).
    expect(
      planConfiguredBatchExportNames([subjects[1]!, subjects[2]!, subjects[4]!], 'Summer', projectSeq, undefined, subjects, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: record,
      }).map(entry => entry.fileName),
    ).toEqual(['Summer_004.jpg', 'Summer_002.jpg', 'Summer_005.jpg']);
  });

  it('reuses recorded names per preset size folder and inside subfolder templates', () => {
    const record = lastWrittenNamesOf([
      exportedRow(1, 'p1', 'Large/Summer_001.jpg'),
      exportedRow(2, 'p3', 'Large/Summer_002.jpg'),
      exportedRow(3, 'p4', 'Large/Summer_003.jpg'),
      // Thumb had an earlier failure on p1, so p3 was written as Thumb/Summer_001.webp.
      exportedRow(4, 'p3', 'Thumb/Summer_001.webp'),
      exportedRow(5, 'p4', 'Thumb/Summer_002.webp'),
      exportedRow(6, 'p3', 'Large/SKU-A/Summer_009.jpg'),
    ]);
    const thumbSeq: BatchExportSettings = { ...projectSeq, format: 'webp' };
    expect(
      planConfiguredBatchExportNames([subjects[2]!, subjects[1]!], 'Summer', projectSeq, undefined, subjects, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: record,
        recordFolder: 'Large',
      }).map(entry => entry.fileName),
    ).toEqual(['Summer_002.jpg', 'Summer_004.jpg']);
    expect(
      planConfiguredBatchExportNames([subjects[2]!, subjects[1]!], 'Summer', thumbSeq, undefined, subjects, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: record,
        recordFolder: 'Thumb',
      }).map(entry => entry.fileName),
    ).toEqual(['Summer_001.webp', 'Summer_003.webp']);
    expect(
      planConfiguredBatchExportNames(
        [subjects[2]!],
        'Summer',
        { ...projectSeq, folderTemplate: '{sku}' },
        undefined,
        subjects,
        undefined,
        { preserveCatalogueSequence: true, lastWrittenNames: record, recordFolder: 'Large' },
      ).map(entry => entry.fileName),
    ).toEqual(['SKU-A/Summer_009.jpg']);
  });

  it('reuses matching {seq} templates and keep-both (2) renames, and ignores incompatible formats or patterns', () => {
    const record = lastWrittenNamesOf([
      exportedRow(1, 'p1', 'SKU-A_001.jpg'),
      exportedRow(2, 'p3', 'SKU-A_002.jpg'),
      exportedRow(3, 'p3', 'SKU-A_002 (2).jpg'),
    ]);
    const tpl: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'template', nameTemplate: '{sku}_{seq}' };
    expect(
      planConfiguredBatchExportNames([subjects[2]!, subjects[1]!], 'Summer', tpl, undefined, subjects, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: record,
      }).map(entry => entry.fileName),
    ).toEqual(['SKU-A_002 (2).jpg', 'SKU-A_003.jpg']);
    // Switching to PNG or to photo-title naming does not force the old .jpg / template filename.
    expect(
      planConfiguredBatchExportNames([subjects[2]!], 'Summer', { ...tpl, format: 'png' }, undefined, subjects, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: record,
      }).map(entry => entry.fileName),
    ).toEqual(['SKU-A_003.png']);
    expect(
      planConfiguredBatchExportNames([subjects[2]!], 'Summer', DEFAULT_BATCH_EXPORT_SETTINGS, undefined, subjects, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: record,
      }).map(entry => entry.fileName),
    ).toEqual(['Lamp.jpg']);
  });

  it('never lets an older owner reclaim a file that another photo overwrote more recently', () => {
    const record = lastWrittenNamesOf([
      exportedRow(1, 'p1', 'Summer_001.jpg', 'r-1'),
      exportedRow(2, 'p3', 'Summer_001.jpg', 'r-2'),
    ]);
    expect(
      planConfiguredBatchExportNames([subjects[0]!], 'Summer', projectSeq, undefined, subjects, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: record,
      }).map(entry => entry.fileName),
    ).toEqual(['Summer_002.jpg']);
  });

  it('never reuses or plans onto a name two photos wrote, as an older record keeps the planned name of a keep-both copy', () => {
    // Export 1 numbered the whole catalogue; an older Export Changed numbered p3 from 1 and recorded Summer_001.jpg,
    // while Keep both wrote it beside p1's file. Summer_001.jpg on disk may be p1's, so neither photo takes it.
    const record = lastWrittenNamesOf([
      exportedRow(1, 'p1', 'Summer_001.jpg', 'r-1'),
      exportedRow(2, 'p2', 'Summer_002.jpg', 'r-1'),
      exportedRow(3, 'p3', 'Summer_003.jpg', 'r-1'),
      exportedRow(4, 'p3', 'Summer_001.jpg', 'r-2'),
    ]);
    expect(
      planConfiguredBatchExportNames([subjects[0]!, subjects[2]!], 'Summer', projectSeq, undefined, subjects, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: record,
      }).map(entry => entry.fileName),
    ).toEqual(['Summer_004.jpg', 'Summer_003.jpg']);
  });

  it('keeps duplicate-title names on Export Changed and prevents a new duplicate-title photo from landing on another photo’s file', () => {
    const dupSubjects = [
      { id: 'p1', title: 'Chair.png' },
      { id: 'p2', title: 'Chair.png' },
      { id: 'p3', title: 'Chair.png' },
    ];
    const record = lastWrittenNamesOf([
      exportedRow(1, 'p1', 'Chair.jpg'),
      exportedRow(2, 'p2', 'Chair (2).jpg'),
    ]);
    // Reversed sort order: p2 still keeps Chair (2).jpg rather than clobbering p1's Chair.jpg.
    expect(
      planConfiguredBatchExportNames([dupSubjects[1]!], 'Summer', DEFAULT_BATCH_EXPORT_SETTINGS, undefined, [...dupSubjects].reverse(), undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: record,
      }).map(entry => entry.fileName),
    ).toEqual(['Chair (2).jpg']);
    // New photo p3 (placed first) cannot take p1's Chair.jpg or p2's Chair (2).jpg; it gets Chair (3).jpg.
    expect(
      planConfiguredBatchExportNames([dupSubjects[2]!, dupSubjects[1]!], 'Summer', DEFAULT_BATCH_EXPORT_SETTINGS, undefined, [dupSubjects[2]!, dupSubjects[1]!], undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: record,
      }).map(entry => entry.fileName),
    ).toEqual(['Chair (3).jpg', 'Chair (2).jpg']);
  });

  it('keeps SKU names and prevents a new photo with the same SKU or renamed title from taking another photo’s recorded file', () => {
    const skuSettings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'sku' };
    const skuSubjects = [
      { id: 'p1', title: 'Front.png', product: { sku: 'SKU-A', imagePosition: 1 } },
      { id: 'p2', title: 'Side.png', product: { sku: 'SKU-A', imagePosition: 2 } },
      { id: 'p3', title: 'Detail.png', product: { sku: 'SKU-A', imagePosition: 1 } },
    ];
    const skuRecord = lastWrittenNamesOf([
      exportedRow(1, 'p1', 'SKU-A.jpg'),
      exportedRow(2, 'p2', 'SKU-A_2.jpg'),
    ]);
    // p2 keeps SKU-A_2.jpg; new p3 (even with imagePosition 1 and listed first) never lands on SKU-A.jpg or SKU-A_2.jpg.
    const skuPlanned = planConfiguredBatchExportNames(
      [skuSubjects[2]!, skuSubjects[1]!], 'Summer', skuSettings, undefined, [skuSubjects[2]!, skuSubjects[0]!, skuSubjects[1]!], undefined,
      { preserveCatalogueSequence: true, lastWrittenNames: skuRecord },
    ).map(entry => entry.fileName);
    expect(skuPlanned[1]).toBe('SKU-A_2.jpg');
    expect(['SKU-A.jpg', 'SKU-A_2.jpg']).not.toContain(skuPlanned[0]);

    // p1 was recorded as OldChair.jpg, then p1 was renamed to NewChair.png and p2 was renamed to OldChair.png.
    const renamedRecord = lastWrittenNamesOf([exportedRow(1, 'p1', 'OldChair.jpg')]);
    const renamed = [
      { id: 'p1', title: 'NewChair.png' },
      { id: 'p2', title: 'OldChair.png' },
    ];
    expect(
      planConfiguredBatchExportNames(renamed, 'Summer', DEFAULT_BATCH_EXPORT_SETTINGS, undefined, renamed, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: renamedRecord,
      }).map(entry => entry.fileName),
    ).toEqual(['NewChair.jpg', 'OldChair (2).jpg']);
  });

  it('keeps a removed photo’s recorded sequence name off-limits under title-seq and {title}_{seq} templates', () => {
    const record = lastWrittenNamesOf([
      exportedRow(1, 'p1', 'Chair_001.jpg'),
      exportedRow(2, 'p2', 'Lamp_002.jpg'),
    ]);
    // p2 was removed from the project; a new photo p3 shares its title Lamp.png.
    const remaining = [
      { id: 'p1', title: 'Chair.png' },
      { id: 'p3', title: 'Lamp.png' },
    ];
    const titleSeq: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'title-seq' };
    expect(
      planConfiguredBatchExportNames([remaining[1]!], 'Summer', titleSeq, undefined, remaining, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: record,
      }).map(entry => entry.fileName),
    ).toEqual(['Lamp_003.jpg']);

    const titleSeqTpl: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'template', nameTemplate: '{title}_{seq}' };
    expect(
      planConfiguredBatchExportNames([remaining[1]!], 'Summer', titleSeqTpl, undefined, remaining, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: record,
      }).map(entry => entry.fileName),
    ).toEqual(['Lamp_003.jpg']);
  });

  it('treats case and Unicode NFC/NFD variants written by two photos as shared and keeps sharedNames isolated per preset directory', () => {
    // p1 wrote NFD "Cafe\u0301.jpg", p2 wrote NFC lowercase "caf\u00e9.jpg": one filename on disk, so neither reuses it.
    const unicodeRecord = lastWrittenNamesOf([
      exportedRow(1, 'p1', 'Cafe\u0301.jpg', 'r-1'),
      exportedRow(2, 'p2', 'caf\u00e9.jpg', 'r-2'),
    ]);
    const cafePhotos = [
      { id: 'p1', title: 'Caf\u00e9.png' },
      { id: 'p2', title: 'Caf\u00e9.png' },
      { id: 'p3', title: 'Caf\u00e9.png' },
    ];
    const unicodePlanned = planConfiguredBatchExportNames(
      cafePhotos, 'Summer', DEFAULT_BATCH_EXPORT_SETTINGS, undefined, cafePhotos, undefined,
      { preserveCatalogueSequence: true, lastWrittenNames: unicodeRecord },
    ).map(entry => entry.fileName);
    expect(unicodePlanned.every(name => name.normalize('NFC').toLowerCase() !== 'caf\u00e9.jpg')).toBe(true);
    expect(new Set(unicodePlanned.map(name => name.normalize('NFC').toLowerCase())).size).toBe(3);

    // Large/ has a shared name collision on Summer_001.jpg, while Thumb/ kept distinct owners for p1 and p2.
    const perDirRecord = lastWrittenNamesOf([
      exportedRow(1, 'p1', 'Large/Summer_001.jpg', 'r-1'),
      exportedRow(2, 'p2', 'Large/Summer_001.jpg', 'r-2'),
      exportedRow(3, 'p1', 'Thumb/Summer_001.webp', 'r-1'),
      exportedRow(4, 'p2', 'Thumb/Summer_002.webp', 'r-1'),
    ]);
    const pair = [subjects[0]!, subjects[1]!];
    expect(
      planConfiguredBatchExportNames(pair, 'Summer', projectSeq, undefined, subjects, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: perDirRecord,
        recordFolder: 'Large',
      }).map(entry => entry.fileName),
    ).toEqual(['Summer_002.jpg', 'Summer_003.jpg']);
    expect(
      planConfiguredBatchExportNames(pair, 'Summer', { ...projectSeq, format: 'webp' }, undefined, subjects, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: perDirRecord,
        recordFolder: 'Thumb',
      }).map(entry => entry.fileName),
    ).toEqual(['Summer_001.webp', 'Summer_002.webp']);
  });

  it('preserves customSuffix and 4-digit sequence padding from recorded names and widens padding past 999', () => {
    const withSuffix: BatchExportSettings = { ...projectSeq, customSuffix: 'web' };
    const suffixRecord = lastWrittenNamesOf([
      exportedRow(1, 'p1', 'Summer_0041_web.jpg'),
      exportedRow(2, 'p3', 'Summer_0042_web.jpg'),
    ]);
    expect(
      planConfiguredBatchExportNames([subjects[2]!, subjects[1]!], 'Summer', withSuffix, undefined, subjects, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: suffixRecord,
      }).map(entry => entry.fileName),
    ).toEqual(['Summer_0042_web.jpg', 'Summer_0043_web.jpg']);
    // Changing customSuffix stops reusing the old _web filename.
    expect(
      planConfiguredBatchExportNames([subjects[2]!], 'Summer', { ...projectSeq, customSuffix: 'print' }, undefined, subjects, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: suffixRecord,
      }).map(entry => entry.fileName),
    ).toEqual(['Summer_003_print.jpg']);

    // Crossing from 999 to 1000 widens padding for new photos while keeping p1's recorded 3-digit name.
    const rolloverRecord = lastWrittenNamesOf([
      exportedRow(1, 'p1', 'Summer_001.jpg'),
      exportedRow(2, 'p4', 'Summer_0999.jpg'),
    ]);
    expect(
      planConfiguredBatchExportNames([subjects[0]!, subjects[1]!, subjects[2]!], 'Summer', projectSeq, undefined, subjects, undefined, {
        preserveCatalogueSequence: true,
        lastWrittenNames: rolloverRecord,
      }).map(entry => entry.fileName),
    ).toEqual(['Summer_001.jpg', 'Summer_1000.jpg', 'Summer_1001.jpg']);
  });
});

describe('batchExportSettings.altText', () => {
  function memoryStorage(initial: Record<string, string> = {}): Storage {
    const map = new Map(Object.entries(initial));
    return {
      get length() { return map.size; },
      clear: () => map.clear(),
      getItem: key => map.get(key) ?? null,
      key: index => [...map.keys()][index] ?? null,
      removeItem: key => { map.delete(key); },
      setItem: (key, value) => { map.set(key, value); },
    };
  }

  /** main's serializer at e4ca1ededd, verbatim: the list without an alt-text template must match it byte for byte. */
  function mainSerializeBatchExportListCsv(rows: readonly BatchExportListRow[]): string {
    const header = ['File Name', 'SKU', 'Width', 'Height', 'Pixel Size'].map(quoteCsvCell).join(',');
    const body = rows.map((row) =>
      [row.fileName, row.sku, row.width.toString(), row.height.toString(), [row.width, row.height].join('x')]
        .map(quoteCsvCell)
        .join(','),
    );
    return [header, ...body].join('\r\n') + '\r\n';
  }

  const PHOTOS = [
    { title: 'Steel locker', sku: 'LK-100', width: 1600, height: 1200 },
    { title: '=HYPERLINK("x")', sku: 'MB-2', width: 800, height: 800 },
    { title: 'The  "Classic"\tbox', sku: '', width: 1024, height: 768 },
  ] as const;

  function altRows(template: string): BatchExportListRow[] {
    const parsed = parseAltTextTemplate(template);
    if (!parsed.ok) throw new Error('template should parse');
    return PHOTOS.map((photo, index) => ({
      fileName: `photo-${index + 1}.jpg`,
      sku: photo.sku,
      width: photo.width,
      height: photo.height,
      altText: renderBatchExportAltText(parsed.parts, {
        title: photo.title, sku: photo.sku, project: 'Shop', seq: index + 1, seqDigits: 3,
        width: photo.width, height: photo.height,
      }),
    }));
  }

  describe('export list alt-text column', () => {
    it('adds one trailing Alt Text column for three written rows, formula-protected and quote-escaped', () => {
      const csv = serializeBatchExportListCsv(altRows('{title} on white, {width}x{height}'), { altText: true });
      expect(csv).toBe([
        '"File Name","SKU","Width","Height","Pixel Size","Alt Text"',
        '"photo-1.jpg","LK-100","1600","1200","1600x1200","Steel locker on white, 1600x1200"',
        '"photo-2.jpg","MB-2","800","800","800x800","\'=HYPERLINK(""x"") on white, 800x800"',
        '"photo-3.jpg","","1024","768","1024x768","The ""Classic"" box on white, 1024x768"',
      ].join('\r\n') + '\r\n');
    });

    it('is byte-identical to main without a template', () => {
      const rows = altRows('{title}').map(({ altText: _alt, ...row }) => row);
      expect(serializeBatchExportListCsv(rows)).toBe(mainSerializeBatchExportListCsv(rows));
      expect(serializeBatchExportListCsv([])).toBe(mainSerializeBatchExportListCsv([]));
      // A stray altText on a row does not add a column unless the column is asked for.
      expect(serializeBatchExportListCsv(altRows('{title}'))).toBe(mainSerializeBatchExportListCsv(rows));
    });

    it('renders plain text: no file-name cleaning, whitespace collapsed, at most 250 characters', () => {
      const parsed = parseNameTemplate('{title}  ·  {sku} / #{seq}');
      if (!parsed.ok) throw new Error('parse');
      expect(renderBatchExportAltText(parsed.parts, {
        title: ' Café: "red"\n box ', sku: 'A/B', project: 'P', seq: 7, seqDigits: 3,
      })).toBe('Café: "red" box · A/B / #007');
      const long = parseAltTextTemplate('{title}');
      if (!long.ok) throw new Error('parse');
      const text = renderBatchExportAltText(long.parts, { title: 'x '.repeat(400), sku: '', project: '', seq: 1, seqDigits: 3 });
      expect(text.length).toBeLessThanOrEqual(250);
      expect(text.startsWith('x x')).toBe(true);
      expect(text.endsWith(' ')).toBe(false);
    });

    it('refuses {position}, which the export list cannot fill; {look} parses and is checked at export time', () => {
      expect(parseAltTextTemplate('{look} photo').ok).toBe(true);
      expect(parseAltTextTemplate('{sku} {position:2}')).toEqual({ ok: false, error: { kind: 'unknown-token', token: '{position}' } });
      expect(parseAltTextTemplate('{title}').ok).toBe(true);
    });
  });

  describe('stored altTextTemplate', () => {
    it('reads a record main wrote unchanged, with no altTextTemplate', () => {
      const mainRecord = {
        format: 'png', longEdgePreset: '2048', customLongEdgePx: 2048, quality: 80, namingPattern: 'template',
        customPrefix: 'shop', sourceChoice: 'edited', nameTemplate: '{sku}-{seq:2}', includeExportListCsv: true,
      };
      const storage = memoryStorage({ [BATCH_EXPORT_SETTINGS_STORAGE_KEY]: JSON.stringify(mainRecord) });
      const read = readRememberedBatchExportSettings(storage);
      expect(read).toStrictEqual(mainRecord);
      expect('altTextTemplate' in read).toBe(false);
    });

    it.each([
      ['a number', 42],
      ['an object', { text: '{title}' }],
      ['an unknown token', '{colour} box'],
      ['{position}', '{position} shot'],
      ['an unclosed brace', '{title'],
      ['too long', 'a'.repeat(121)],
      ['blank', '   '],
    ])('loads %s as absent without throwing', (_label, value) => {
      const storage = memoryStorage({
        [BATCH_EXPORT_SETTINGS_STORAGE_KEY]: JSON.stringify({ ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportListCsv: true, altTextTemplate: value }),
      });
      const read = readRememberedBatchExportSettings(storage);
      expect('altTextTemplate' in read).toBe(false);
      expect(read).toStrictEqual({ ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportListCsv: true });
    });

    it('round-trips through save/load, a preset, and a Look export', () => {
      const storage = memoryStorage();
      const draft = { ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportListCsv: true, altTextTemplate: '  {title} on white, {width}x{height} ' };
      const saved = writeRememberedBatchExportSettings(draft, storage);
      expect(saved.altTextTemplate).toBe('{title} on white, {width}x{height}');
      expect(readRememberedBatchExportSettings(storage)).toStrictEqual(saved);

      const added = addBatchExportPreset([], 'Shop alt', saved);
      if (!added.ok) throw new Error('preset');
      expect(writeBatchExportPresets(added.presets, storage)).toBe(true);
      const [preset] = readBatchExportPresets(storage);
      expect(preset?.settings.altTextTemplate).toBe('{title} on white, {width}x{height}');
      expect(applyPresetToDraft(DEFAULT_BATCH_EXPORT_SETTINGS, preset!).altTextTemplate).toBe('{title} on white, {width}x{height}');

      const look = rememberLookExportChoices(saved, { ...DEFAULT_BATCH_EXPORT_SETTINGS, altTextTemplate: '{sku}' });
      expect(look.altTextTemplate).toBe('{title} on white, {width}x{height}');
      expect('altTextTemplate' in rememberLookExportChoices(DEFAULT_BATCH_EXPORT_SETTINGS, { ...DEFAULT_BATCH_EXPORT_SETTINGS, altTextTemplate: '{sku}' })).toBe(false);
      expect(normalizeBatchExportSettings({ ...saved, altTextTemplate: '{bogus}' })).not.toHaveProperty('altTextTemplate');
    });
  });
});

describe('batchExportSettings.lookCarryMeta', () => {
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
});
