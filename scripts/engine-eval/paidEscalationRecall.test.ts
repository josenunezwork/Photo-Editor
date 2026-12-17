import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import type { DraftChoiceCase } from './draftChoiceEval';
import { developmentSplit } from './developmentSplit';
import {
  evaluateClause, flowDecision, main, measureCase, missBreakdown, parseClause, rate, refuseHeldOut, safeLabel,
  searchClause, splitSide, triggerTable, type DraftSignals, type EscalationRow,
} from './paidEscalationRecall';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const scratch: string[] = [];
afterAll(async () => { await Promise.all(scratch.map(dir => rm(dir, { recursive: true, force: true }))); });

function draft(overrides: Partial<DraftSignals> = {}): DraftSignals {
  return {
    id: 'd', route: 'lama', delivered: false, hardChecks: true, sameAsDelivered: false, loss: 10,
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
  for (let i = 0; out.length < count; i += 1) if (splitSide(sha(`photo-${i}`)) === side) out.push(sha(`photo-${i}`));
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

  it('is not vetoed by a runner that failed the hard checks', () => {
    const delivered = draft({ delivered: true, floor: { trigger: true, reasons: ['thick-opaque-occlusion'] } });
    expect(flowDecision(row('a', true, [delivered, draft({ id: 'r', hardChecks: false })]))).toBe('escalate');
    expect(flowDecision(row('a', true, [delivered, draft({ id: 'r', hardChecks: true })]))).toBe('runner-veto');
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
  it('is the repo development split, so no check photo is ever tuned on', () => {
    const hashes = Array.from({ length: 200 }, (_, i) => sha(`photo-${i}`));
    for (const hash of hashes) expect(splitSide(hash)).toBe(developmentSplit(hash));
    expect(hashes.filter(hash => developmentSplit(hash) === 'check' && splitSide(hash) === 'tune')).toEqual([]);
    expect(new Set(hashes.map(splitSide))).toEqual(new Set(['tune', 'check']));
  });

  it('refuses a source id that is not a sha256', () => {
    expect(() => splitSide('photo-1')).toThrow(/sha256/);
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

describe('measureCase hard checks', () => {
  const SIZE = 64;
  const roi = { x: 16, y: 16, width: 32, height: 32 };
  const wall = (): Raster => {
    const data = new Uint8Array(SIZE * SIZE * 4);
    for (let i = 0; i < SIZE * SIZE; i += 1) data.set([150, 150, 150, 255], i * 4);
    return { width: SIZE, height: SIZE, data };
  };
  const matte: ResolvedMatte = { roi, alpha: new Uint8Array(32 * 32).fill(255), band: new Uint8Array(32 * 32), reliable: true, edge: 'bounded' };
  const truth = (loss: number) => ({ ink: loss, shadow: null, loss, outsideChanged: 0 });

  it('does not count a draft that failed the hard checks as a local solution', () => {
    const item: DraftChoiceCase = {
      frames: 1,
      truth: { id: 'c', group: 'badge', sourceSha256: sha('p'), mainChoice: 'ghost', noDraft: truth(60),
        candidates: [{ id: 'ghost', hardChecks: true, truth: truth(40) }, { id: 'runner', hardChecks: false, truth: truth(0) }] },
      view: { before: wall(), matte, candidates: [
        { id: 'ghost', route: 'lama', hardChecks: true, raster: wall() }, { id: 'runner', route: 'lama', hardChecks: false, raster: wall() }] },
    };
    const measured = measureCase(item)!;
    expect(measured.row.unfixable).toBe(true);
    expect(measured.row.drafts.map(d => d.hardChecks)).toEqual([true, false]);
  });
});

describe('held-out guards on every path', () => {
  async function bank() {
    const root = await mkdtemp(join(tmpdir(), 'escal-'));
    scratch.push(root);
    const held = join(root, 'holdout-real');
    await mkdir(held);
    await writeFile(join(held, 'rows.json'), JSON.stringify({ consistency: { checked: 0, mismatched: 0 }, rows: [] }));
    return { root, held };
  }

  it('refuses hold_out and hold out spellings', () => {
    expect(() => refuseHeldOut('/x/hold_out/y')).toThrow(/held-out/);
    expect(() => refuseHeldOut('/x/hold out/y')).toThrow(/held-out/);
  });

  it('refuses a label that is a path or names a held-out directory', () => {
    expect(() => safeLabel('../holdout-real/x')).toThrow();
    expect(() => safeLabel('a/b')).toThrow(/label/);
    expect(() => safeLabel('..')).toThrow(/label/);
    expect(safeLabel('choicebank-v3')).toBe('choicebank-v3');
  });

  it('refuses --rows and --out reached through a symlink into a held-out directory', async () => {
    const { root, held } = await bank();
    await symlink(join(held, 'rows.json'), join(root, 'safe-rows.json'));
    await symlink(held, join(root, 'safe-out'));
    await mkdir(join(root, 'ok'));
    await expect(main(['--rows', join(root, 'safe-rows.json'), '--out', join(root, 'ok')])).rejects.toThrow(/development paths/);
    await writeFile(join(root, 'plain.json'), await readFile(join(held, 'rows.json')));
    await expect(main(['--rows', join(root, 'plain.json'), '--out', join(root, 'safe-out')])).rejects.toThrow(/development paths/);
  });
});

describe('parseClause thresholds', () => {
  it('rejects malformed numbers instead of yielding NaN', () => {
    expect(() => parseClause('witness.seamStep>=1.2.3')).toThrow(/--clause/);
    expect(() => parseClause('witness.seamStep>=.')).toThrow(/--clause/);
  });

  it('accepts signed scientific notation', () => {
    expect(parseClause('f>=1e+3').threshold).toBe(1000);
    expect(parseClause('f<=1E-3').threshold).toBe(0.001);
    expect(parseClause('f>=.5').threshold).toBe(0.5);
  });
});

describe('round 2 guards', () => {
  it.each(['hold_out', 'hold-out', 'hold out', 'held out'])('refuses --rows symlinked into %s', async name => {
    const root = await mkdtemp(join(tmpdir(), 'escal2-'));
    scratch.push(root);
    await mkdir(join(root, name));
    await mkdir(join(root, 'ok'));
    await writeFile(join(root, name, 'rows.json'), JSON.stringify({ consistency: { checked: 0, mismatched: 0 }, rows: [] }));
    await symlink(join(root, name, 'rows.json'), join(root, 'safe-rows.json'));
    await expect(main(['--rows', join(root, 'safe-rows.json'), '--out', join(root, 'ok')])).rejects.toThrow(/held-out/);
  });

  it('refuses stale rows without the hardChecks key', async () => {
    const root = await mkdtemp(join(tmpdir(), 'escal2-'));
    scratch.push(root);
    const stale = { ...draft(), hardChecks: undefined };
    await writeFile(join(root, 'rows.json'), JSON.stringify({ consistency: { checked: 1, mismatched: 0 }, rows: [row('a', true, [stale])] }));
    await expect(main(['--rows', join(root, 'rows.json'), '--out', join(root, 'out')])).rejects.toThrow(/hardChecks/);
  });

  it('rejects a clause number with inner whitespace', () => {
    expect(() => parseClause('f>=1 2')).toThrow(/--clause/);
    expect(parseClause(' floor.score <= 0.5 ').threshold).toBe(0.5);
  });
});
