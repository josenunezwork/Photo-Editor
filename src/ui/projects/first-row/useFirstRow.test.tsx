// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as FirstRowPolicy from '@/lib/automation/project/record/firstRowPolicy';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import { testEvidence, testVerifier } from '@/lib/automation/project/record/recordTestFixtures';
import { sampleOf, sampleSize } from '@/lib/automation/project/record/sampleOrder';
import { FIRST_ROW_COPY } from './firstRowCopy';
import { useFirstRow, type FirstRowInput } from './useFirstRow';

// The real policy, called through: the wrapper only remembers each plan's promise so a test can wait for it, and can
// hold one run's plan back so a test can let a newer one land first.
const plans = vi.hoisted(() => ({ pending: [] as Promise<unknown>[], heldBack: new Map<string, Promise<void>>() }));
vi.mock('@/lib/automation/project/record/firstRowPolicy', async importOriginal => {
  const real = await importOriginal<typeof FirstRowPolicy>();
  return { ...real, firstRowPlan: (input: Parameters<typeof real.firstRowPlan>[0]) => {
    const plan = (plans.heldBack.get(input.jobId) ?? Promise.resolve()).then(() => real.firstRowPlan(input));
    plans.pending.push(plan);
    return plan;
  } };
});
const policy = await vi.importActual<typeof FirstRowPolicy>('@/lib/automation/project/record/firstRowPolicy');

afterEach(() => { cleanup(); plans.pending.length = 0; plans.heldBack.clear(); });

interface Photo { readonly id: string; readonly title: string }
const idOf = (ordinal: number) => `p${ordinal}`;
const PHOTOS = new Map<string, Photo>(Array.from({ length: 400 }, (_, ordinal) => [idOf(ordinal), { id: idOf(ordinal), title: `Photo ${ordinal}` }]));
const targets = (count: number) => Array.from({ length: count }, (_, ordinal) => idOf(ordinal));
/** `ready` ready photos first, then each further count in the state named. */
function statesOf(ready: number, more: Readonly<Record<string, number>> = {}): Map<string, string> {
  const states = new Map<string, string>();
  let ordinal = 0;
  for (const [state, count] of [['ready', ready] as const, ...Object.entries(more)]) {
    for (let i = 0; i < count; i += 1) { states.set(idOf(ordinal), state); ordinal += 1; }
  }
  return states;
}
function input(change: Partial<FirstRowInput<Photo>> & { readonly states: ReadonlyMap<string, string> }): FirstRowInput<Photo> {
  return { jobId: 'job-1', defined: true, targetIds: targets(change.states.size), photoOf: id => PHOTOS.get(id), evidence: [], ...change };
}
const mount = (first: FirstRowInput<Photo>) => renderHook((props: FirstRowInput<Photo>) => useFirstRow(props), { initialProps: first });
/** Waits until every plan asked for so far has been worked out and taken in. */
async function settled(): Promise<void> {
  await act(async () => {
    await vi.dynamicImportSettled();
    for (let seen = -1; seen !== plans.pending.length;) { seen = plans.pending.length; await Promise.all(plans.pending); await Promise.resolve(); }
  });
}
const ids = (photos: readonly Photo[]) => photos.map(photo => photo.id);
/** The walk the policy gives these results, as photo ids. */
async function walkIds(jobId: string, resultOrdinals: readonly number[], evidence: readonly ResultEvidenceV1[] = []): Promise<string[]> {
  const plan = await policy.firstRowPlan({ jobId, resultOrdinals, facts: policy.firstRowFactsOf(evidence) });
  return plan.walk.map(entry => idOf(entry.ordinal));
}
const ordinals = (count: number) => Array.from({ length: count }, (_, ordinal) => ordinal);
/** `count` results of the run that its sample did not pick. */
async function outsideSample(jobId: string, results: number, count: number): Promise<number[]> {
  const sample = await sampleOf(jobId, ordinals(results));
  return ordinals(results).filter(ordinal => !sample.includes(ordinal)).slice(0, count);
}
/** A stored row per ordinal saying a logo was removed from that result. */
const logoRows = (jobId: string, at: readonly number[]) => at.map(ordinal =>
  testEvidence({ jobId, ordinal, resultId: `method:${jobId}:${ordinal}`, verifiers: [testVerifier({ id: 'logo-residual' })] }));

describe('useFirstRow: row, button or nothing', () => {
  it('gives nothing until the plan is in, then the row: ten ready photos in walk order from 24 ready', async () => {
    // 24 results give 8 spot checks; two results with a stated fact make the walk ten long.
    const evidence = logoRows('job-1', await outsideSample('job-1', 24, 2));
    const hook = mount(input({ states: statesOf(24), evidence }));
    // The plan arrives later than the states. Until then nothing is drawn, so the grid moves once.
    expect(hook.result.current.mode).toBe('none');
    expect(hook.result.current.rowIds.size).toBe(0);
    await settled();
    const view = hook.result.current;
    expect(view.mode).toBe('row');
    expect(view.row).toHaveLength(policy.FIRST_ROW_TILES);
    expect(view.row).toHaveLength(10);
    expect(ids(view.row)).toEqual(await walkIds('job-1', ordinals(24), evidence));
    expect([...view.rowIds]).toEqual(ids(view.row));
    expect(view.ready).toBe(24);
    expect(view.others).toBe(14);
    expect(view.spotChecks).toBe(8);
    expect(view.plan?.jobId).toBe('job-1');
  });

  it('draws only what the walk holds: 24 ready with no stated fact is a row of the 8 spot checks', async () => {
    const hook = mount(input({ states: statesOf(24) }));
    await settled();
    expect(hook.result.current.mode).toBe('row');
    expect(ids(hook.result.current.row)).toEqual(await walkIds('job-1', ordinals(24)));
    expect(hook.result.current.row).toHaveLength(8);
    expect(hook.result.current.others).toBe(16);
  });

  it('draws at most ten of a longer walk: 156 ready', async () => {
    const hook = mount(input({ states: statesOf(156) }));
    await settled();
    const walk = await walkIds('job-1', ordinals(156));
    expect(walk).toHaveLength(13);
    expect(ids(hook.result.current.row)).toEqual(walk.slice(0, 10));
    expect(hook.result.current.ready).toBe(156);
    expect(hook.result.current.others).toBe(146);
    expect(hook.result.current.spotChecks).toBe(13);
  });

  it('gives the button from 7 to 23 ready, counting the spot checks over every result, not over what is ready', async () => {
    // 23 ready and 100 kept: 123 results, so ten spot checks (8 would be the count over the 23).
    const hook = mount(input({ states: statesOf(23, { kept: 100 }) }));
    await settled();
    expect(hook.result.current.mode).toBe('button');
    expect(hook.result.current.spotChecks).toBe(sampleSize(123));
    expect(hook.result.current.spotChecks).toBe(10);
    expect(sampleSize(23)).toBe(8);
    expect(hook.result.current.row).toEqual([]);
    expect(hook.result.current.rowIds.size).toBe(0);
    expect(hook.result.current.plan?.sampleSize).toBe(10);
    hook.rerender(input({ states: statesOf(7) }));
    await settled();
    expect(hook.result.current.mode).toBe('button');
    expect(hook.result.current.spotChecks).toBe(7);
  });

  it('gives nothing under 7 ready, with the plan in', async () => {
    const hook = mount(input({ states: statesOf(24) }));
    await settled();
    expect(hook.result.current.mode).toBe('row');
    // The same 24 results, 18 of them kept by now: six ready.
    hook.rerender(input({ states: statesOf(6, { kept: 18 }) }));
    await settled();
    expect(hook.result.current.mode).toBe('none');
    expect(hook.result.current.ready).toBe(6);
    expect(hook.result.current.plan).toBeNull();
  });

  it('gives nothing while the run works or an Ask set owns the grid, at any count, and asks for no plan', async () => {
    for (const ready of [6, 23, 24, 156]) {
      const hook = mount(input({ states: statesOf(ready), defined: false }));
      await settled();
      expect(hook.result.current.mode, String(ready)).toBe('none');
      expect(hook.result.current.rowIds.size).toBe(0);
      hook.unmount();
    }
    expect(plans.pending).toHaveLength(0);
    // And it goes at once when the grid is handed over.
    const hook = mount(input({ states: statesOf(156) }));
    await settled();
    expect(hook.result.current.mode).toBe('row');
    hook.rerender(input({ states: statesOf(156), defined: false }));
    expect(hook.result.current.mode).toBe('none');
    const noJob = mount(input({ states: statesOf(156), jobId: null }));
    await settled();
    expect(noJob.result.current.mode).toBe('none');
  });
});

describe('useFirstRow: a result leaves the row when the person decides it', () => {
  it.each(['kept', 'held'])('a row photo that turns %s leaves, the eleventh in the walk comes in last, and the plan is the same plan', async state => {
    const start = statesOf(156);
    const hook = mount(input({ states: start }));
    await settled();
    const before = hook.result.current;
    const walk = await walkIds('job-1', ordinals(156));
    expect(ids(before.row)).toEqual(walk.slice(0, 10));
    const asked = plans.pending.length;

    const gone = walk[3]!;
    const after = new Map(start).set(gone, state);
    hook.rerender(input({ states: after }));
    // At once: the row never shows a photo that is no longer ready.
    expect(ids(hook.result.current.row)).toEqual([...walk.slice(0, 3), ...walk.slice(4, 11)]);
    expect(hook.result.current.rowIds.has(gone)).toBe(false);
    expect(hook.result.current.captions.has(gone)).toBe(false);
    expect(hook.result.current.ready).toBe(155);
    expect(hook.result.current.others).toBe(145);
    await settled();
    // Deciding a result moves nothing in or out of the sample: no new plan is even asked for.
    expect(plans.pending).toHaveLength(asked);
    expect(hook.result.current.plan).toBe(before.plan);
    expect(hook.result.current.plan?.policyDigest).toBe(before.plan?.policyDigest);
    expect(hook.result.current.plan?.policyDigest).toBe(await policy.firstRowPolicyDigest());
    expect(ids(hook.result.current.row)).toEqual([...walk.slice(0, 3), ...walk.slice(4, 11)]);
  });

  it('shortens the row as the walk runs out, and draws nothing once no photo of the walk is ready', async () => {
    const start = statesOf(156);
    const hook = mount(input({ states: start }));
    await settled();
    const walk = await walkIds('job-1', ordinals(156));
    const fiveLeft = new Map(start);
    for (const id of walk.slice(0, 8)) fiveLeft.set(id, 'kept');
    hook.rerender(input({ states: fiveLeft }));
    expect(ids(hook.result.current.row)).toEqual(walk.slice(8));
    expect(hook.result.current.others).toBe(156 - 8 - 5);
    const noneLeft = new Map(fiveLeft);
    for (const id of walk.slice(8)) noneLeft.set(id, 'held');
    // 143 are still ready, but no heading stands over an empty line.
    hook.rerender(input({ states: noneLeft }));
    expect(hook.result.current.mode).toBe('none');
    expect(hook.result.current.ready).toBe(143);
  });
});

describe('useFirstRow: captions', () => {
  it('captions a photo by the stated fact in its evidence, and one that is only in the sample "Spot check"', async () => {
    const sample = await sampleOf('job-1', ordinals(40));
    const [outside] = await outsideSample('job-1', 40, 1) as [number];
    const evidence = logoRows('job-1', [outside]);
    const hook = mount(input({ states: statesOf(40), evidence }));
    await settled();
    const view = hook.result.current;
    expect(view.mode).toBe('row');
    // The stated fact comes first in the walk, though the sample never picked this photo.
    expect(view.row[0]?.id).toBe(idOf(outside));
    expect(view.captions.get(idOf(outside))).toBe('Logo removed');
    expect(view.captions.get(idOf(outside))).toBe(FIRST_ROW_COPY.captions['logo-removed']);
    const spot = idOf(sample[0]!);
    expect(view.rowIds.has(spot)).toBe(true);
    expect(view.captions.get(spot)).toBe('Spot check');
    expect([...view.captions.keys()]).toEqual(ids(view.row));
    expect(new Set(view.captions.values())).toEqual(new Set(['Logo removed', 'Spot check']));
  });

  it('reads no fact from another run\'s evidence row', async () => {
    const evidence = logoRows('job-0', [2]);
    const hook = mount(input({ states: statesOf(40), evidence }));
    await settled();
    expect(new Set(hook.result.current.captions.values())).toEqual(new Set(['Spot check']));
  });
});

describe('useFirstRow: the grid does not jump', () => {
  it('keeps the row on screen while a newer evidence row is planned, then shows the new plan', async () => {
    const [outside] = await outsideSample('job-1', 40, 1) as [number];
    const hook = mount(input({ states: statesOf(40) }));
    await settled();
    const first = hook.result.current;
    expect(first.rowIds.has(idOf(outside))).toBe(false);

    const evidence = logoRows('job-1', [outside]);
    hook.rerender(input({ states: statesOf(40), evidence }));
    // Not 'none' for a frame: the same view object, still the last plan's row.
    expect(hook.result.current).toBe(first);
    await settled();
    expect(hook.result.current.mode).toBe('row');
    expect(hook.result.current.row[0]?.id).toBe(idOf(outside));
    expect(hook.result.current.plan).not.toBe(first.plan);
  });

  it('never shows one run\'s plan for another run', async () => {
    const hook = mount(input({ states: statesOf(40) }));
    await settled();
    expect(hook.result.current.plan?.jobId).toBe('job-1');
    hook.rerender(input({ states: statesOf(40), jobId: 'job-2' }));
    expect(hook.result.current.mode).toBe('none');
    expect(hook.result.current.plan).toBeNull();
    await settled();
    expect(hook.result.current.mode).toBe('row');
    expect(hook.result.current.plan?.jobId).toBe('job-2');
    expect(ids(hook.result.current.row)).toEqual(await walkIds('job-2', ordinals(40)));
  });

  it('drops an older plan that arrives after a newer one', async () => {
    let release = (): void => undefined;
    plans.heldBack.set('job-1', new Promise<void>(resolve => { release = resolve; }));
    const hook = mount(input({ states: statesOf(40) }));
    // Before the first run's plan lands, the run changes, and the second run's plan lands first.
    hook.rerender(input({ states: statesOf(40), jobId: 'job-2' }));
    await waitFor(() => { expect(hook.result.current.mode).toBe('row'); });
    expect(hook.result.current.plan?.jobId).toBe('job-2');
    // The first run's plan was asked for and is still held back.
    expect(plans.pending.length).toBeGreaterThanOrEqual(1);
    release();
    await settled();
    expect(hook.result.current.mode).toBe('row');
    expect(hook.result.current.plan?.jobId).toBe('job-2');
  });

  it('returns the same view object while its content is the same, whatever the identity of what the page hands in', async () => {
    const states = statesOf(40);
    const hook = mount(input({ states }));
    await settled();
    const first = hook.result.current;
    // A new `photoOf` arrow, a new target list and a copied states map with the same content.
    hook.rerender(input({ states: new Map(states), photoOf: id => PHOTOS.get(id), targetIds: targets(40) }));
    expect(hook.result.current).toBe(first);
    expect(hook.result.current.rowIds).toBe(first.rowIds);
    // A photo object that changed (a rename) is a new row.
    const renamed = { ...first.row[0]!, title: 'Renamed' };
    hook.rerender(input({ states, photoOf: id => (id === renamed.id ? renamed : PHOTOS.get(id)) }));
    expect(hook.result.current).not.toBe(first);
    expect(hook.result.current.row[0]).toBe(renamed);
  });
});

describe('useFirstRow: a search or filter hides photos', () => {
  it('fills the row from the ready photos the page shows and counts "the other N" over what is shown', async () => {
    const walk = await walkIds('job-1', ordinals(156));
    const notInWalk = targets(156).find(id => !walk.includes(id))!;
    const hidden = new Set([walk[0]!, walk[1]!, notInWalk]);
    const hook = mount(input({ states: statesOf(156), photoOf: id => (hidden.has(id) ? undefined : PHOTOS.get(id)) }));
    await settled();
    const view = hook.result.current;
    expect(view.mode).toBe('row');
    const shownWalk = walk.filter(id => !hidden.has(id));
    expect(ids(view.row)).toEqual(shownWalk.slice(0, 10));
    expect(view.row).toHaveLength(10);
    // The run's count stays the run's; the divider's count is what is under it.
    expect(view.ready).toBe(156);
    expect(view.others).toBe(156 - 3 - 10);
  });

  it('gives nothing when every photo of the walk is hidden', async () => {
    const hook = mount(input({ states: statesOf(60), photoOf: () => undefined }));
    await settled();
    expect(hook.result.current.mode).toBe('none');
  });
});

describe('first row: the record code stays an on-demand chunk', () => {
  const STATIC_VALUE_IMPORT = /^import\s+(?!type\b)[^;]*from\s+['"][^'"]*\/project\/record\/[^'"]*['"]/m;
  const SOURCES = ['useFirstRow.ts', 'FirstRow.tsx', 'firstRowCopy.ts'].map(file => ({ file, source: readFileSync(`src/ui/projects/first-row/${file}`, 'utf8') }));

  it.each(SOURCES)('$file imports only types from the record', ({ source }) => {
    expect(source.length).toBeGreaterThan(500);
    expect(STATIC_VALUE_IMPORT.test(source)).toBe(false);
  });

  it('loads the policy with import(), in the hook only', () => {
    const loads = SOURCES.map(({ file, source }) => ({ file, loads: source.match(/import\(\s*['"][^'"]+['"]\s*\)/g) ?? [] }));
    expect(loads).toEqual([
      { file: 'useFirstRow.ts', loads: ["import('@/lib/automation/project/record/firstRowPolicy')"] },
      { file: 'FirstRow.tsx', loads: [] },
      { file: 'firstRowCopy.ts', loads: [] },
    ]);
  });

  it('would catch a static import of the policy', () => {
    expect(STATIC_VALUE_IMPORT.test("import { firstRowPlan } from '@/lib/automation/project/record/firstRowPolicy';")).toBe(true);
    expect(STATIC_VALUE_IMPORT.test("import { FIRST_ROW_TILES, type FirstRowPlanV1 } from '@/lib/automation/project/record/firstRowPolicy';")).toBe(true);
    expect(STATIC_VALUE_IMPORT.test("import type { FirstRowPlanV1 } from '@/lib/automation/project/record/firstRowPolicy';")).toBe(false);
  });
});
