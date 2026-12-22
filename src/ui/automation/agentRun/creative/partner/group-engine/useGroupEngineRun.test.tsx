// @vitest-environment jsdom
import { useSyncExternalStore } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeneralImageSpendLedgerSnapshot } from '@/lib/automation/generalImage/types';
import { pickFirstMember } from '@/lib/automation/project/groupEngine';
import { lastGroupSend } from '@/lib/automation/project/groupEngine/groupSendRecord';
import type { AskProjectRepeatPlan } from '@/ui/automation/agentRun/creative/partner/askProjectRepeatFix';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import type { AskSetTileView } from '@/ui/automation/agentRun/creative/partner/useAskSetController';
import type { GroupEngineSendSink, GroupEngineSetPort } from './groupEngineSetPort';
import { useGroupEngineRun } from './useGroupEngineRun';

const KEY = 'consent-key-1';
const PROJECT = 'project';

function tile(refId: string, ordinal: number): AskSetTileView {
  return {
    id: `tile-${refId}`, ordinal, name: `Photo ${refId}`, projectId: PROJECT, projectRefId: refId, tabId: null,
    status: 'needs-engine', beforeUrl: `blob:before-${refId}`, afterUrl: null, checked: false, skipped: false,
    isReferenceSource: false, hasFace: false, isBlurry: false, matteConfidence: 'none', warmthScore: 0,
    brightnessScore: 0, note: '', busyAction: null, canUndo: false,
  };
}

type Settle = 'ok' | 'fail' | 'question' | 'draft-only' | 'hold';

/**
 * A made set with the controller's rules that matter here: startEngine sends every queued, un-skipped tile with no
 * open task, under the one key; skip toggles are refused while a run is out; a draft keeps its task open.
 */
class MadeSet {
  tiles: AskSetTileView[];
  engineRunning = false;
  engineSpend: GeneralImageSpendLedgerSnapshot | null = null;
  readonly log: string[] = [];
  /** Per startEngine call: the refIds it found queued and un-skipped (what it sent). */
  readonly starts: { readonly key: string; readonly sent: readonly string[] }[] = [];
  stops = 0;
  heads = new Map<string, string>();
  auto: (refId: string) => Settle = () => 'hold';
  /** How the next startEngine refuses, as the controller can: silently, or with its allowance-spent error tiles. */
  refuse: 'silent' | 'allowance' | null = null;
  private open = new Set<string>();
  private finish: (() => void) | null = null;
  private listeners = new Set<() => void>();
  private snapshot: GroupEngineSetPort['view'];

  constructor(refIds: readonly string[]) {
    this.tiles = refIds.map((refId, index) => tile(refId, index + 1));
    for (const refId of refIds) this.heads.set(refId, `head-${refId}`);
    this.snapshot = this.makeView();
  }

  private makeView(): GroupEngineSetPort['view'] {
    return { tiles: this.tiles, engineRunning: this.engineRunning, engineSpend: this.engineSpend, projectId: PROJECT };
  }

  emit(): void {
    this.snapshot = this.makeView();
    for (const listener of this.listeners) listener();
  }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getView = () => this.snapshot;

  patch(refId: string, change: Partial<AskSetTileView>): void {
    this.tiles = this.tiles.map(item => item.projectRefId === refId ? { ...item, ...change } : item);
  }

  add(refId: string): void {
    this.tiles = [...this.tiles, tile(refId, this.tiles.length + 1)];
    this.heads.set(refId, `head-${refId}`);
    this.emit();
  }

  toggleSkipTile = (tileId: string) => {
    this.log.push(`toggle:${tileId}`);
    const before = this.tiles.find(item => item.id === tileId);
    if (!before || (before.status === 'needs-engine' && (this.engineRunning || before.engineTaskOpen))) return;
    this.tiles = this.tiles.map(item => item.id === tileId ? { ...item, skipped: !item.skipped } : item);
    this.emit();
  };

  /** Runs at the start of the next startEngine call, before it picks its targets (a tile queued in between). */
  beforeStart: (() => void) | null = null;

  startEngine = (consentKey: string, onlyTileIds?: ReadonlySet<string>): Promise<void> => {
    this.log.push(`start:${consentKey}`);
    const before = this.beforeStart;
    this.beforeStart = null;
    before?.();
    const targets = this.tiles.filter(item => item.status === 'needs-engine' && !item.skipped && !item.engineTaskOpen
      && (!onlyTileIds || onlyTileIds.has(item.id)));
    this.starts.push({ key: consentKey, sent: targets.map(item => item.projectRefId!) });
    if (this.engineRunning || consentKey !== KEY || targets.length === 0) return Promise.resolve();
    const refuse = this.refuse;
    this.refuse = null;
    if (refuse === 'allowance') {
      for (const target of targets) this.patch(target.projectRefId!, { status: 'error', engineRetry: false, note: 'Spent' });
      this.emit();
    }
    if (refuse) return Promise.resolve();
    for (const target of targets) {
      this.open.add(target.projectRefId!);
      this.patch(target.projectRefId!, { engineTaskOpen: true });
    }
    this.engineRunning = true;
    this.emit();
    const done = new Promise<void>(resolve => { this.finish = resolve; });
    for (const target of targets) {
      const how = this.auto(target.projectRefId!);
      if (how !== 'hold') queueMicrotask(() => { this.settle(target.projectRefId!, how); });
    }
    return done;
  };

  settle(refId: string, how: Exclude<Settle, 'hold'>): void {
    if (!this.open.delete(refId)) return;
    if (how === 'ok') this.patch(refId, { engineDraft: true, afterUrl: `blob:result-${refId}` });
    // As the controller does: the draft lands with no picture; the picture comes later, from an async preview.
    else if (how === 'draft-only') this.patch(refId, { engineDraft: true, afterUrl: null });
    else if (how === 'fail') this.patch(refId, { status: 'error', engineTaskOpen: false, engineRetry: true });
    else this.patch(refId, { engineQuestion: { text: 'Which one?', intentRevision: 1 } });
    if (this.open.size === 0) this.end();
    this.emit();
  }

  private end(): void {
    this.engineRunning = false;
    const finish = this.finish;
    this.finish = null;
    finish?.();
  }

  stop = () => {
    this.log.push('stop');
    this.stops += 1;
    for (const refId of this.open) this.patch(refId, { engineTaskOpen: false });
    this.open.clear();
    this.end();
    this.emit();
  };

  inspectTile100 = async (tileId: string) => { this.log.push(`inspect:${tileId}`); };

  startCount(): number {
    return this.log.filter(entry => entry.startsWith('start:')).length;
  }
}

const refs = (count: number) => Array.from({ length: count }, (_, index) => `photo-${String(index + 1).padStart(2, '0')}`);

function consentPlan(refIds: readonly string[]): AskProjectRepeatPlan {
  return { kind: 'needs-consent', needsConsent: true, projectId: PROJECT, jobId: 'job-1', reason: 'overlay-text',
    words: 'remove the price sticker', refIds, count: refIds.length, total: null };
}

const COST: AskSetEngineCostSummary = {
  connectionState: 'connected', perPhotoCostMicros: 40_000, spendingLimitMicros: 1_400_000, onOpenEngine: () => undefined,
  recipients: 'Engine / model', sharePreviews: true, imageServiceEnabled: false, consentKey: KEY,
};

interface Props {
  readonly plan: AskProjectRepeatPlan | null;
  readonly engineCost: AskSetEngineCostSummary | null;
}

function mount(made: MadeSet, plan: AskProjectRepeatPlan | null, sink?: GroupEngineSendSink) {
  return renderHook((props: Props) => {
    const view = useSyncExternalStore(made.subscribe, made.getView);
    const set: GroupEngineSetPort = { view, toggleSkipTile: made.toggleSkipTile, startEngine: made.startEngine,
      stop: made.stop, inspectTile100: made.inspectTile100 };
    return useGroupEngineRun({ plan: props.plan, set, engineCost: props.engineCost,
      headKeyOf: refId => made.heads.get(refId) ?? null, ...(sink ? { sink } : {}), now: () => 1 });
  }, { initialProps: { plan, engineCost: COST } as Props });
}

type Mounted = ReturnType<typeof mount>;

async function approveAndShowFirst(made: MadeSet, hook: Mounted, how: Exclude<Settle, 'hold'> = 'ok') {
  act(() => { hook.result.current.approve(); });
  await waitFor(() => expect(made.startCount()).toBe(1));
  const first = made.starts[0]!.sent[0]!;
  await act(async () => { made.settle(first, how); });
  if (how === 'ok') {
    // The card's picture of the first result loaded: what lets the rest go.
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('first-shown'));
    act(() => { hook.result.current.firstShown(`blob:result-${first}`); });
    expect(hook.result.current.card?.first?.shown).toBe(true);
  }
  return first;
}

afterEach(cleanup);

describe('useGroupEngineRun', () => {
  it('is not governing for an on-device plan or no plan, and never touches the set', async () => {
    const made = new MadeSet(refs(3));
    const devicePlan: AskProjectRepeatPlan = { kind: 'set', needsConsent: false, projectId: PROJECT, jobId: 'job-1',
      reason: 'overlay-text', words: 'put it on white', refIds: refs(3), count: 3 };
    const hook = mount(made, devicePlan);
    await act(async () => {
      hook.result.current.approve();
      hook.result.current.release();
      hook.result.current.stopHere('person');
      hook.result.current.openFirst();
    });
    expect(hook.result.current).toMatchObject({ governing: false, locked: false, card: null, board: null });
    hook.rerender({ plan: null, engineCost: COST });
    await act(async () => { hook.result.current.approve(); });
    expect(hook.result.current.governing).toBe(false);
    expect(made.log).toEqual([]);
  });

  it('names the queued photos before approval and sends nothing until Approve', async () => {
    const made = new MadeSet(refs(12));
    made.patch('photo-05', { skipped: true });
    made.emit();
    const hook = mount(made, consentPlan(refs(12)));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    const card = hook.result.current.card!;
    expect(card.phase).toBe('offered');
    expect(card.members.map(member => member.refId)).toEqual(refs(12).filter(refId => refId !== 'photo-05'));
    expect(card).toMatchObject({ recipients: 'Engine / model', mostMicros: 1_400_000, limitMicros: 1_400_000, refusal: null, notSent: 11 });
    expect(hook.result.current.board).toMatchObject({ projectId: PROJECT, jobId: 'job-1', phase: 'offered', count: 11 });
    expect(hook.result.current.governing).toBe(true);
    expect(hook.result.current.locked).toBe(false);
    expect(made.log).toEqual([]);
  });

  it('approve with 12 members starts the engine once with onlyTileIds for pickFirstMember\'s photo and leaves the other 11 un-skipped and waiting', async () => {
    const made = new MadeSet(refs(12));
    const hook = mount(made, consentPlan(refs(12)));
    act(() => { hook.result.current.approve(); });
    await waitFor(() => expect(made.startCount()).toBe(1));
    const first = await pickFirstMember('job-1', refs(12));
    expect(made.log).toEqual([`start:${KEY}`]);
    expect(made.starts[0]!.sent).toEqual([first]);
    expect(made.tiles.every(item => !item.skipped)).toBe(true);
    expect(hook.result.current.waitingTileIds).toEqual(new Set(refs(12).filter(refId => refId !== first).map(refId => `tile-${refId}`)));
    expect(hook.result.current.locked).toBe(true);
    expect(hook.result.current.card?.phase).toBe('first-sending');
  });

  it('a tile queued between the driver\'s check and the send (a Retry click) is not sent under the approval', async () => {
    const made = new MadeSet(refs(6));
    made.patch('photo-06', { skipped: true });
    made.emit();
    const hook = mount(made, consentPlan(refs(6)));
    // At the send, another member is un-skipped, as a Retry on its tile would.
    made.beforeStart = () => {
      const other = made.tiles.find(item => item.skipped && item.status === 'needs-engine');
      if (other) made.tiles = made.tiles.map(item => item.id === other.id ? { ...item, skipped: false } : item);
    };
    act(() => { hook.result.current.approve(); });
    await waitFor(() => expect(made.startCount()).toBe(1));
    expect(made.starts[0]!.sent).toHaveLength(1);
  });

  it.each(['ok', 'fail', 'question'] as const)('before release, a first that settles %s leaves startEngine called once', async how => {
    const made = new MadeSet(refs(12));
    const hook = mount(made, consentPlan(refs(12)));
    await approveAndShowFirst(made, hook, how);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(made.startCount()).toBe(1);
    expect(made.tiles.filter(item => item.engineTaskOpen)).toHaveLength(how === 'fail' ? 0 : 1);
    expect(hook.result.current.card?.phase).toBe(how === 'ok' ? 'first-shown' : how === 'fail' ? 'stopped' : 'first-sending');
    if (how === 'fail') expect(made.stops).toBe(1);
  });

  it('a first result whose picture arrives late: no release until the picture exists and was reported shown', async () => {
    const made = new MadeSet(refs(6));
    const hook = mount(made, consentPlan(refs(6)));
    act(() => { hook.result.current.approve(); });
    await waitFor(() => expect(made.startCount()).toBe(1));
    const first = made.starts[0]!.sent[0]!;
    await act(async () => { made.settle(first, 'draft-only'); });
    // The result exists: the run is at first-shown, but nothing is on screen yet.
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('first-shown'));
    expect(hook.result.current.card?.first).toMatchObject({ resultUrl: null, shown: false });
    act(() => { hook.result.current.firstShown('blob:anything'); });
    act(() => { hook.result.current.release(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(made.startCount()).toBe(1);
    expect(hook.result.current.card?.phase).toBe('first-shown');
    // The picture arrives; a report for another picture is not this one.
    await act(async () => { made.patch(first, { afterUrl: `blob:result-${first}` }); made.emit(); });
    expect(hook.result.current.card?.first).toMatchObject({ resultUrl: `blob:result-${first}`, shown: false });
    act(() => { hook.result.current.firstShown('blob:other'); });
    act(() => { hook.result.current.release(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(made.startCount()).toBe(1);
    // Shown: now, and only now, the rest may go.
    act(() => { hook.result.current.firstShown(`blob:result-${first}`); });
    expect(hook.result.current.card?.first?.shown).toBe(true);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    expect(hook.result.current.card?.phase).toBe('rest-sending');
  });

  it('a draft while the first is still out is not yet back', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    act(() => { hook.result.current.approve(); });
    await waitFor(() => expect(made.startCount()).toBe(1));
    const first = made.starts[0]!.sent[0]!;
    // An in-between candidate with its picture, while the engine is still working on it.
    await act(async () => { made.patch(first, { engineDraft: true, afterUrl: `blob:middle-${first}` }); made.emit(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(hook.result.current.card?.phase).toBe('first-sending');
    await act(async () => { made.settle(first, 'ok'); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('first-shown'));
  });

  it('release sends the rest two at a time on the same key; every call finds at most two queued members', async () => {
    const made = new MadeSet(refs(12));
    made.auto = () => 'ok';
    const hook = mount(made, consentPlan(refs(12)));
    const first = await approveAndShowFirst(made, hook);
    expect(hook.result.current.card?.first).toMatchObject({ refId: first, resultUrl: `blob:result-${first}` });
    act(() => { hook.result.current.openFirst(); });
    expect(made.log).toContain(`inspect:tile-${first}`);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('done'));
    expect(made.startCount()).toBe(7);
    expect(made.starts.every(start => start.key === KEY && start.sent.length <= 2)).toBe(true);
    expect(made.starts.map(start => start.sent.length)).toEqual([1, 2, 2, 2, 2, 2, 1]);
    expect(new Set(made.starts.flatMap(start => start.sent))).toEqual(new Set(refs(12)));
    expect(hook.result.current.card).toMatchObject({ cameBack: 12, failed: 0, notSent: 0 });
    expect(hook.result.current.locked).toBe(false);
    expect(made.stops).toBe(0);
  });

  it('two failures in a row in the first batch of the rest: no more sends, the set stopped once, 9 not sent', async () => {
    const made = new MadeSet(refs(12));
    const hook = mount(made, consentPlan(refs(12)));
    await approveAndShowFirst(made, hook);
    made.auto = () => 'fail';
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('stopped'));
    made.auto = () => 'ok';
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(made.startCount()).toBe(2);
    expect(made.stops).toBe(1);
    expect(hook.result.current.card).toMatchObject({ notSent: 9, failed: 2, cameBack: 1, stop: { cause: 'two-failures' } });
  });

  const changes: readonly [string, (made: MadeSet, hook: Mounted, plan: AskProjectRepeatPlan) => void][] = [
    ['members-changed', made => {
      const other = made.tiles.find(item => !item.engineTaskOpen && item.status === 'needs-engine' && item.projectRefId)!;
      made.heads.set(other.projectRefId!, 'head-moved');
    }],
    ['recipients-changed', (_made, hook, plan) => { hook.rerender({ plan, engineCost: { ...COST, recipients: 'Another / model' } }); }],
    ['limit-changed', (_made, hook, plan) => { hook.rerender({ plan, engineCost: { ...COST, spendingLimitMicros: 9_000_000 } }); }],
    ['connection-changed', (_made, hook, plan) => { hook.rerender({ plan, engineCost: { ...COST, consentKey: 'consent-key-2' } }); }],
  ];
  it.each(changes)('a changed approval (%s) between the first and release sends nothing more', async (why, change) => {
    const made = new MadeSet(refs(12));
    made.auto = () => 'ok';
    const plan = consentPlan(refs(12));
    const hook = mount(made, plan);
    await approveAndShowFirst(made, hook);
    change(made, hook, plan);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('stopped'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(made.startCount()).toBe(1);
    expect(hook.result.current.card?.stop).toEqual({ cause: 'approval-void', why });
    expect(made.stops).toBe(1);
  });

  it('a change during the rest stops before the next batch', async () => {
    const made = new MadeSet(refs(6));
    const plan = consentPlan(refs(6));
    const hook = mount(made, plan);
    await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    hook.rerender({ plan, engineCost: { ...COST, recipients: 'Another / model' } });
    await act(async () => { for (const refId of made.starts[1]!.sent) made.settle(refId, 'ok'); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('stopped'));
    expect(made.startCount()).toBe(2);
    expect(hook.result.current.card?.stop).toEqual({ cause: 'approval-void', why: 'recipients-changed' });
  });

  it('a photo queued after approval stays un-skipped, is excluded from onlyTileIds, and is still unsent at done', async () => {
    // The plan names 13 photos; only 12 are in the set at approval. The 13th arrives later, un-skipped.
    const made = new MadeSet(refs(12));
    made.auto = () => 'ok';
    const hook = mount(made, consentPlan(refs(13)));
    act(() => { hook.result.current.approve(); });
    await waitFor(() => expect(made.startCount()).toBe(1));
    act(() => { made.add('photo-13'); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('first-shown'));
    act(() => { hook.result.current.firstShown(hook.result.current.card!.first!.resultUrl!); });
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBeGreaterThan(2));
    act(() => { made.add('photo-14'); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('done'));
    const approved = new Set(refs(12));
    expect(made.starts.every(start => start.sent.length > 0 && start.sent.length <= 2 && start.sent.every(refId => approved.has(refId)))).toBe(true);
    expect(made.starts.flatMap(start => start.sent)).toHaveLength(12);
    // Both are still queued with no task and never marked skipped: never sent.
    for (const late of ['photo-13', 'photo-14']) {
      expect(made.tiles.find(item => item.projectRefId === late)).toMatchObject({ status: 'needs-engine', skipped: false });
      expect(made.tiles.find(item => item.projectRefId === late)?.engineTaskOpen).toBeUndefined();
    }
    expect(hook.result.current.card?.members.map(member => member.refId)).not.toContain('photo-13');
  });

  it('a batch member skipped before the next batch stops the run with nothing more sent', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    const first = await approveAndShowFirst(made, hook);
    const other = refs(4).find(refId => refId !== first)!;
    act(() => { made.patch(other, { skipped: true }); made.emit(); });
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('stopped'));
    expect(made.startCount()).toBe(1);
    expect(hook.result.current.card?.stop).toEqual({ cause: 'approval-void', why: 'members-changed' });
  });

  it('stopHere("not-right") during the rest: no further startEngine', async () => {
    const made = new MadeSet(refs(12));
    const hook = mount(made, consentPlan(refs(12)));
    await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    act(() => { hook.result.current.stopHere('not-right'); });
    made.auto = () => 'ok';
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(made.startCount()).toBe(2);
    expect(made.stops).toBe(1);
    expect(hook.result.current.card).toMatchObject({ phase: 'stopped', stop: { cause: 'not-right' }, cameBack: 1, failed: 0, stoppedWithEngine: 2, notSent: 9 });
  });

  it('during rest-sending with 2 in flight, a queued 4th photo stays un-skipped and waiting its turn while a person-skipped photo stays skipped', async () => {
    const made = new MadeSet(refs(5));
    made.patch('photo-05', { skipped: true });
    made.emit();
    const hook = mount(made, consentPlan(refs(4)));
    await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    const inFlight = new Set(made.starts[1]!.sent);
    expect(inFlight.size).toBe(2);
    const waitingRef = refs(4).find(refId => refId !== hook.result.current.card?.first?.refId && !inFlight.has(refId))!;
    expect(made.log.filter(entry => entry.startsWith('toggle:'))).toEqual([]);
    expect(made.tiles.find(item => item.projectRefId === waitingRef)?.skipped).toBe(false);
    expect(made.tiles.find(item => item.projectRefId === 'photo-05')?.skipped).toBe(true);
    expect(hook.result.current.waitingTileIds).toEqual(new Set([`tile-${waitingRef}`]));
    // Stopping clears waitingTileIds without leaving the unsent 4th photo marked skipped.
    act(() => { hook.result.current.stopHere('person'); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('stopped'));
    expect(hook.result.current.waitingTileIds.size).toBe(0);
    expect(made.tiles.find(item => item.projectRefId === waitingRef)?.skipped).toBe(false);
    expect(made.tiles.find(item => item.projectRefId === 'photo-05')?.skipped).toBe(true);
  });

  it('stop during rest with 2 in flight and 1 queued accounts for all 4 photos, and updates if a stopped photo comes back or fails', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    const inFlight = made.starts[1]!.sent;
    expect(inFlight).toHaveLength(2);
    act(() => { hook.result.current.stopHere('not-right'); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('stopped'));
    expect(hook.result.current.card).toMatchObject({ cameBack: 1, failed: 0, stoppedWithEngine: 2, notSent: 1 });
    // A late result on one of the stopped photos moves it out of stoppedWithEngine into cameBack.
    await act(async () => { made.patch(inFlight[0]!, { engineDraft: true, afterUrl: `blob:late-${inFlight[0]!}` }); made.emit(); });
    expect(hook.result.current.card).toMatchObject({ cameBack: 2, failed: 0, stoppedWithEngine: 1, notSent: 1 });
    // A late error on the other moves it into failed, keeping every photo accounted for.
    await act(async () => { made.patch(inFlight[1]!, { status: 'error', engineRetry: true }); made.emit(); });
    expect(hook.result.current.card).toMatchObject({ cameBack: 2, failed: 1, stoppedWithEngine: 0, notSent: 1 });
  });

  it('stop during first-sending counts the dispatched first photo as stopped with the image engine, not unsent', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    act(() => { hook.result.current.approve(); });
    await waitFor(() => expect(made.startCount()).toBe(1));
    act(() => { hook.result.current.stopHere('person'); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('stopped'));
    expect(hook.result.current.card).toMatchObject({ cameBack: 0, failed: 0, stoppedWithEngine: 1, notSent: 3 });
  });

  it('card spentMicros matches settled spend without unconfirmed holds', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    await approveAndShowFirst(made, hook);
    made.engineSpend = { assignmentId: 'a', allowanceMicros: 3_500_000, settledMicros: 0, heldMicros: 0,
      unconfirmedMicros: 1_000, unmatchedMicros: 0, remainingMicros: 3_499_000, calls: [] };
    act(() => { made.emit(); });
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    act(() => { hook.result.current.stopHere('not-right'); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('stopped'));
    expect(hook.result.current.card?.spentMicros).toBe(0);
    // Settled and unmatched receipts do count, matching the set's spend line.
    made.engineSpend = { assignmentId: 'a', allowanceMicros: 3_500_000, settledMicros: 12_000, heldMicros: 0,
      unconfirmedMicros: 1_000, unmatchedMicros: 3_000, remainingMicros: 3_484_000, calls: [] };
    act(() => { made.emit(); });
    expect(hook.result.current.card?.spentMicros).toBe(15_000);
  });

  it('the sink gets one sent per member sent and one spent at the end', async () => {
    const made = new MadeSet(refs(5));
    made.auto = () => 'ok';
    const sent: string[] = [];
    const spent: unknown[] = [];
    const hook = mount(made, consentPlan(refs(5)), { sent: input => { sent.push(input.refId); expect(input).toMatchObject({ sentTo: 'Engine / model', whole: false }); },
      spent: input => { spent.push(input); } });
    const first = await approveAndShowFirst(made, hook);
    // The set's assignment was new at approval (no spend known then): all of it is the group's.
    made.engineSpend = { assignmentId: 'a', allowanceMicros: 0, settledMicros: 50_000, heldMicros: 0, unconfirmedMicros: 0,
      unmatchedMicros: 2_000, remainingMicros: 1_348_000, calls: [] };
    act(() => { made.emit(); });
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('done'));
    expect(sent).toHaveLength(5);
    expect(new Set(sent)).toEqual(new Set(refs(5)));
    expect(sent[0]).toBe(first);
    expect(spent).toEqual([expect.objectContaining({ settledMicros: 52_000, limitMicros: 1_400_000, photos: 5, ended: 'done', jobId: 'job-1' })]);
    expect(hook.result.current.card?.mostMicros).toBe(1_348_000);
  });

  it.each(['silent', 'allowance'] as const)('a first send the set refuses (%s) writes no sent row and says it was not taken', async refuse => {
    const made = new MadeSet(refs(12));
    made.refuse = refuse;
    const sent: string[] = [];
    const hook = mount(made, consentPlan(refs(12)), { sent: input => { sent.push(input.refId); }, spent: () => undefined });
    act(() => { hook.result.current.approve(); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('stopped'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(made.startCount()).toBe(1);
    expect(sent).toEqual([]);
    expect(hook.result.current.card).toMatchObject({ stop: { cause: 'refused' }, notSent: 12, cameBack: 0, failed: 0 });
  });

  it('a rest batch the set refuses stops the run; only what really went has a sent row', async () => {
    const made = new MadeSet(refs(6));
    const sent: string[] = [];
    const hook = mount(made, consentPlan(refs(6)), { sent: input => { sent.push(input.refId); }, spent: () => undefined });
    const first = await approveAndShowFirst(made, hook);
    made.refuse = 'silent';
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('stopped'));
    expect(made.startCount()).toBe(2);
    expect(sent).toEqual([first]);
    expect(hook.result.current.card).toMatchObject({ stop: { cause: 'refused' }, notSent: 5 });
  });

  it('spent counts only the group, waits for calls still out after a Stop, and is corrected upward, never down', async () => {
    const made = new MadeSet(refs(6));
    const ledger = (settled: number, held: number, unconfirmed = 0) => ({ assignmentId: 'a', allowanceMicros: 0, settledMicros: settled,
      heldMicros: held, unconfirmedMicros: unconfirmed, unmatchedMicros: 0, remainingMicros: 1_000_000, calls: [] });
    // The set's assignment had already cost 30,000 before this group was approved (an earlier run of the same set).
    made.engineSpend = ledger(30_000, 0);
    made.emit();
    const spent: { settledMicros: number; ended: string; photos: number }[] = [];
    const sentRows: Record<string, unknown>[] = [];
    const spentRows: Record<string, unknown>[] = [];
    let seq = 0;
    const hook = mount(made, consentPlan(refs(6)), {
      sent: input => { sentRows.push({ v: 1, projectCreatedAt: 1, installId: 'c'.repeat(32), actor: 'person', seq: ++seq, at: seq * 100, type: 'sent', ...input }); },
      spent: input => { spent.push(input); spentRows.push({ v: 1, projectCreatedAt: 1, installId: 'c'.repeat(32), actor: 'person', seq: ++seq, at: seq * 100, refId: null, type: 'spent', ...input }); },
    });
    await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    act(() => { made.engineSpend = ledger(70_000, 40_000); made.emit(); });
    act(() => { hook.result.current.stopHere('not-right'); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('stopped'));
    // Calls are still held after the Stop: no row yet, so the board never shows the lower figure.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(spent).toEqual([]);
    act(() => { made.engineSpend = ledger(100_000, 0, 5_000); made.emit(); });
    await waitFor(() => expect(spent).toHaveLength(1));
    // Saved row counts unconfirmed calls so it is never too low; card shows confirmed + unmatched only.
    expect(spent[0]).toMatchObject({ settledMicros: 75_000, ended: 'stopped', photos: 3 });
    expect(hook.result.current.card?.spentMicros).toBe(70_000);
    expect(lastGroupSend(sentRows, spentRows, 'job-1')?.spentMicros).toBe(75_000);
    // A late settlement raises it: a corrected row. A lower reading writes nothing.
    act(() => { made.engineSpend = ledger(110_000, 0); made.emit(); });
    await waitFor(() => expect(spent).toHaveLength(2));
    expect(spent[1]).toMatchObject({ settledMicros: 80_000 });
    expect(lastGroupSend(sentRows, spentRows, 'job-1')?.spentMicros).toBe(80_000);
    act(() => { made.engineSpend = ledger(90_000, 0); made.emit(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(spent).toHaveLength(2);
  });

  it('unmounting in first-shown drops the run; a new plan object starts at offered with nothing sent', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    await approveAndShowFirst(made, hook);
    expect(hook.result.current.card?.phase).toBe('first-shown');
    hook.unmount();
    const again = mount(made, consentPlan(refs(4)));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(again.result.current.card?.phase).toBe('offered');
    expect(made.startCount()).toBe(1);
    // A new press in the same mount starts again too.
    const fresh = consentPlan(refs(4));
    again.rerender({ plan: fresh, engineCost: COST });
    expect(again.result.current.card?.phase).toBe('offered');
  });

  it('the board says what has actually gone: the first only, then the count the set dispatched; one object per change', async () => {
    const made = new MadeSet(refs(12));
    const plan = consentPlan(refs(12));
    const live = mount(made, plan);
    const before = live.result.current.board;
    live.rerender({ plan, engineCost: { ...COST } });
    expect(live.result.current.board).toBe(before);
    expect(before).toMatchObject({ phase: 'offered', count: 12, sent: 0 });
    act(() => { live.result.current.approve(); });
    await waitFor(() => expect(made.startCount()).toBe(1));
    expect(live.result.current.board).toMatchObject({ phase: 'first-sending', count: 12, sent: 1, cameBack: 0 });
    const first = made.starts[0]!.sent[0]!;
    await act(async () => { made.settle(first, 'ok'); });
    await waitFor(() => expect(live.result.current.board?.phase).toBe('first-shown'));
    act(() => { live.result.current.firstShown(`blob:result-${first}`); });
    act(() => { live.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    expect(live.result.current.board).toMatchObject({ phase: 'rest-sending', count: 12, sent: 3, cameBack: 1 });
  });

  it('a finished run whose set was closed (results discarded) publishes no board line', async () => {
    const made = new MadeSet(refs(5));
    made.auto = () => 'ok';
    const hook = mount(made, consentPlan(refs(5)));
    await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(hook.result.current.board?.phase).toBe('done'));
    expect(hook.result.current.board).toMatchObject({ count: 5, cameBack: 5 });
    // Close Review: the set drops every tile, and the unkept results with them.
    act(() => { made.tiles = []; made.emit(); });
    expect(hook.result.current.board).toBeNull();
    act(() => { hook.result.current.openFirst(); });
    expect(made.log.some(entry => entry.startsWith('inspect:'))).toBe(false);
  });

  it('Open the Next opens the first result still waiting for Keep once the first is kept', async () => {
    const made = new MadeSet(refs(4));
    made.auto = () => 'ok';
    const hook = mount(made, consentPlan(refs(4)));
    const first = await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(hook.result.current.board?.phase).toBe('done'));
    act(() => { made.patch(first, { status: 'kept' }); made.emit(); });
    act(() => { hook.result.current.openFirst(); });
    const next = refs(4).find(refId => refId !== first)!;
    expect(made.log.filter(entry => entry.startsWith('inspect:'))).toEqual([`inspect:tile-${next}`]);
  });

  it('counts down kept, leftToKeep and notKept on card and board as drafts are kept, skipped, undone or failed, and Open the Next skips skipped and undone tiles', async () => {
    const made = new MadeSet(refs(5));
    made.auto = () => 'ok';
    const hook = mount(made, consentPlan(refs(5)));
    const first = await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(hook.result.current.board?.phase).toBe('done'));

    const rest = refs(5).filter(refId => refId !== first);
    const second = rest[0]!;
    const third = rest[1]!;
    const fourth = rest[2]!;
    const fifth = rest[3]!;

    expect(hook.result.current.card).toMatchObject({ cameBack: 5, kept: 0, leftToKeep: 5, notKept: 0 });
    expect(hook.result.current.board).toMatchObject({ cameBack: 5, kept: 0, leftToKeep: 5, notKept: 0 });

    act(() => {
      made.patch(first, { status: 'kept' });
      made.patch(second, { status: 'kept' });
      made.emit();
    });
    expect(hook.result.current.card).toMatchObject({ kept: 2, leftToKeep: 3, notKept: 0 });
    expect(hook.result.current.board).toMatchObject({ kept: 2, leftToKeep: 3, notKept: 0 });

    act(() => { made.patch(third, { skipped: true }); made.emit(); });
    expect(hook.result.current.card).toMatchObject({ kept: 2, leftToKeep: 2, notKept: 1 });
    expect(hook.result.current.board).toMatchObject({ kept: 2, leftToKeep: 2, notKept: 1 });
    act(() => { hook.result.current.openFirst(); });
    expect(made.log.filter(entry => entry.startsWith('inspect:'))).toEqual([`inspect:tile-${fourth}`]);

    // Keeping then undoing a draft marks it notKept and excludes it from Open the Next.
    act(() => {
      made.patch(fourth, { status: 'undone', engineDraft: true });
      made.patch(fifth, { skipped: true });
      made.emit();
    });
    expect(hook.result.current.card).toMatchObject({ kept: 2, leftToKeep: 0, notKept: 3 });
    expect(hook.result.current.board).toMatchObject({ kept: 2, leftToKeep: 0, notKept: 3 });

    // Un-skipping restores leftToKeep and keeping all five ends cleanly at 5 kept / 0 left / 0 notKept.
    act(() => {
      made.patch(third, { skipped: false });
      made.emit();
    });
    expect(hook.result.current.card).toMatchObject({ kept: 2, leftToKeep: 1, notKept: 2 });
    expect(hook.result.current.board).toMatchObject({ kept: 2, leftToKeep: 1, notKept: 2 });

    act(() => {
      made.patch(third, { status: 'kept' });
      made.patch(fourth, { status: 'kept' });
      made.patch(fifth, { skipped: false, status: 'kept' });
      made.emit();
    });
    expect(hook.result.current.card).toMatchObject({ kept: 5, leftToKeep: 0, notKept: 0 });
    expect(hook.result.current.board).toMatchObject({ kept: 5, leftToKeep: 0, notKept: 0 });

    // A 5-photo run where 2 fail (non-consecutive) and 3 come back and are kept reports 3 kept, 0 left, 2 notKept.
    cleanup();
    const failing = new MadeSet(refs(5));
    const failSet = new Set<string>();
    failing.auto = refId => failSet.has(refId) ? 'fail' : 'ok';
    const failHook = mount(failing, consentPlan(refs(5)));
    const failFirst = await approveAndShowFirst(failing, failHook);
    const failRest = refs(5).filter(refId => refId !== failFirst);
    failSet.add(failRest[0]!);
    failSet.add(failRest[2]!);
    act(() => { failHook.result.current.release(); });
    await waitFor(() => expect(failHook.result.current.board?.phase).toBe('done'));
    expect(failHook.result.current.card).toMatchObject({ cameBack: 3, failed: 2, kept: 0, leftToKeep: 3, notKept: 2 });
    expect(failHook.result.current.board).toMatchObject({ cameBack: 3, kept: 0, leftToKeep: 3, notKept: 2 });
    act(() => {
      for (const refId of [failFirst, failRest[1]!, failRest[3]!]) failing.patch(refId, { status: 'kept' });
      failing.emit();
    });
    expect(failHook.result.current.card).toMatchObject({ cameBack: 3, kept: 3, leftToKeep: 0, notKept: 2 });
    expect(failHook.result.current.board).toMatchObject({ cameBack: 3, kept: 3, leftToKeep: 0, notKept: 2 });
  });

  it('publishes no board line for a group with no photo left', () => {
    const made = new MadeSet(refs(3));
    for (const refId of refs(3)) made.patch(refId, { skipped: true });
    made.emit();
    const hook = mount(made, consentPlan(refs(3)));
    expect(hook.result.current.board).toBeNull();
  });

  it('an Approve press for photos other than the ones now offered sends nothing', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    const drawn = hook.result.current.card!.members.map(member => member.refId);
    act(() => { made.patch('photo-02', { skipped: true }); made.emit(); });
    await act(async () => { hook.result.current.approve(drawn); await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(made.log).toEqual([]);
    expect(hook.result.current.card?.phase).toBe('offered');
    act(() => { hook.result.current.approve(hook.result.current.card!.members.map(member => member.refId)); });
    await waitFor(() => expect(made.startCount()).toBe(1));
  });

  it('counts unconfirmed spend still present at write time in the stored spent row', async () => {
    const made = new MadeSet(refs(1));
    const ledger = (settled: number, held: number, unconfirmed = 0) => ({ assignmentId: 'a', allowanceMicros: 0, settledMicros: settled,
      heldMicros: held, unconfirmedMicros: unconfirmed, unmatchedMicros: 0, remainingMicros: 1_000_000, calls: [] });
    const spent: { settledMicros: number; ended: string; photos: number }[] = [];
    const hook = mount(made, consentPlan(refs(1)), { sent: () => undefined, spent: input => { spent.push(input); } });
    act(() => { hook.result.current.approve(); });
    await waitFor(() => expect(made.startCount()).toBe(1));
    const first = made.starts[0]!.sent[0]!;
    await act(async () => {
      made.settle(first, 'ok');
      made.engineSpend = ledger(40_000, 0, 15_000);
      made.emit();
    });
    await waitFor(() => expect(spent).toHaveLength(1));
    expect(spent[0]).toMatchObject({ settledMicros: 55_000, ended: 'done', photos: 1 });
    expect(hook.result.current.card?.spentMicros).toBe(40_000);
  });

  it('uses what is left of the limit when remaining is below the spending limit', () => {
    const made = new MadeSet(refs(1));
    made.engineSpend = { assignmentId: 'a', allowanceMicros: COST.spendingLimitMicros!, settledMicros: 600_000,
      heldMicros: 0, unconfirmedMicros: 0, unmatchedMicros: 0, remainingMicros: 400_000, calls: [] };
    made.emit();
    const hook = mount(made, consentPlan(refs(1)));
    expect(hook.result.current.card?.mostMicros).toBe(400_000);
    expect(hook.result.current.card?.limitMicros).toBe(COST.spendingLimitMicros);
  });

  it('refuses without a receiver, limit or key and sends nothing', async () => {
    const made = new MadeSet(refs(3));
    const plan = consentPlan(refs(3));
    const hook = mount(made, plan);
    hook.rerender({ plan, engineCost: { ...COST, recipients: '' } });
    expect(hook.result.current.card?.refusal).toBe('no-recipient');
    await act(async () => { hook.result.current.approve(); });
    expect(made.log).toEqual([]);
    expect(hook.result.current.card?.phase).toBe('offered');
  });

  it('reports in-flight photos waiting on an engine or whole-photo question on card.needsAnswer and clears them when answered or stopped', async () => {
    const made = new MadeSet(refs(6));
    const hook = mount(made, consentPlan(refs(6)));
    // First photo asks a question.
    const first = await approveAndShowFirst(made, hook, 'question');
    const firstTile = made.tiles.find(item => item.projectRefId === first)!;
    expect(hook.result.current.card?.phase).toBe('first-sending');
    expect(hook.result.current.card?.needsAnswer).toEqual([
      { refId: first, tileId: firstTile.id, ordinal: firstTile.ordinal, name: firstTile.name },
    ]);
    expect(made.startCount()).toBe(1);

    // Answering clears the question and settles the first photo into first-shown.
    await act(async () => {
      made.patch(first, { engineQuestion: undefined, engineDraft: true, afterUrl: `blob:result-${first}` });
      made.emit();
    });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('first-shown'));
    expect(hook.result.current.card?.needsAnswer).toEqual([]);

    // Release into rest-sending: one photo asks a text question, the other asks a whole-photo question.
    act(() => { hook.result.current.firstShown(`blob:result-${first}`); });
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    const batch = made.starts[1]!.sent;
    expect(batch).toHaveLength(2);
    await act(async () => {
      made.settle(batch[0]!, 'question');
      made.patch(batch[1]!, { engineWholePhotoQuestion: { taskId: 'task-whole', intentRevision: 2 } });
      made.emit();
    });
    const expected = batch
      .map(refId => made.tiles.find(item => item.projectRefId === refId)!)
      .sort((a, b) => a.ordinal - b.ordinal)
      .map(item => ({ refId: item.projectRefId!, tileId: item.id, ordinal: item.ordinal, name: item.name }));
    expect(hook.result.current.card?.phase).toBe('rest-sending');
    expect(hook.result.current.card?.needsAnswer).toEqual(expected);
    expect(made.startCount()).toBe(2);

    // Stopping clears needsAnswer immediately.
    act(() => { hook.result.current.stopHere('not-right'); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('stopped'));
    expect(hook.result.current.card?.needsAnswer).toEqual([]);
  });
});
