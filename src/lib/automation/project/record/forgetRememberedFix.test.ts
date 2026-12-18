import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import {
  forgetRememberedFix, planForget, type ForgetPlan, type ForgetPorts, type ForgetTouch, type ForgetUndoResult, type PutBackRefusal,
} from './forgetRememberedFix';
import { lookResultId } from './lookEvidenceAdapter';
import { createProjectRecordDb, type RecordWrite } from './projectRecordDb';
import type { NewRecordEvent, RecordEventV1 } from './recordEvents';
import { catchUpLookRun, type LookRunItemLike, type LookRunSource } from './recorder';
import { H, PROJECT } from './recordTestFixtures';
import type { RememberedFixV1 } from './rememberedFix';

type Touch = ForgetTouch & { readonly fixId: string };

/**
 * A made project: every photo has a head digest. A kept photo also has the head it had before Keep, which the fake
 * Undo puts back, the way Review's Undo restores the version from before Keep. Drafts never change a head.
 */
function world(touches: readonly Touch[], options: {
  readonly refuse?: ReadonlyMap<string, PutBackRefusal>;
  readonly holdFails?: ReadonlySet<string>;
  readonly moveRefused?: boolean;
  readonly undoThrows?: ReadonlySet<string>;
  /** Runs whose Holds cannot be saved without pushing out another run's. */
  readonly noRoom?: ReadonlySet<string>;
  /** What the record holds when Forget reads again before turning the choice off. */
  readonly lateDrafts?: readonly ForgetTouch[];
} = {}) {
  const calls: string[] = [];
  const heads = new Map<string, string>();
  const beforeKeep = new Map<string, string>();
  for (const touch of touches) {
    if (touch.now === 'kept') { heads.set(touch.refId, `kept:${touch.refId}`); beforeKeep.set(touch.refId, `before:${touch.refId}`); }
    else heads.set(touch.refId, `original:${touch.refId}`);
  }
  const startHeads = new Map(heads);
  const events: RecordEventV1[] = [];
  const undone = new Map<string, number>();
  const holds = new Map<string, number>();
  let seq = 0;
  const refOf = (jobId: string, ordinal: number) => touches.find(t => t.jobId === jobId && t.ordinal === ordinal)!.refId;
  const ports: ForgetPorts = {
    db: {
      async moveRememberedFix(input) {
        calls.push(`move:${input.to}:${input.to === 'forgotten' ? input.putBack : ''}`);
        return options.moveRefused ? { ok: false, refusal: 'illegal-move' } : { ok: true, value: {} as RememberedFixV1 };
      },
      async appendEvent(event: NewRecordEvent): Promise<RecordWrite<RecordEventV1>> {
        calls.push(`append:${event.type}:${event.refId}`);
        seq += 1;
        const row = { ...event, v: 1, seq, at: seq, installId: 'c'.repeat(32) } as RecordEventV1;
        events.push(row);
        return { ok: true, value: row };
      },
      async readEventsOfPhoto(_project, refId) {
        return { rows: events.filter(e => e.refId === refId), unreadable: 0, truncated: false };
      },
    },
    async undoKept(jobId, ordinals, onProgress) {
      calls.push(`undo:${jobId}:${ordinals.join(',')}`);
      if (options.undoThrows?.has(jobId)) throw new Error('made failure');
      const results: ForgetUndoResult[] = [];
      for (const [index, ordinal] of ordinals.entries()) {
        const refId = refOf(jobId, ordinal);
        const refusal = options.refuse?.get(refId) ?? null;
        undone.set(refId, (undone.get(refId) ?? 0) + 1);
        if (!refusal) heads.set(refId, beforeKeep.get(refId)!);
        results.push({ ordinal, undone: !refusal, refusal, operationId: `op:${refId}` });
        onProgress(index + 1);
      }
      return results;
    },
    hold(jobId, ordinal, refId) {
      calls.push(`hold:${jobId}:${ordinal}`);
      expect(refOf(jobId, ordinal)).toBe(refId);
      if (options.holdFails?.has(refId) || options.noRoom?.has(jobId)) return false;
      holds.set(refId, (holds.get(refId) ?? 0) + 1);
      return true;
    },
    holdRoom(jobId) {
      calls.push(`room:${jobId}`);
      return !options.noRoom?.has(jobId);
    },
    async draftsNow() {
      calls.push('drafts-now');
      return options.lateDrafts ?? [];
    },
  };
  return { ports, calls, heads, startHeads, beforeKeep, events, undone, holds };
}

/** 20 made photos over two runs: 12 drafts and 8 kept. */
function twentyTouches(fixId = 'fix-1'): Touch[] {
  return Array.from({ length: 20 }, (_, i) => ({
    fixId, jobId: i < 10 ? 'run-a' : 'run-b', ordinal: i % 10, refId: `photo-${i}`, now: i % 5 < 2 ? 'kept' as const : 'draft' as const,
  }));
}

const plan = (touches: readonly Touch[], exported: ReadonlySet<string> = new Set()): ForgetPlan => planForget('fix-1', touches, exported);

describe('Forget and Put Back', () => {
  it('puts back every kept photo through Undo, holds all 20, and turns the choice off last with 20 (bar C)', async () => {
    const touches = twentyTouches();
    const w = world(touches);
    const p = plan(touches);
    expect([p.drafts.length, p.kept.length]).toEqual([12, 8]);
    const outcome = await forgetRememberedFix({ project: PROJECT, plan: p, putBack: true }, w.ports);
    expect(outcome).toEqual({ forgotten: true, putBack: 20, notPutBack: [] });
    for (const touch of touches) {
      expect(w.holds.get(touch.refId)).toBe(1);
      if (touch.now === 'kept') {
        expect(w.undone.get(touch.refId)).toBe(1);
        expect(w.heads.get(touch.refId)).toBe(w.beforeKeep.get(touch.refId));
      } else {
        expect(w.undone.has(touch.refId)).toBe(false);
        expect(w.heads.get(touch.refId)).toBe(w.startHeads.get(touch.refId));
      }
    }
    expect(w.calls.filter(call => call.startsWith('move:'))).toEqual(['move:forgotten:20']);
    expect(w.calls.at(-1)).toBe('move:forgotten:20');
    // Kept first, one Undo per run, then the drafts' Holds.
    expect(w.calls.filter(call => call.startsWith('undo:'))).toEqual(['undo:run-a:0,1,5,6', 'undo:run-b:0,1,5,6']);
    const lastUndoEffect = Math.max(...w.calls.map((call, i) => (call.startsWith('undo:') || call.startsWith('append:')) ? i : -1));
    const firstDraftHold = w.calls.indexOf('hold:run-a:2');
    expect(firstDraftHold).toBeGreaterThan(lastUndoEffect);
  });

  it('leaves a kept photo whose Undo is refused exactly as it is, unheld and uncounted, and still puts back the rest', async () => {
    const touches = twentyTouches();
    const w = world(touches, { refuse: new Map([['photo-1', 'edited'], ['photo-11', 'editor-open']]) });
    const outcome = await forgetRememberedFix({ project: PROJECT, plan: plan(touches), putBack: true }, w.ports);
    expect(outcome.putBack).toBe(18);
    expect(outcome.notPutBack).toEqual([
      { refId: 'photo-1', why: 'edited', now: 'kept' },
      { refId: 'photo-11', why: 'editor-open', now: 'kept' },
    ]);
    expect(w.holds.has('photo-1')).toBe(false);
    expect(w.holds.has('photo-11')).toBe(false);
    expect(w.heads.get('photo-1')).toBe('kept:photo-1');
    expect(w.events.some(e => e.refId === 'photo-1')).toBe(false);
    expect(w.calls.at(-1)).toBe('move:forgotten:18');
  });

  it('never undoes a kept photo whose Hold could not be saved without pushing out another run, and counts it as not put back', async () => {
    const touches = twentyTouches();
    const w = world(touches, { noRoom: new Set(['run-b']) });
    const outcome = await forgetRememberedFix({ project: PROJECT, plan: plan(touches), putBack: true }, w.ports);
    // run-a: 4 kept and 6 drafts go back; run-b: 4 kept stay kept, 6 drafts stay drafts.
    expect(outcome.putBack).toBe(10);
    expect(outcome.notPutBack.filter(row => row.now === 'kept').map(row => row.refId)).toEqual(['photo-10', 'photo-11', 'photo-15', 'photo-16']);
    expect(outcome.notPutBack.filter(row => row.now === 'draft')).toHaveLength(6);
    expect(outcome.notPutBack.every(row => row.why === 'not-saved')).toBe(true);
    expect(w.calls.filter(call => call.startsWith('undo:'))).toEqual(['undo:run-a:0,1,5,6']);
    for (const refId of ['photo-10', 'photo-11', 'photo-15', 'photo-16']) expect(w.heads.get(refId)).toBe(`kept:${refId}`);
    expect(w.calls.at(-1)).toBe('move:forgotten:10');
  });

  it('also puts back drafts the applier finished after the dialog opened, before turning the choice off, and counts them', async () => {
    const touches = twentyTouches();
    const late: Touch = { fixId: 'fix-1', jobId: 'run-c', ordinal: 7, refId: 'photo-late', now: 'draft' };
    // photo-2 is already in the plan: read again, it is not held twice.
    const w = world([...touches, late], { lateDrafts: [late, { jobId: 'run-a', ordinal: 2, refId: 'photo-2', now: 'draft' }] });
    const outcome = await forgetRememberedFix({ project: PROJECT, plan: plan(touches), putBack: true }, w.ports);
    expect(outcome).toEqual({ forgotten: true, putBack: 21, notPutBack: [] });
    expect(w.holds.get('photo-late')).toBe(1);
    expect(w.holds.get('photo-2')).toBe(1);
    expect(w.calls.indexOf('hold:run-c:7')).toBeLessThan(w.calls.indexOf('move:forgotten:21'));
  });

  it('lists a photo whose Hold could not be saved as not saved and does not count it', async () => {
    const touches = twentyTouches();
    // photo-2 is a draft; photo-0 is kept and its Undo happened, so it is a draft now.
    const w = world(touches, { holdFails: new Set(['photo-2', 'photo-0']) });
    const outcome = await forgetRememberedFix({ project: PROJECT, plan: plan(touches), putBack: true }, w.ports);
    expect(outcome.putBack).toBe(18);
    expect(outcome.notPutBack).toEqual([
      { refId: 'photo-0', why: 'not-saved', now: 'draft' },
      { refId: 'photo-2', why: 'not-saved', now: 'draft' },
    ]);
    expect(w.calls.at(-1)).toBe('move:forgotten:18');
  });

  it('lists every kept photo of a run whose Undo failed outright as not saved, and goes on with the rest', async () => {
    const touches = twentyTouches();
    const w = world(touches, { undoThrows: new Set(['run-a']) });
    const outcome = await forgetRememberedFix({ project: PROJECT, plan: plan(touches), putBack: true }, w.ports);
    expect(outcome.notPutBack.map(row => row.refId)).toEqual(['photo-0', 'photo-1', 'photo-5', 'photo-6']);
    expect(outcome.notPutBack.every(row => row.why === 'not-saved' && row.now === 'kept')).toBe(true);
    expect(outcome.putBack).toBe(16);
    expect(w.holds.has('photo-0')).toBe(false);
  });

  it('Forget Only undoes nothing, holds nothing, and moves once with 0', async () => {
    const touches = twentyTouches();
    const w = world(touches);
    const outcome = await forgetRememberedFix({ project: PROJECT, plan: plan(touches), putBack: false }, w.ports);
    expect(outcome).toEqual({ forgotten: true, putBack: 0, notPutBack: [] });
    expect(w.calls).toEqual(['move:forgotten:0']);
  });

  it('reports what went back when the choice itself could not be turned off afterwards', async () => {
    const touches = twentyTouches();
    const w = world(touches, { moveRefused: true });
    const outcome = await forgetRememberedFix({ project: PROJECT, plan: plan(touches), putBack: true }, w.ports);
    expect(outcome).toEqual({ forgotten: false, putBack: 20, notPutBack: [] });
  });

  it('turns a thrown move into forgotten: false', async () => {
    const touches = twentyTouches();
    const w = world(touches);
    const ports: ForgetPorts = { ...w.ports, db: { ...w.ports.db, moveRememberedFix: async () => { throw new Error('made failure'); } } };
    expect((await forgetRememberedFix({ project: PROJECT, plan: plan(touches), putBack: false }, ports)).forgotten).toBe(false);
  });

  it('writes result-undone with cause forget-put-back, and not when that operation already has one', async () => {
    const touches = twentyTouches().slice(0, 2);
    const w = world(touches);
    // The catch-up already wrote photo-1's Undo.
    await w.ports.db.appendEvent({
      projectId: PROJECT.projectId, projectCreatedAt: PROJECT.projectCreatedAt, actor: 'person', refId: 'photo-1', jobId: 'run-a',
      type: 'result-undone', resultId: lookResultId('run-a', 1), operationId: 'op:photo-1', cause: 'undo',
    });
    await forgetRememberedFix({ project: PROJECT, plan: plan(touches), putBack: true }, w.ports);
    const undoneEvents = w.events.filter(e => e.type === 'result-undone');
    expect(undoneEvents.map(e => e.type === 'result-undone' && [e.refId, e.resultId, e.operationId, e.cause, e.actor, e.jobId])).toEqual([
      ['photo-1', 'method:run-a:1', 'op:photo-1', 'undo', 'person', 'run-a'],
      ['photo-0', 'method:run-a:0', 'op:photo-0', 'forget-put-back', 'person', 'run-a'],
    ]);
  });

  it('reports progress over every photo, ending at the total', async () => {
    const touches = twentyTouches();
    const w = world(touches);
    const seen: [number, number][] = [];
    await forgetRememberedFix({ project: PROJECT, plan: plan(touches), putBack: true, onProgress: (done, total) => seen.push([done, total]) }, w.ports);
    expect(seen[0]).toEqual([0, 20]);
    expect(seen.at(-1)).toEqual([20, 20]);
    expect(seen.every(([done], i) => i === 0 || done >= seen[i - 1]![0])).toBe(true);
  });

  it('takes no actor: only the person forgets', async () => {
    const touches = twentyTouches();
    const w = world(touches);
    // @ts-expect-error -- there is no `by`: the only caller is the person's button.
    await forgetRememberedFix({ project: PROJECT, plan: plan(touches), putBack: false, by: 'run' }, w.ports);
    expect(w.calls).toEqual(['move:forgotten:0']);
  });
});

describe('planForget', () => {
  it('ignores touches of other choices and repeats of one result', () => {
    const touches: Touch[] = [
      { fixId: 'fix-1', jobId: 'run-a', ordinal: 0, refId: 'p0', now: 'kept' },
      { fixId: 'fix-2', jobId: 'run-a', ordinal: 1, refId: 'p1', now: 'kept' },
      { fixId: 'fix-1', jobId: 'run-a', ordinal: 0, refId: 'p0', now: 'kept' },
      { fixId: 'fix-1', jobId: 'run-b', ordinal: 0, refId: 'p2', now: 'draft' },
    ];
    expect(plan(touches)).toEqual({
      fixId: 'fix-1',
      drafts: [{ jobId: 'run-b', ordinal: 0, refId: 'p2', now: 'draft' }],
      kept: [{ jobId: 'run-a', ordinal: 0, refId: 'p0', now: 'kept' }],
      exportedRefIds: [],
    });
  });

  it('names only kept photos as exported', () => {
    const touches: Touch[] = [
      { fixId: 'fix-1', jobId: 'run-a', ordinal: 0, refId: 'p0', now: 'kept' },
      { fixId: 'fix-1', jobId: 'run-a', ordinal: 1, refId: 'p1', now: 'draft' },
      { fixId: 'fix-2', jobId: 'run-a', ordinal: 2, refId: 'p2', now: 'kept' },
    ];
    expect(plan(touches, new Set(['p0', 'p1', 'p2'])).exportedRefIds).toEqual(['p0']);
  });
});

describe('Forget on a real record store', () => {
  let counter = 0;
  async function store() {
    counter += 1;
    const database = new AutomationJobsDatabase({ databaseName: `forget-${counter}`, indexedDb: new IDBFactory() });
    await database.list();
    const db = createProjectRecordDb(database, { now: Date.now, keyRange: IDBKeyRange });
    expect((await db.proposeRememberedFix({
      project: PROJECT, id: 'fix-1', scope: { kind: 'hold-reason', lookMethodId: 'look-1', reason: 'source-enlargement-required' },
      action: { kind: 'override', override: 'keep-size' }, origin: 'inferred', fromEventSeqs: [], by: 'person',
    })).ok).toBe(true);
    expect((await db.moveRememberedFix({ project: PROJECT, id: 'fix-1', to: 'active', by: 'person' })).ok).toBe(true);
    const kept = await db.appendEvent({
      projectId: PROJECT.projectId, projectCreatedAt: PROJECT.projectCreatedAt, actor: 'person', refId: 'photo-0', jobId: 'run-a', type: 'result-kept',
      resultId: lookResultId('run-a', 0), operationId: 'op:photo-0', basisDigest: null, intentDigest: null, outputDigest: null, resultClass: 'computed', appliedFixIds: [],
    });
    expect(kept.ok).toBe(true);
    return db;
  }
  const touches: Touch[] = [{ fixId: 'fix-1', jobId: 'run-a', ordinal: 0, refId: 'photo-0', now: 'kept' }];
  const ports = (db: ForgetPorts['db']): ForgetPorts => ({
    db, hold: () => true, holdRoom: () => true, draftsNow: async () => [],
    undoKept: async (_jobId, ordinals) => ordinals.map(ordinal => ({ ordinal, undone: true, refusal: null, operationId: 'op:photo-0' })),
  });
  const source: LookRunSource = {
    readRun: async () => ({ checks: [], parameters: null, look: { lookMethodId: 'look-1', lookContentDigest: H('3'), invocationDigest: H('4') },
      code: { implementationDigest: H('9'), catalogDigest: H('a') }, targets: [] }),
    listItems: async (): Promise<LookRunItemLike[]> => [{ ordinal: 0, documentRefId: 'photo-0', methodKeep: { operationId: 'op:photo-0', state: 'undone' } }],
    readItem: async () => null,
    replacementEpochOf: () => 0,
    resultIsCurrent: () => true,
  };
  const undoneEvents = async (db: Awaited<ReturnType<typeof store>>) =>
    (await db.readEventsOfPhoto(PROJECT, 'photo-0')).rows.flatMap(e => e.type === 'result-undone' ? [e.cause] : []);

  it('writes one result-undone and a final forgotten with the count, and the later catch-up adds no second one', async () => {
    const db = await store();
    const outcome = await forgetRememberedFix({ project: PROJECT, plan: planForget('fix-1', touches, new Set()), putBack: true }, ports(db));
    expect(outcome).toEqual({ forgotten: true, putBack: 1, notPutBack: [] });
    await catchUpLookRun(db, source, PROJECT, 'run-a');
    expect(await undoneEvents(db)).toEqual(['forget-put-back']);
    const fixes = (await db.readRememberedFixes(PROJECT)).rows;
    expect(fixes.map(fix => fix.state)).toEqual(['forgotten']);
    const forgotten = (await db.readEventsOfType(PROJECT, 'fix-forgotten')).rows;
    expect(forgotten.map(e => e.type === 'fix-forgotten' && [e.actor, e.putBack])).toEqual([['person', 1]]);
  });

  it('writes no second result-undone when the catch-up got there first', async () => {
    const db = await store();
    await catchUpLookRun(db, source, PROJECT, 'run-a');
    await forgetRememberedFix({ project: PROJECT, plan: planForget('fix-1', touches, new Set()), putBack: true }, ports(db));
    expect(await undoneEvents(db)).toEqual(['undo']);
  });

  it('cannot forget twice: the second press is refused and reported as not forgotten', async () => {
    const db = await store();
    const empty = planForget('fix-1', [], new Set());
    expect((await forgetRememberedFix({ project: PROJECT, plan: empty, putBack: false }, ports(db))).forgotten).toBe(true);
    expect((await forgetRememberedFix({ project: PROJECT, plan: empty, putBack: false }, ports(db))).forgotten).toBe(false);
  });
});

it('imports nothing from outside the record folder: the Holds list and the Undo come in through ports', () => {
  const source = readFileSync(fileURLToPath(new URL('./forgetRememberedFix.ts', import.meta.url)), 'utf8');
  const specifiers = [...source.matchAll(/^import[^;]*?from '([^']+)';/gms)].map(match => match[1]);
  expect(specifiers.length).toBeGreaterThan(0);
  expect(specifiers.every(specifier => specifier!.startsWith('./') && !specifier!.includes('/', 2))).toBe(true);
});
