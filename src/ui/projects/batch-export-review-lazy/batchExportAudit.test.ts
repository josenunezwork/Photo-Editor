import { describe, expect, it } from 'vitest';

import { buildExportAuditCsv, type BatchExportAuditContext } from './batchExportAudit';

const legacyHeader = '"Photo","SKU","Selected","Look state","Output file","Disposition"';
const header = `${legacyHeader},"Resolution"`;
const universe = Array.from({ length: 301 }, (_, index) => ({
  id: `id-${index}`,
  title: `Photo ${index}`,
  product: { sku: `SKU-${index}` },
}));
const context: BatchExportAuditContext = {
  universe,
  lookStates: new Map([['id-0', 'kept'], ['id-1', 'ready'], ['id-2', 'needs-check'], ['id-3', 'none']]),
  lookStatus: 'ready',
  selectedIds: new Set(['id-0', 'id-4', 'id-200']),
  scope: 'Kept photos',
  capturedAt: 1,
};
const written = new Map([['id-0', 'one.jpg'], ['id-4', 'two.jpg'], ['id-200', 'three.jpg']]);

describe('export audit CSV', () => {
  it('emits one row for each of 301 IDs with only three actual output names', () => {
    const expected = universe.map(({ id, title, product }) => {
      const output = written.get(id) ?? '';
      const resolution = context.lookStates.get(id) === 'kept' ? 'kept' : 'none';
      return `"${title}","${product.sku}","${context.selectedIds.has(id)}","${context.lookStates.get(id) ?? 'none'}","${output}","${output ? 'written' : 'not-selected'}","${resolution}"`;
    });
    expect(buildExportAuditCsv({ ...context, written })).toBe([header, ...expected, ''].join('\r\n'));
  });

  it('keeps the six original columns in their positions and appends Resolution last', () => {
    const lines = buildExportAuditCsv({ ...context, written, fixKinds: new Map([['id-1', 'ask' as const]]) }).split('\r\n');
    expect(lines[0]).toBe(header);
    for (const line of lines.slice(1, -1)) {
      expect(line.split('","')).toHaveLength(7);
      expect(line.endsWith('"')).toBe(true);
    }
    expect(lines[2]).toBe('"Photo 1","SKU-1","false","fixed","","not-selected","fixed-with-ask"');
  });

  it.each(['unavailable', 'loading', undefined] as const)('uses unknown for all 301 photos with status %s', lookStatus => {
    const csv = buildExportAuditCsv({ ...context, written, lookStatus });
    expect(csv.match(/,"unknown",/gu)).toHaveLength(301);
    expect(csv.match(/,"unknown"\r\n/gu)).toHaveLength(301);
    expect(csv).not.toContain('"kept"');
  });

  it('joins duplicate titles by ID, quotes formulas and distinguishes unwritten selections', () => {
    const title = '=HYPERLINK("demo,invalid")\nview';
    const photos = [
      { id: 'id-0', title, product: { handle: 'FIRST' } },
      { id: 'id-1', title, product: { sku: 'SECOND' } },
      { id: 'id-2', title: 'Other photo' },
    ];
    const input = {
      ...context,
      universe: [...photos, { ...photos[0]!, title: 'Repeat ID' }],
      selectedIds: new Set(['id-0', 'id-1']),
      written: new Map([['id-1', 'actual, name.jpg'], ['unrelated', 'elsewhere.jpg']]),
    };
    const cell = `"'${title.replaceAll('"', '""')}"`;
    const expected = [
      header,
      `${cell},"FIRST","true","kept","","selected-not-written","kept"`,
      `${cell},"SECOND","true","ready","actual, name.jpg","written","none"`,
      '"Other photo","","false","needs-check","","not-selected","none"',
      '',
    ].join('\r\n');
    expect(buildExportAuditCsv(input)).toBe(expected);
    expect(buildExportAuditCsv({ ...input, scope: 'Other', capturedAt: 2 })).toBe(expected);
    expect(input.universe).toHaveLength(4);
    expect(input.written.size).toBe(2);
  });

  it('reads a hand-fixed or asked photo as fixed with its resolution, and keeps a kept photo kept', () => {
    const fixKinds = new Map<string, 'by-hand' | 'ask' | 'original' | 'left-out'>([
      ['id-0', 'original'], ['id-1', 'by-hand'], ['id-2', 'ask'], ['id-3', 'left-out'],
    ]);
    const lines = buildExportAuditCsv({ ...context, written: new Map([['id-1', 'fixed.jpg']]), fixKinds }).split('\r\n');
    expect(lines.slice(1, 5)).toEqual([
      '"Photo 0","SKU-0","true","kept","","selected-not-written","kept"',
      '"Photo 1","SKU-1","false","fixed","fixed.jpg","written","fixed-by-hand"',
      '"Photo 2","SKU-2","false","fixed","","not-selected","fixed-with-ask"',
      '"Photo 3","SKU-3","false","fixed","","not-selected","left-out"',
    ]);
  });

  it('reads an original fix on a photo that was not kept as the original resolution', () => {
    const fixKinds = new Map([['id-1', 'original' as const]]);
    const lines = buildExportAuditCsv({ ...context, written, fixKinds }).split('\r\n');
    expect(lines[2]).toBe('"Photo 1","SKU-1","false","fixed","","not-selected","original"');
  });

  it('reads a held photo as held when no fix resolved it', () => {
    const heldIds = new Set(['id-1', 'id-3']);
    const lines = buildExportAuditCsv({ ...context, written, heldIds }).split('\r\n');
    expect(lines[2]).toBe('"Photo 1","SKU-1","false","ready","","not-selected","held"');
    expect(lines[4]).toBe('"Photo 3","SKU-3","false","none","","not-selected","held"');
  });

  it('marks fixes unknown while the look status is not ready', () => {
    const fixKinds = new Map([['id-1', 'by-hand' as const]]);
    const csv = buildExportAuditCsv({ ...context, written, fixKinds, lookStatus: 'loading' });
    expect(csv.split('\r\n')[2]).toBe('"Photo 1","SKU-1","false","unknown","","not-selected","unknown"');
  });
});
