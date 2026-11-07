import { describe, expect, it } from 'vitest';
import { CHANNELS, digest, release, TARGETS, type Plan, type SourceRecord } from '../campaignEditions/core/contract';
import { compare, type Evidence, type EvidenceSide } from './model';
import { html } from './report';

function side(ids: string[]): EvidenceSide {
  const rows = ids.map((id, i) => ({ id, row: i + 1, sku: 'shared-sku', product: 'Literal product', price: '$9.49',
    status: 'included' as const, reasons: [], cells: TARGETS.map(target => ({ target, status: 'ready' as const })) }));
  const plan: Plan = { version: 1, request: { catalog: '/offline/catalog', brand: { name: 'Brand', accent: '#28544c', priceLabel: 'Price' },
    productField: 'product', priceField: 'price', allowHeld: false }, sourceSha256: 'a'.repeat(64), rows,
    files: rows.flatMap(r => CHANNELS.map(channel => ({ path: `${channel}/${r.id}.png`, kind: 'channel' as const, channel, rowId: r.id,
      sha256: 'f'.repeat(64), bytes: 10 }))), pages: [{ page: 1, rowIds: ids }] };
  return { root: '/offline/plan', approval: 'b'.repeat(64), plan, source: {} as SourceRecord, proofVersion: 2, treeSha256: 'c'.repeat(64) };
}
const evidence = (): Evidence => ({ version: 1, previous: side(['offer-1', 'offer-2']), current: side(['offer-1', 'offer-2']) });

describe('private comparison association and literal boundaries', () => {
  it('keeps field-only changes, order, production and byte equality independent', () => {
    const e = evidence(); e.current.plan.rows[0]!.price = '$29.95';
    e.current.plan.rows.reverse(); e.current.plan.rows.forEach((r, i) => { r.row = i + 1; });
    e.current.plan.pages[0]!.rowIds.reverse();
    const r = compare(e), changed = r.rows.find(row => row.id === 'offer-1')!;
    expect(changed.kind).toBe('changed'); expect(changed.changedFields).toEqual(['price']);
    expect(changed.channels.every(c => c.equality === 'equal')).toBe(true);
    expect(changed.positionMoved).toBe(true); expect(changed.pageMoved).toBe(false);
    expect(r.summary.productionRecorded).toBe(false); expect(r.summary.equal).toBe(6);
    expect(r.assets).toHaveLength(6);
  });
  it('does not merge added or withdrawn promotions sharing a SKU and identical art', () => {
    const e = evidence(); e.current = side(['offer-2', 'offer-3']);
    const r = compare(e);
    expect(r.summary).toMatchObject({ added: 1, removed: 1, same: 1, equal: 3, currentOnly: 3, previousOnly: 3 });
    expect(r.rows.find(row => row.id === 'offer-1')!.current).toBeNull();
    expect(r.rows.find(row => row.id === 'offer-3')!.previous).toBeNull();
  });
  it('refuses ambiguous held IDs instead of silently collapsing the scope', () => {
    const e = evidence(); e.previous.plan.rows[1]!.id = 'OFFER-1';
    expect(() => compare(e)).toThrow('ambiguous-promotion-identity');
  });
  it('refuses a separately pinned but wrong predecessor and same-SKU alternate association', () => {
    const e = evidence(), base = e.current.plan;
    const render = { version: 1 as const, producer: null, unavailable: 'test',
      previous: { approval: 'd'.repeat(64), manifestSha256: digest(release(e.previous.plan, e.previous.source, e.previous.approval)) }, cells: [] };
    e.current.plan = { ...base, version: 2, render };
    expect(() => compare(e)).toThrow('reuse-predecessor-mismatch');
    render.previous.approval = e.previous.approval;
    e.previous.plan = { ...e.previous.plan, version: 2, render: { ...render, previous: null, cells: [] } };
    render.previous.manifestSha256 = digest(release(e.previous.plan, e.previous.source, e.previous.approval));
    e.current.plan.render.cells.push({ row: 1, id: 'offer-1', channel: 'square', key: 'a'.repeat(64), input: null,
      outcome: 'reused', reason: 'exact-match', previousSha256: 'f'.repeat(64) });
    // Equal artwork for another offer cannot supply the missing exact cell identity.
    e.previous.plan.render.cells = [{ ...e.current.plan.render.cells[0]!, id: 'offer-2', outcome: 'rendered', reason: 'cold', previousSha256: null }];
    expect(() => compare(e)).toThrow('reuse-cell-association-mismatch');
  });
  it('escapes active text in the delivered document while preserving its literal data', () => {
    const e = evidence(), attack = '</script><img src="https://evil.invalid" onerror="alert(1)">';
    e.current.plan.rows[0]!.product = attack;
    const r = compare(e), document = html(r, e);
    expect(document).not.toContain(attack); expect(document).toContain('\\u003c/script\\u003e');
    const inert = document.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/u)![1]!;
    expect(JSON.parse(inert).report.rows[0].current.product).toBe(attack);
    expect(document).toContain("connect-src 'none'");
  });
});
