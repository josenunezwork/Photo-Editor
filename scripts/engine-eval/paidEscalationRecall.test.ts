import { describe, expect, it } from 'vitest';
import {
  evaluateClause, flowDecision, missBreakdown, parseClause, rate, refuseHeldOut, searchClause, splitSide,
  triggerTable, type DraftSignals, type EscalationRow,
} from './paidEscalationRecall';

function draft(overrides: Partial<DraftSignals> = {}): DraftSignals {
  return {
    id: 'd', route: 'lama', delivered: false, sameAsDelivered: false, loss: 10,
    floor: { trigger: false, reasons: [] }, witness: { escalate: false, kinds: [] }, blotchOverDelivered: false,
    paidPatch: { needs: false, reasons: [], outsideGuard: false }, features: {}, ...overrides,
  };
}

function row(id: string, unfixable: boolean, drafts: DraftSignals[], source = id, group = 'badge'): EscalationRow {
  return { id, group, sourceSha256: source, unfixable, bestLoss: unfixable ? 9 : 3, deliveredLoss: 9, drafts };
}

/** Find source keys that land on the given side of the photo split. */
function sourcesOn(side: 'tune' | 'check', count: number): string[] {
  const out: string[] = [];
  for (let i = 0; out.length < count; i += 1) if (splitSide(`photo-${i}`) === side) out.push(`photo-${i}`);
  return out;
}

describe('flowDecision', () => {
  it('escalates when the delivered draft needs paid and no runner is a clean local solution', () => {
    const r = row('a', true, [draft({ delivered: true, witness: { escalate: true, kinds: ['seam'] } }),
      draft({ id: 'r', witness: { escalate: true, kinds: ['halo'] } })]);
    expect(flowDecision(r)).toBe('escalate');
  });

  it('is vetoed by a clean runner, but not by an identical one or a blotch the delivered draft lacks', () => {
    const delivered = draft({ delivered: true, floor: { trigger: true, reasons: ['thick-opaque-occlusion'] } });
    expect(flowDecision(row('a', true, [delivered, draft({ id: 'r' })]))).toBe('runner-veto');
    expect(flowDecision(row('a', true, [delivered, draft({ id: 'r', sameAsDelivered: true })]))).toBe('escalate');
    expect(flowDecision(row('a', true, [delivered, draft({ id: 'r', blotchOverDelivered: true })]))).toBe('escalate');
  });

  it('reads clean and no-draft', () => {
    expect(flowDecision(row('a', true, [draft({ delivered: true })]))).toBe('clean');
    expect(flowDecision(row('a', true, [draft()]))).toBe('no-draft');
  });

  it('applies an extra clause to the delivered draft and to runners alike', () => {
    const clause = parseClause('witness.seamStep>=5');
    const delivered = draft({ delivered: true, features: { 'witness.seamStep': 6 } });
    expect(flowDecision(row('a', true, [delivered]), clause)).toBe('escalate');
    expect(flowDecision(row('a', true, [delivered, draft({ id: 'r', features: { 'witness.seamStep': 1 } })]), clause)).toBe('runner-veto');
    expect(flowDecision(row('a', true, [delivered, draft({ id: 'r', features: { 'witness.seamStep': 7 } })]), clause)).toBe('escalate');
  });
});

describe('rates', () => {
  const escalating = draft({ delivered: true, witness: { escalate: true, kinds: ['seam'] },
    paidPatch: { needs: true, reasons: ['broken-flux'], outsideGuard: false } });
  const rows = [
    row('u1', true, [escalating]), row('u2', true, [draft({ delivered: true })], 'u2', 'shadow'),
    row('u3', true, [draft({ delivered: true, floor: { trigger: true, reasons: ['periodic-surround-structure'] } }), draft({ id: 'r' })], 'u3', 'periodic'),
    row('f1', false, [escalating]), row('f2', false, [draft({ delivered: true })]), row('f3', false, [draft({ delivered: true })]),
  ];

  it('counts recall over unfixable and false escalation over fixable cases', () => {
    expect(rate(rows, r => flowDecision(r) === 'escalate')).toEqual({
      unfixable: 3, fixable: 3, hits: 1, falseEscalations: 1, recall: 1 / 3, falseEscalationRate: 1 / 3 });
  });

  it('splits the table per trigger and route', () => {
    const table = triggerTable(rows);
    expect(table['flow:witness:seam']).toMatchObject({ hits: 1, falseEscalations: 1 });
    expect(table['flow:floor:periodic-surround-structure']).toMatchObject({ hits: 1, falseEscalations: 0 });
    expect(table['flow:needsPaid (before runner veto)']).toMatchObject({ hits: 2 });
    expect(table['flow:overall (after runner veto)']).toMatchObject({ hits: 1 });
    expect(table['paidPatch:broken-flux']).toMatchObject({ hits: 1, falseEscalations: 1 });
  });

  it('groups misses by surface and cause', () => {
    expect(missBreakdown(rows)).toEqual({ shadow: { clean: 1 }, periodic: { 'runner-veto': 1 } });
  });
});

describe('photo split and clause search', () => {
  it('keeps every photo on one side and is deterministic', () => {
    for (let i = 0; i < 50; i += 1) expect(splitSide(`photo-${i}`)).toBe(splitSide(`photo-${i}`));
    const sides = new Set(Array.from({ length: 50 }, (_, i) => splitSide(`photo-${i}`)));
    expect(sides).toEqual(new Set(['tune', 'check']));
  });

  it('finds the clause that adds recall without adding false escalation, and scores it on the other half', () => {
    const [t1, t2, t3] = sourcesOn('tune', 3);
    const [c1, c2] = sourcesOn('check', 2);
    const with_ = (value: number) => draft({ delivered: true, features: { 'witness.chromaSeamStep': value, 'witness.noise': value % 2 } });
    const rows = [
      row('t-miss', true, [with_(4)], t1), row('t-fix', false, [with_(1)], t2), row('t-fix2', false, [with_(2)], t3),
      row('c-miss', true, [with_(5)], c1), row('c-fix', false, [with_(1.5)], c2),
    ];
    const search = searchClause(rows);
    expect(search.baseline.tune).toMatchObject({ hits: 0, falseEscalations: 0 });
    expect(search.best?.clause).toMatchObject({ feature: 'witness.chromaSeamStep', direction: '>=', threshold: 3 });
    expect(search.best?.tune).toMatchObject({ hits: 1, falseEscalations: 0 });
    expect(search.best?.check).toMatchObject({ hits: 1, falseEscalations: 0 });
    const fixed = evaluateClause(rows, search.best!.clause);
    expect(fixed.all.clause).toMatchObject({ hits: 2, falseEscalations: 0 });
    expect(fixed.all.baseline).toMatchObject({ hits: 0 });
  });

  it('returns no clause when every added hit costs a false escalation', () => {
    const [t1, t2] = sourcesOn('tune', 2);
    const rows = [row('m', true, [draft({ delivered: true, features: { f: 1 } })], t1),
      row('x', false, [draft({ delivered: true, features: { f: 1 } })], t2)];
    expect(searchClause(rows).best).toBeNull();
  });
});

describe('inputs', () => {
  it('refuses held-out paths and malformed clauses', () => {
    expect(() => refuseHeldOut('/x/holdout/y')).toThrow(/held-out/);
    expect(() => refuseHeldOut('/x/held_out')).toThrow(/held-out/);
    expect(refuseHeldOut('/x/dev/choicebank-fresh')).toBe('/x/dev/choicebank-fresh');
    expect(() => parseClause('seam > 3')).toThrow(/--clause/);
    expect(parseClause('floor.score <= 0.5')).toEqual({ feature: 'floor.score', direction: '<=', threshold: 0.5 });
  });
});
