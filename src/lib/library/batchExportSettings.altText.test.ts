import { describe, expect, it } from 'vitest';

import { parseNameTemplate } from './batchExportNameTemplate';
import {
  addBatchExportPreset, applyPresetToDraft, readBatchExportPresets, writeBatchExportPresets,
} from './batchExportPresets';
import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  normalizeBatchExportSettings,
  parseAltTextTemplate,
  quoteCsvCell,
  readRememberedBatchExportSettings,
  rememberLookExportChoices,
  renderBatchExportAltText,
  serializeBatchExportListCsv,
  writeRememberedBatchExportSettings,
  type BatchExportListRow,
} from './batchExportSettings';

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

  it('refuses {look}, which the export list cannot fill', () => {
    expect(parseAltTextTemplate('{look} photo')).toEqual({ ok: false, error: { kind: 'unknown-token', token: '{look}' } });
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
    ['{look}', '{look} shot'],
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
