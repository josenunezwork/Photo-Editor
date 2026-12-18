import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import type { ContextHoldReason } from '@/lib/automation/project/context/contextTypes';
import {
  applyRememberedAfterRun, bindRunAtStart, boundFixesFor, turnOnRememberedChoice,
  type ApplyPorts, type HeldItem,
} from './applyRememberedFixes';
import type { RememberedOverride } from './rememberLedger';
import type { RunLimitsV1 } from './lookStates';
import type { RecordWrite } from './projectRecordDb';
import type { NewRecordEvent, RecordEventV1 } from './recordEvents';
import { decodeRunBinding, fixSetDigestOf, type RunBindingV1, type RunBoundFixV1 } from './recordStores';
import { H, PROJECT } from './recordTestFixtures';
import {
  DENIED_ADJUSTMENT_REASONS, actionDigestOf, type RememberedFixActionV1, type RememberedFixScopeV1, type RememberedFixState,
  type RememberedFixV1,
} from './rememberedFix';

const TOO_SMALL: ContextHoldReason = 'source-enlargement-required';
const LOOK = 'look-1';
const JOB = 'job-1';
const PERSON: RunLimitsV1 = { startedBy: 'person', leavesDevice: false, spendCeilingMicros: 0 };
const DENIED = [...DENIED_ADJUSTMENT_REASONS] as ContextHoldReason[];

/** A row built by hand: it skips the store's decoder, so a denied pair can sit in it as if a bug had let it through. */
async function fixRow(input: {
  readonly id?: string; readonly reason?: ContextHoldReason; readonly action?: RememberedFixActionV1;
  readonly state?: RememberedFixState; readonly look?: string;
}): Promise<RememberedFixV1> {
  const scope: RememberedFixScopeV1 = { kind: 'hold-reason', lookMethodId: input.look ?? LOOK, reason: input.reason ?? TOO_SMALL };
  const action = input.action ?? { kind: 'override', override: 'keep-size' };
  return {
    v: 1, ...PROJECT, id: input.id ?? 'fix-a', scope, action, actionDigest: await actionDigestOf(scope, action), origin: 'inferred',
    fromEventSeqs: [1], state: input.state ?? 'active', createdAt: 10, stateAt: 10, appliesTo: 'photos-without-a-kept-result',
    confirmEachRun: action.kind === 'use-original' || action.kind === 'leave-out',
  };
}

const bound = (fix: RememberedFixV1, confirmedThisRun = false): RunBoundFixV1 =>
  ({ id: fix.id, scope: fix.scope, action: fix.action, actionDigest: fix.actionDigest, confirmedThisRun });

async function bindingOf(fixes: readonly RunBoundFixV1[], limits: RunLimitsV1 = PERSON): Promise<RunBindingV1> {
  return {
    v: 1, jobId: JOB, ...PROJECT, lookMethodId: LOOK, lookContentDigest: H('3'), limits, fixes,
    fixSetDigest: await fixSetDigestOf(fixes), scope: null, createdAt: 20,
  };
}

const read = <T>(rows: readonly T[]) => ({ rows, unreadable: 0, truncated: false });

interface World {
  binding: RunBindingV1 | null;
  unreadable?: boolean;
  fixes: RememberedFixV1[];
  events: RecordEventV1[];
  held: HeldItem[];
  kept: Set<string>;
  decided: Set<number>;
  refuseAppendFor?: ReadonlySet<number>;
  /** Ordinals resolve does not promote (another tab got there first). */
  notPromoted?: ReadonlySet<number>;
  /** Forget pressed: after this many marks, or while resolve runs. */
  forgetAfterMarks?: number;
  forgetDuringResolve?: boolean;
}

function portsOf(world: World) {
  const log: string[] = [];
  const resolveCalls: { override: RememberedOverride; ordinals: readonly number[] }[] = [];
  const appended: NewRecordEvent[] = [];
  const holds: string[] = [];
  const forget = () => { world.fixes = world.fixes.map(fix => ({ ...fix, state: 'forgotten' as const })); };
  let seq = world.events.reduce((max, event) => Math.max(max, event.seq), 0);
  const ports: ApplyPorts = {
    db: {
      readRunBinding: async () => ({ row: world.binding, unreadable: world.unreadable ?? false }),
      readRememberedFixes: async () => read(world.fixes),
      readEventsOfType: async (_project, type) => read(world.events.filter(event => event.type === type)),
      appendEvent: async (event): Promise<RecordWrite<RecordEventV1>> => {
        log.push(`append:${(event as { ordinal?: number }).ordinal}`);
        if (event.type === 'choice-made' && world.refuseAppendFor?.has(event.ordinal)) return { ok: false, refusal: 'illegal-row' };
        appended.push(event);
        if (world.forgetAfterMarks !== undefined && appended.length >= world.forgetAfterMarks) forget();
        const row = { ...event, v: 1, seq: ++seq, at: 30, installId: 'c'.repeat(32) } as RecordEventV1;
        world.events.push(row);
        return { ok: true, value: row };
      },
    },
    heldItems: async () => world.held,
    keptRefIds: async () => world.kept,
    decidedOrdinals: async () => world.decided,
    resolve: async (_jobId, override, ordinals) => {
      log.push(`resolve:${ordinals.join(',')}`);
      resolveCalls.push({ override, ordinals: [...ordinals] });
      if (world.forgetDuringResolve) forget();
      return ordinals.filter(ordinal => !world.notPromoted?.has(ordinal));
    },
    hold: (jobId, ordinal, refId) => { holds.push(`${jobId}:${ordinal}:${refId}`); return true; },
  };
  return { ports, log, resolveCalls, appended, holds };
}

const held = (ordinal: number, reason: string = TOO_SMALL, refId = `ref-${ordinal}`): HeldItem => ({ ordinal, refId, failureTokens: [reason] });
const run = (world: World) => {
  const parts = portsOf(world);
  return { ...parts, outcome: applyRememberedAfterRun({ project: PROJECT, jobId: JOB }, parts.ports) };
};

function recordingDb(rows: RememberedFixV1[]) {
  const calls: string[] = [];
  return {
    calls,
    db: {
      readRememberedFixes: vi.fn(async () => { calls.push('read'); return read(rows); }),
      proposeRememberedFix: vi.fn(async (input: Parameters<NonNullable<Parameters<typeof turnOnRememberedChoice>[1]['proposeRememberedFix']>>[0]) => {
        calls.push(`propose:${input.id}:${input.by}`);
        const row = { ...(await fixRow({ id: input.id, reason: input.scope.kind === 'hold-reason' ? input.scope.reason : TOO_SMALL, action: input.action })), state: 'proposed' as const };
        rows.push(row);
        return { ok: true as const, value: row };
      }),
      moveRememberedFix: vi.fn(async (input: { id: string; to: string; by: string }) => {
        calls.push(`move:${input.id}:${input.to}:${input.by}`);
        const row = rows.find(fix => fix.id === input.id)!;
        return { ok: true as const, value: { ...row, state: 'active' as const } };
      }),
    },
  };
}

const turnOn = (reason: ContextHoldReason, override: RememberedOverride, db: ReturnType<typeof recordingDb>['db']) =>
  turnOnRememberedChoice({ project: PROJECT, lookMethodId: LOOK, reason, override, fromEventSeqs: [2, 5], now: 40 }, db);

describe('turning a choice on', () => {
  it('has five never-adjust reasons to check', () => {
    expect(DENIED).toHaveLength(5);
  });

  for (const reason of DENIED) {
    it(`refuses a choice for "${reason}" and attempts no write`, async () => {
      const { db, calls } = recordingDb([]);
      await expect(turnOn(reason, 'keep-size', db)).resolves.toEqual({ ok: false, why: 'refused' });
      expect(calls).toEqual([]);
    });
  }

  it('refuses leaving text out, though the table allows it for its reason', async () => {
    const { db, calls } = recordingDb([]);
    const outcome = await turnOnRememberedChoice({
      project: PROJECT, lookMethodId: LOOK, reason: 'margin-text', override: 'margin-text-leave-out' as RememberedOverride, fromEventSeqs: [], now: 1,
    }, db);
    expect(outcome).toEqual({ ok: false, why: 'refused' });
    expect(calls).toEqual([]);
  });

  it('proposes and activates as the person, with an id from the action digest', async () => {
    const { db, calls } = recordingDb([]);
    const outcome = await turnOn(TOO_SMALL, 'smaller-result', db);
    expect(outcome.ok).toBe(true);
    const digest = await actionDigestOf({ kind: 'hold-reason', lookMethodId: LOOK, reason: TOO_SMALL }, { kind: 'override', override: 'smaller-result' });
    const id = `${digest.slice(0, 24)}.0`;
    expect(calls).toEqual(['read', `propose:${id}:person`, `move:${id}:active:person`]);
    expect(db.proposeRememberedFix.mock.calls[0]![0]).toMatchObject({ origin: 'inferred', fromEventSeqs: [2, 5] });
  });

  it('says already-on when that reason of the look already has an active choice', async () => {
    const { db, calls } = recordingDb([await fixRow({ action: { kind: 'override', override: 'smaller-result' } })]);
    await expect(turnOn(TOO_SMALL, 'keep-size', db)).resolves.toEqual({ ok: false, why: 'already-on' });
    expect(calls).toEqual(['read']);
  });

  it('reuses a proposed row of the same choice', async () => {
    const scope = { kind: 'hold-reason', lookMethodId: LOOK, reason: TOO_SMALL } as const;
    const digest = await actionDigestOf(scope, { kind: 'override', override: 'keep-size' });
    const { db, calls } = recordingDb([await fixRow({ id: 'proposed-1', state: 'proposed' })]);
    expect((await fixRow({})).actionDigest).toBe(digest);
    await turnOn(TOO_SMALL, 'keep-size', db);
    expect(calls).toEqual(['read', 'move:proposed-1:active:person']);
  });

  it('after a Forget the new row takes a new id', async () => {
    const digest = (await fixRow({})).actionDigest;
    const forgotten = await fixRow({ id: `${digest.slice(0, 24)}.0`, state: 'forgotten' });
    const { db } = recordingDb([forgotten]);
    const outcome = await turnOn(TOO_SMALL, 'keep-size', db);
    expect(outcome.ok && outcome.fix.id).toBe(`${digest.slice(0, 24)}.1`);
    expect(outcome.ok && outcome.fix.id).not.toBe(forgotten.id);
  });

  it('a refused write is not-saved and nothing is moved', async () => {
    const { db, calls } = recordingDb([]);
    db.proposeRememberedFix.mockResolvedValueOnce({ ok: false, refusal: 'fixes-full' } as never);
    await expect(turnOn(TOO_SMALL, 'keep-size', db)).resolves.toEqual({ ok: false, why: 'not-saved' });
    expect(calls.some(call => call.startsWith('move'))).toBe(false);
  });
});

describe('binding a run', () => {
  it('keeps only active choices of this look, sorted, never confirmed, and the row decodes', async () => {
    const rows = [
      await fixRow({ id: 'b', reason: TOO_SMALL }),
      await fixRow({ id: 'a', reason: 'margin-text', action: { kind: 'use-original' } }),
      await fixRow({ id: 'c', state: 'proposed' }),
      await fixRow({ id: 'd', state: 'forgotten' }),
      await fixRow({ id: 'e', look: 'look-2' }),
    ];
    const fixes = boundFixesFor(rows, LOOK);
    expect(fixes.map(fix => fix.id)).toEqual(['a', 'b']);
    expect(fixes.every(fix => fix.confirmedThisRun === false)).toBe(true);
    expect(decodeRunBinding(await bindingOf(fixes))).not.toBeNull();
  });

  const bindInput = { project: PROJECT, jobId: JOB, lookMethodId: LOOK, lookContentDigest: H('3'), limits: PERSON, now: 20 };

  it('writes a row the decoder accepts', async () => {
    const rows = [await fixRow({})];
    const writeRunBinding = vi.fn(async (row: RunBindingV1) => ({ ok: true as const, value: row }));
    const outcome = await bindRunAtStart(bindInput, { readRememberedFixes: async () => read(rows), writeRunBinding, readRunBinding: async () => ({ row: null, unreadable: false }) });
    expect(outcome.status).toBe('bound');
    expect(decodeRunBinding(writeRunBinding.mock.calls[0]![0])).toEqual(writeRunBinding.mock.calls[0]![0]);
  });

  it('already-written returns the stored binding', async () => {
    const stored = await bindingOf([]);
    const outcome = await bindRunAtStart(bindInput, {
      readRememberedFixes: async () => read([await fixRow({})]),
      writeRunBinding: async () => ({ ok: false, refusal: 'already-written' }),
      readRunBinding: async () => ({ row: stored, unreadable: false }),
    });
    expect(outcome).toEqual({ status: 'bound', binding: stored });
  });

  it('another refusal is not-bound', async () => {
    const outcome = await bindRunAtStart(bindInput, {
      readRememberedFixes: async () => read([]),
      writeRunBinding: async () => ({ ok: false, refusal: 'record-full' }),
      readRunBinding: async () => { throw new Error('not read'); },
    });
    expect(outcome).toEqual({ status: 'not-bound' });
  });
});

describe('applying after the run', () => {
  it('makes drafts for held photos of the reason, marking each before resolve', async () => {
    const fix = await fixRow({});
    const world: World = { binding: await bindingOf([bound(fix)]), fixes: [fix], events: [], held: [held(2), held(0), held(1, 'margin-text')], kept: new Set(), decided: new Set() };
    const { outcome, log, appended } = run(world);
    expect(await outcome).toEqual({ status: 'applied', applied: [{ fixId: 'fix-a', ordinal: 0 }, { fixId: 'fix-a', ordinal: 2 }], skipped: 0 });
    expect(log).toEqual(['append:0', 'append:2', 'resolve:0,2']);
    expect(appended[0]).toMatchObject({ actor: 'remembered', type: 'choice-made', refId: 'ref-0', jobId: JOB, ordinal: 0, reason: TOO_SMALL, outcome: 'keep-size' });
  });

  for (const reason of DENIED) {
    it(`a bound choice for "${reason}" applies to nothing and appends nothing`, async () => {
      const fix = await fixRow({ reason });
      const world: World = { binding: await bindingOf([bound(fix)]), fixes: [fix], events: [], held: [held(0, reason), held(1, reason)], kept: new Set(), decided: new Set() };
      const { outcome, appended, resolveCalls } = run(world);
      expect((await outcome).applied).toEqual([]);
      expect(appended).toEqual([]);
      expect(resolveCalls).toEqual([]);
    });
  }

  for (const kind of ['use-original', 'leave-out'] as const) {
    it(`a run nobody started applies no ${kind}`, async () => {
      const fix = await fixRow({ action: { kind } });
      // Built by hand: the decoder would refuse a confirmed choice on a watched-folder run.
      const binding = await bindingOf([bound(fix, true)], { startedBy: 'watch-folder', leavesDevice: false, spendCeilingMicros: 0 });
      const world: World = { binding, fixes: [fix], events: [], held: [held(0)], kept: new Set(), decided: new Set() };
      const { outcome, appended, resolveCalls } = run(world);
      expect(await outcome).toEqual({ status: 'nothing-bound', applied: [], skipped: 0 });
      expect(appended).toEqual([]);
      expect(resolveCalls).toEqual([]);
    });
  }

  for (const startedBy of ['watch-folder', 'schedule'] as const) {
    it(`a ${startedBy} run makes no draft with a remembered override`, async () => {
      const fix = await fixRow({});
      const binding = await bindingOf([bound(fix)], { startedBy, leavesDevice: false, spendCeilingMicros: 0 });
      const world: World = { binding, fixes: [fix], events: [], held: [held(0), held(1)], kept: new Set(), decided: new Set() };
      const { outcome, appended, resolveCalls } = run(world);
      expect(await outcome).toEqual({ status: 'nothing-bound', applied: [], skipped: 0 });
      expect(appended).toEqual([]);
      expect(resolveCalls).toEqual([]);
    });

    it(`a binding that says 'person' is not trusted when the record says the run was started by ${startedBy}`, async () => {
      const fix = await fixRow({});
      const started = {
        ...PROJECT, v: 1, seq: 1, at: 5, installId: 'c'.repeat(32), actor: 'run', refId: null, jobId: JOB, type: 'run-started',
        lookMethodId: LOOK, lookContentDigest: H('3'), targetCount: 2, startedBy,
      } as RecordEventV1;
      const world: World = { binding: await bindingOf([bound(fix)]), fixes: [fix], events: [started], held: [held(0)], kept: new Set(), decided: new Set() };
      const { outcome, appended, resolveCalls } = run(world);
      expect(await outcome).toEqual({ status: 'nothing-bound', applied: [], skipped: 0 });
      expect(appended).toEqual([]);
      expect(resolveCalls).toEqual([]);
    });
  }

  it('a person-started run that may send a photo makes no remembered draft', async () => {
    const fix = await fixRow({});
    const binding = await bindingOf([bound(fix)], { startedBy: 'person', leavesDevice: { recipient: 'r', what: 'crop' }, spendCeilingMicros: 0 });
    const { outcome, appended } = run({ binding, fixes: [fix], events: [], held: [held(0)], kept: new Set(), decided: new Set() });
    expect((await outcome).status).toBe('nothing-bound');
    expect(appended).toEqual([]);
  });

  it('a person-started run with use-original not confirmed applies nothing', async () => {
    const fix = await fixRow({ action: { kind: 'use-original' } });
    const world: World = { binding: await bindingOf([bound(fix, false)]), fixes: [fix], events: [], held: [held(0)], kept: new Set(), decided: new Set() };
    const { outcome, appended } = run(world);
    expect(await outcome).toEqual({ status: 'nothing-bound', applied: [], skipped: 0 });
    expect(appended).toEqual([]);
  });

  it('a confirmed use-original on a person-started run is counted as skipped, never applied', async () => {
    const fix = await fixRow({ action: { kind: 'use-original' } });
    const world: World = { binding: await bindingOf([bound(fix, true)]), fixes: [fix], events: [], held: [held(0)], kept: new Set(), decided: new Set() };
    const { outcome, appended } = run(world);
    expect(await outcome).toEqual({ status: 'nothing-bound', applied: [], skipped: 1 });
    expect(appended).toEqual([]);
  });

  it('a choice forgotten after the binding was written is not applied', async () => {
    const fix = await fixRow({});
    const world: World = { binding: await bindingOf([bound(fix)]), fixes: [{ ...fix, state: 'forgotten' }], events: [], held: [held(0)], kept: new Set(), decided: new Set() };
    const { outcome, appended } = run(world);
    expect((await outcome).status).toBe('nothing-bound');
    expect(appended).toEqual([]);
  });

  it('a missing binding gives no-binding', async () => {
    const { outcome } = run({ binding: null, fixes: [], events: [], held: [held(0)], kept: new Set(), decided: new Set() });
    expect(await outcome).toEqual({ status: 'no-binding', applied: [], skipped: 0 });
  });

  it('an unreadable binding gives no-binding', async () => {
    const { outcome } = run({ binding: null, unreadable: true, fixes: [], events: [], held: [held(0)], kept: new Set(), decided: new Set() });
    expect((await outcome).status).toBe('no-binding');
  });

  it('a refused mark drops that photo from resolve', async () => {
    const fix = await fixRow({});
    const world: World = {
      binding: await bindingOf([bound(fix)]), fixes: [fix], events: [], held: [held(0), held(1)], kept: new Set(), decided: new Set(), refuseAppendFor: new Set([0]),
    };
    const { outcome, resolveCalls } = run(world);
    expect(await outcome).toEqual({ status: 'applied', applied: [{ fixId: 'fix-a', ordinal: 1 }], skipped: 1 });
    expect(resolveCalls).toEqual([{ override: 'keep-size', ordinals: [1] }]);
  });

  it('a photo another tab promoted first is skipped, not retried', async () => {
    const fix = await fixRow({});
    const world: World = {
      binding: await bindingOf([bound(fix)]), fixes: [fix], events: [], held: [held(0), held(1)], kept: new Set(), decided: new Set(), notPromoted: new Set([1]),
    };
    const { outcome, resolveCalls } = run(world);
    expect(await outcome).toEqual({ status: 'applied', applied: [{ fixId: 'fix-a', ordinal: 0 }], skipped: 1 });
    expect(resolveCalls).toHaveLength(1);
  });

  it('a second call appends nothing and resolves nothing', async () => {
    const fix = await fixRow({});
    const world: World = { binding: await bindingOf([bound(fix)]), fixes: [fix], events: [], held: [held(0), held(1)], kept: new Set(), decided: new Set() };
    await run(world).outcome;
    const second = run(world);
    expect(await second.outcome).toEqual({ status: 'applied', applied: [], skipped: 0 });
    expect(second.appended).toEqual([]);
    expect(second.resolveCalls).toEqual([]);
  });

  it('skips decided photos and photos held for more than the one reason', async () => {
    const fix = await fixRow({});
    const world: World = {
      binding: await bindingOf([bound(fix)]), fixes: [fix], events: [],
      held: [held(0), held(1), { ordinal: 2, refId: 'ref-2', failureTokens: [TOO_SMALL, 'margin-text'] }], kept: new Set(), decided: new Set([1]),
    };
    const { outcome } = run(world);
    expect((await outcome).applied.map(entry => entry.ordinal)).toEqual([0]);
  });

  it('Forget pressed between marks: no photo is marked or drafted after it', async () => {
    const fix = await fixRow({});
    const world: World = {
      binding: await bindingOf([bound(fix)]), fixes: [fix], events: [], held: [held(0), held(1), held(2)], kept: new Set(), decided: new Set(), forgetAfterMarks: 1,
    };
    const { outcome, appended, resolveCalls, holds } = run(world);
    // The one draft made was made after its choice was forgotten, so it is held, not counted.
    expect(await outcome).toEqual({ status: 'applied', applied: [], skipped: 3 });
    expect(appended.map(event => (event as { ordinal: number }).ordinal)).toEqual([0]);
    expect(resolveCalls).toEqual([{ override: 'keep-size', ordinals: [0] }]);
    expect(holds).toEqual([`${JOB}:0:ref-0`]);
  });

  it('Forget pressed while drafts are made: every draft that arrives afterwards is held and none is counted', async () => {
    const fix = await fixRow({});
    const world: World = {
      binding: await bindingOf([bound(fix)]), fixes: [fix], events: [], held: [held(0), held(1)], kept: new Set(), decided: new Set(), forgetDuringResolve: true,
    };
    const { outcome, holds } = run(world);
    expect(await outcome).toEqual({ status: 'applied', applied: [], skipped: 2 });
    expect(holds).toEqual([`${JOB}:0:ref-0`, `${JOB}:1:ref-1`]);
  });

  it('stops when aborted, with nothing written after', async () => {
    const fix = await fixRow({});
    const world: World = { binding: await bindingOf([bound(fix)]), fixes: [fix], events: [], held: [held(0)], kept: new Set(), decided: new Set() };
    const { ports, appended } = portsOf(world);
    const controller = new AbortController();
    controller.abort();
    const outcome = await applyRememberedAfterRun({ project: PROJECT, jobId: JOB, signal: controller.signal }, ports);
    expect(outcome.status).toBe('stopped');
    expect(appended).toEqual([]);
  });
});

describe('Bar A: never a photo with a kept result', () => {
  /** A small seeded generator, so a failure names its seed. */
  function random(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
  }

  it('across 200 made runs, resolve never sees a kept ref or a kept ordinal', async () => {
    const fix = await fixRow({});
    const binding = await bindingOf([bound(fix)]);
    let appliedTotal = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const next = random(seed);
      const count = 1 + Math.floor(next() * 12);
      const heldItems: HeldItem[] = [];
      const kept = new Set<string>();
      const keptHere = new Set<number>();
      const decided = new Set<number>();
      for (let ordinal = 0; ordinal < count; ordinal++) {
        const refId = `ref-${Math.floor(next() * 8)}`;
        const roll = next();
        if (roll < 0.1) { kept.add(refId); keptHere.add(ordinal); continue; } // kept here: never listed as held
        if (roll < 0.35) kept.add(refId);                                    // held here, kept in another run
        else if (roll < 0.5) decided.add(ordinal);
        heldItems.push({ ordinal, refId, failureTokens: [next() < 0.8 ? TOO_SMALL : 'margin-text'] });
      }
      const world: World = { binding, fixes: [fix], events: [], held: heldItems, kept, decided };
      const { outcome, resolveCalls } = run(world);
      const result = await outcome;
      appliedTotal += result.applied.length;
      const refOf = new Map(heldItems.map(item => [item.ordinal, item.refId] as const));
      for (const call of resolveCalls) {
        for (const ordinal of call.ordinals) {
          expect(kept.has(refOf.get(ordinal)!), `seed ${seed}`).toBe(false);
          expect(keptHere.has(ordinal), `seed ${seed}`).toBe(false);
          expect(decided.has(ordinal), `seed ${seed}`).toBe(false);
        }
      }
    }
    // The guards let ordinary photos through: the feature does something.
    expect(appliedTotal).toBeGreaterThan(0);
  });
});

describe('where the rules live', () => {
  it('imports only record/ and context/ modules (and the digest type)', () => {
    const source = readFileSync(fileURLToPath(new URL('./applyRememberedFixes.ts', import.meta.url)), 'utf8');
    const from = [...source.matchAll(/from '([^']+)'/g)].map(match => match[1]!);
    expect(from.length).toBeGreaterThan(0);
    for (const path of from) {
      expect(path.startsWith('./') || path.startsWith('@/lib/automation/project/context/') || path === '@/lib/automation/core/digest', path).toBe(true);
    }
  });
});
