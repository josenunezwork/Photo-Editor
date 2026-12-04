import { describe, expect, it } from 'vitest';

import { buildExportAuditCsv, type BatchExportAuditContext } from './batchExportAudit';

const header = '"Photo","SKU","Selected","Look state","Output file","Disposition"';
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
      return `"${title}","${product.sku}","${context.selectedIds.has(id)}","${context.lookStates.get(id) ?? 'none'}","${output}","${output ? 'written' : 'not-selected'}"`;
    });
    expect(buildExportAuditCsv({ ...context, written })).toBe([header, ...expected, ''].join('\r\n'));
  });

  it.each(['unavailable', 'loading', undefined] as const)('uses unknown for all 301 photos with status %s', lookStatus => {
    const csv = buildExportAuditCsv({ ...context, written, lookStatus });
    expect(csv.match(/,"unknown",/gu)).toHaveLength(301);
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
      `${cell},"FIRST","true","kept","","selected-not-written"`,
      `${cell},"SECOND","true","ready","actual, name.jpg","written"`,
      '"Other photo","","false","needs-check","","not-selected"',
      '',
    ].join('\r\n');
    expect(buildExportAuditCsv(input)).toBe(expected);
    expect(buildExportAuditCsv({ ...input, scope: 'Other', capturedAt: 2 })).toBe(expected);
    expect(input.universe).toHaveLength(4);
    expect(input.written.size).toBe(2);
  });
});
