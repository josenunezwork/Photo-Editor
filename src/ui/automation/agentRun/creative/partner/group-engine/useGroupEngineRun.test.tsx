// @vitest-environment jsdom
import { useEffect, useSyncExternalStore } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, describe, expect, it } from 'vitest';
import { pickFirstMember } from '@/lib/automation/project/groupEngine';
import { lastGroupSend } from '@/lib/automation/project/groupEngine/groupSendRecord';
import type { AskProjectRepeatPlan } from '@/ui/automation/agentRun/creative/partner/askProjectRepeatFix';
import type { AskSetEngineSpend } from '@/ui/automation/agentRun/creative/partner/askSetEngineAllowance';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import type { AskSetCorrectionOutcome } from '@/ui/automation/agentRun/creative/partner/askSetTypes';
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
/** How a correction's round ends: another picture, the same one, a question, a failed photo, or nothing sent at all. */
type Corrected = 'new' | 'same' | 'question' | 'failed' | 'closed' | 'not-sent';

/**
 * A made set with the controller's rules that matter here: startEngine sends every queued, un-skipped tile with no
 * open task, under the one key; skip toggles are refused while a run is out; a draft keeps its task open and takes
 * one correction at a time on it, during which nothing else starts; a photo queued again loses its draft.
 */
class MadeSet {
  tiles: AskSetTileView[];
  engineRunning = false;
  engineSpend: AskSetEngineSpend | null = null;
  readonly log: string[] = [];
  /** Per startEngine call: the refIds it found queued and un-skipped (what it sent), and the words they went with. */
  readonly starts: { readonly key: string; readonly sent: readonly string[]; readonly words: string | undefined }[] = [];
  /** Per correctEnginePhoto call: the photo and every word its task is to hold. */
  readonly corrections: { readonly refId: string; readonly words: string }[] = [];
  /** What each photo was last sent with. */
  private readonly told = new Map<string, string>();
  /** Photos put back in the queue to be made again, with the words they were given. */
  readonly requeued: { readonly refId: string; readonly words: string }[] = [];
  private endCorrection: ((outcome: AskSetCorrectionOutcome) => void) | null = null;
  /** Runs once, right after the driver's own effects of a draw. */
  afterEffects: (() => void) | null = null;
  /** A correction is out. The view says running for it as for a run, and the two end on their own. */
  private replying = false;
  stops = 0;
  heads = new Map<string, string>();
  auto: (refId: string) => Settle = () => 'hold';
  /** How the next startEngine refuses, as the controller can: silently, or because what is left does not cover the photo. */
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
    return { tiles: this.tiles, engineRunning: this.engineRunning || this.replying, engineSpend: this.engineSpend, projectId: PROJECT };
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

  startEngine = (consentKey: string, onlyTileIds?: ReadonlySet<string>, _press?: unknown, approvedWords?: string): Promise<void> => {
    this.log.push(`start:${consentKey}`);
    const before = this.beforeStart;
    this.beforeStart = null;
    before?.();
    const targets = this.tiles.filter(item => item.status === 'needs-engine' && !item.skipped && !item.engineTaskOpen
      && (!onlyTileIds || onlyTileIds.has(item.id)));
    this.starts.push({ key: consentKey, sent: targets.map(item => item.projectRefId!), words: approvedWords });
    if (this.engineRunning || this.replying || consentKey !== KEY || targets.length === 0) return Promise.resolve();
    const refuse = this.refuse;
    this.refuse = null;
    if (refuse === 'allowance') {
      this.engineSpend = SHORT;
      for (const target of targets) this.patch(target.projectRefId!, { note: 'Spent' });
      this.emit();
    }
    if (refuse) return Promise.resolve();
    for (const target of targets) {
      this.open.add(target.projectRefId!);
      this.told.set(target.projectRefId!, approvedWords ?? '');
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
    if (how === 'ok') this.patch(refId, { engineDraft: true, afterUrl: `blob:result-${refId}`, engineResult: this.result(refId, 1) });
    // As the controller does: the draft lands with no picture; the picture comes later, from an async preview.
    else if (how === 'draft-only') this.patch(refId, { engineDraft: true, afterUrl: null });
    else if (how === 'fail') this.patch(refId, { status: 'error', engineTaskOpen: false, engineRetry: true });
    else this.patch(refId, { engineQuestion: { text: 'Which one?', intentRevision: 1 } });
    if (this.open.size === 0) this.end();
    this.emit();
  }

  private result(refId: string, draft: number): NonNullable<AskSetTileView['engineResult']> {
    const words = this.told.get(refId)!;
    return { draft, words, told: words, toCheck: null, correctUntil: 9_000_000_000_000, taskIds: [`task-${refId}`], rounds: draft };
  }

  /** A reply on a photo outside this group, during which the set takes no other. */
  busyWithAnother(out: boolean): void {
    this.replying = out;
    this.emit();
  }

  correctEnginePhoto = (tileId: string, words: string): Promise<AskSetCorrectionOutcome> => {
    const refId = this.tiles.find(item => item.id === tileId)!.projectRefId!;
    if (this.replying) return Promise.resolve('not-sent');
    this.log.push(`correct:${refId}`);
    this.corrections.push({ refId, words });
    this.replying = true;
    this.patch(refId, { engineCorrecting: true });
    this.emit();
    return new Promise(resolve => { this.endCorrection = resolve; });
  };

  /** The person answered the question a correction was met with, and the round gave another picture. */
  answered(refId: string): void {
    const draft = this.tiles.find(item => item.projectRefId === refId)!.engineResult!.draft + 1;
    this.patch(refId, { engineQuestion: undefined, afterUrl: `blob:result-${refId}-${draft.toString()}`, engineResult: this.result(refId, draft) });
    this.emit();
  }

  /** The correction out now ends as `how` says; a stop ends it with the draft it had. Its task keeps every word it took. */
  settleCorrection(how: Corrected): void {
    const { refId, words } = this.corrections.at(-1)!;
    const now = this.tiles.find(item => item.projectRefId === refId)!;
    const draft = now.engineResult!.draft;
    if (how !== 'closed' && how !== 'not-sent') this.told.set(refId, words);
    if (how === 'new') this.patch(refId, { afterUrl: `blob:result-${refId}-${(draft + 1).toString()}`, engineResult: this.result(refId, draft + 1) });
    if (how === 'same') this.patch(refId, { engineResult: { ...now.engineResult!, told: words } });
    if (how === 'question') this.patch(refId, { engineQuestion: { text: 'Which edge?', intentRevision: 2 } });
    if (how === 'failed') this.patch(refId, { status: 'error', engineDraft: false, engineResult: undefined, engineTaskOpen: false, engineRetry: true });
    if (how === 'closed') this.patch(refId, { engineResult: { ...now.engineResult!, correctUntil: null } });
    this.patch(refId, { engineCorrecting: false });
    this.replying = false;
    const end = this.endCorrection;
    this.endCorrection = null;
    end?.(how === 'closed' || how === 'not-sent' ? how : 'sent');
    this.emit();
  }

  /** What else than Stop has ended every press made so far, as the set answers when asked. */
  pressesEnded: 'replaced' | 'limit' | null = null;
  enginePress = () => {
    const { stops } = this;
    return () => this.pressesEnded ?? (this.stops === stops ? null : 'stopped' as const);
  };

  /** Whether the photo still is the one Before shows, as the set answers when asked. */
  enginePhotoAsShown = async () => 'as-shown' as const;

  /** What the set answers when asked to queue a photo again. */
  takesAgain = true;
  requeueEngineTile = (tileId: string, words: string): boolean => {
    const refId = this.tiles.find(item => item.id === tileId)!.projectRefId!;
    if (!this.takesAgain) return false;
    this.requeued.push({ refId, words });
    this.open.delete(refId);
    this.patch(refId, { status: 'needs-engine', engineDraft: false, engineTaskOpen: false, afterUrl: null, engineResult: undefined });
    this.emit();
    return true;
  };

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
    if (this.endCorrection) this.settleCorrection('same');
    this.end();
    this.emit();
  };

  inspectTile100 = async (tileId: string) => { this.log.push(`inspect:${tileId}`); };

  startCount(): number {
    return this.log.filter(entry => entry.startsWith('start:')).length;
  }
}

/** A record whose 20,000 left do not cover the 21,000 one more photo holds. */
const SHORT: AskSetEngineSpend = { assignmentId: 'a', allowanceMicros: 1_400_000, settledMicros: 1_380_000, heldMicros: 0, unconfirmedMicros: 0,
  unmatchedMicros: 0, remainingMicros: 20_000, remainingModelMicros: 20_000, remainingImageMicros: 0, calls: [],
  consentKey: KEY, photoHold: { modelMicros: 21_000, imageMicros: 0, totalMicros: 21_000 } };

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
      stop: made.stop, inspectTile100: made.inspectTile100, correctEnginePhoto: made.correctEnginePhoto, enginePress: made.enginePress,
      enginePhotoGone: () => () => false, enginePhotoAsShown: made.enginePhotoAsShown, requeueEngineTile: made.requeueEngineTile };
    const run = useGroupEngineRun({ plan: props.plan, set, engineCost: props.engineCost,
      headKeyOf: refId => made.heads.get(refId) ?? null, ...(sink ? { sink } : {}), now: () => 1 });
    useEffect(() => { made.afterEffects?.(); });
    return run;
  }, { initialProps: { plan, engineCost: COST } as Props });
}

type Mounted = ReturnType<typeof mount>;

/**
 * Long enough for a wrong send to show. The driver checks, arms and sends in turns, an effect and its promise each,
 * and one `act` draws nothing until it ends, so a single wait would read "nothing was sent" before the send came.
 */
const quiet = async () => {
  for (let turn = 0; turn < 12; turn += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 2)); });
};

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
    await quiet();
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
    await quiet();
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
    await quiet();
    expect(made.startCount()).toBe(1);
    expect(hook.result.current.card?.phase).toBe('first-shown');
    // The picture arrives; a report for another picture is not this one.
    await act(async () => { made.patch(first, { afterUrl: `blob:result-${first}` }); made.emit(); });
    expect(hook.result.current.card?.first).toMatchObject({ resultUrl: `blob:result-${first}`, shown: false });
    act(() => { hook.result.current.firstShown('blob:other'); });
    act(() => { hook.result.current.release(); });
    await quiet();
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
    await quiet();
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
    await quiet();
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
    await quiet();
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
    await quiet();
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

  it.each([['silent', 'refused'], ['allowance', 'no-money']] as const)('a first send the set refuses (%s) writes no sent row and says why', async (refuse, cause) => {
    const made = new MadeSet(refs(12));
    made.refuse = refuse;
    const sent: string[] = [];
    const hook = mount(made, consentPlan(refs(12)), { sent: input => { sent.push(input.refId); }, spent: () => undefined });
    act(() => { hook.result.current.approve(); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('stopped'));
    await quiet();
    expect(made.startCount()).toBe(1);
    expect(sent).toEqual([]);
    expect(hook.result.current.card).toMatchObject({ stop: { cause }, notSent: 12, cameBack: 0, failed: 0 });
  });

  it('what is left does not cover one more photo: no yes sends anything, and only a limit the person raises since opens the way again', async () => {
    const made = new MadeSet(refs(4));
    const plan = consentPlan(refs(4));
    const hook = mount(made, plan);
    await approveAndShowFirst(made, hook);
    act(() => { made.engineSpend = SHORT; made.emit(); });
    act(() => { hook.result.current.release(); });
    await quiet();
    expect(made.startCount()).toBe(1);
    expect(hook.result.current.card).toMatchObject({ phase: 'first-shown', nothingLeft: 'short' });
    act(() => { hook.result.current.stopHere('not-right'); });
    await waitFor(() => expect(hook.result.current.offerAgain).toBeDefined());
    act(() => { hook.result.current.offerAgain!(); });
    expect(hook.result.current.card).toMatchObject({ phase: 'offered', nothingLeft: 'short' });
    act(() => { hook.result.current.approve(); });
    await quiet();
    expect(made.startCount()).toBe(1);
    // Nothing more may be sent on this allowance at all, however much of it is left.
    act(() => { made.engineSpend = { ...SHORT, remainingMicros: 900_000, remainingModelMicros: 900_000, blocked: true }; made.emit(); });
    expect(hook.result.current.card).toMatchObject({ nothingLeft: 'blocked' });
    // Other limits are another allowance: what is left of the last one is not what the next yes can cost.
    hook.rerender({ plan, engineCost: { ...COST, spendingLimitMicros: 2_000_000, consentKey: 'consent-key-2' } });
    expect(hook.result.current.card).toMatchObject({ phase: 'offered', nothingLeft: null, mostMicros: 2_000_000 });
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
    await quiet();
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
    await quiet();
    expect(spent).toHaveLength(2);
  });

  it('unmounting in first-shown drops the run; a new plan object starts at offered with nothing sent', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    await approveAndShowFirst(made, hook);
    expect(hook.result.current.card?.phase).toBe('first-shown');
    hook.unmount();
    const again = mount(made, consentPlan(refs(4)));
    await quiet();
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

describe('the first photo, and the words for the rest', () => {
  const REQUEST = 'remove the price sticker';
  /** The person's correction is handed to the first photo's task, and its round ends as `how` says. */
  async function correct(made: MadeSet, hook: Mounted, words: string, how: Corrected) {
    const calls = made.corrections.length;
    act(() => { hook.result.current.sayWrong(words); });
    act(() => { hook.result.current.correct('open'); });
    await waitFor(() => expect(made.corrections).toHaveLength(calls + 1));
    expect(hook.result.current.card).toMatchObject({ phase: 'first-sending', correcting: true });
    await act(async () => { made.settleCorrection(how); });
  }

  const showFirst = (hook: Mounted) => { act(() => { hook.result.current.firstShown(hook.result.current.card!.first!.resultUrl!); }); };

  it('the photo the person chose goes first; one that left the offer gives way to the fixed pick shown on the card', async () => {
    const made = new MadeSet(refs(6));
    const hook = mount(made, consentPlan(refs(6)));
    const fixed = await pickFirstMember('job-1', refs(6));
    await waitFor(() => expect(hook.result.current.card?.goesFirst).toBe(fixed));
    const chosen = refs(6).find(refId => refId !== fixed)!;
    act(() => { hook.result.current.chooseFirst(chosen); });
    expect(hook.result.current.card?.goesFirst).toBe(chosen);
    act(() => { made.patch(chosen, { skipped: true }); made.emit(); });
    const left = await pickFirstMember('job-1', refs(6).filter(refId => refId !== chosen));
    await waitFor(() => expect(hook.result.current.card?.goesFirst).toBe(left));
    act(() => { made.patch(chosen, { skipped: false }); made.emit(); });
    act(() => { hook.result.current.approve(); });
    await waitFor(() => expect(made.startCount()).toBe(1));
    expect(made.starts[0]!.sent).toEqual([chosen]);
  });

  it('the rest go with the words on the card, edits included, and never with none or with more than the engine takes', async () => {
    const made = new MadeSet(refs(5));
    made.auto = () => 'ok';
    const hook = mount(made, consentPlan(refs(5)));
    // The offer's own words are the request the person already gave: nothing to edit before the first yes.
    act(() => { hook.result.current.editWords('something else'); });
    expect(hook.result.current.card).toMatchObject({ words: REQUEST, wordsEditable: false });
    await approveAndShowFirst(made, hook);
    expect(hook.result.current.card?.wordsEditable).toBe(true);
    for (const refused of ['   ', 'x'.repeat(4001)]) {
      act(() => { hook.result.current.editWords(refused); });
      act(() => { hook.result.current.release(); });
      await quiet();
      expect(made.startCount()).toBe(1);
    }
    act(() => { hook.result.current.editWords('  remove the round price sticker '); });
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('done'));
    expect(made.starts.map(start => start.words)).toEqual([REQUEST, ...made.starts.slice(1).map(() => 'remove the round price sticker')]);
    expect(made.starts.length).toBeGreaterThan(1);
  });

  it('after a stop the photos left are offered again with the edited words, still open to change', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.editWords('remove the round price sticker'); });
    act(() => { hook.result.current.stopHere('not-right'); });
    await waitFor(() => expect(hook.result.current.offerAgain).toBeDefined());
    act(() => { hook.result.current.offerAgain!(); });
    expect(hook.result.current.card).toMatchObject({ phase: 'offered', words: 'remove the round price sticker', wordsEditable: true });
    act(() => { hook.result.current.editWords(''); });
    act(() => { hook.result.current.approve(); });
    await quiet();
    expect(made.startCount()).toBe(1);
    act(() => { hook.result.current.editWords('remove every sticker'); });
    act(() => { hook.result.current.approve(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    expect(made.starts[1]).toMatchObject({ words: 'remove every sticker' });
    expect(made.starts[1]!.sent).toHaveLength(1);
  });

  it('a correction typed and not sent holds the rest back until it is sent or cleared', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.sayWrong('the left edge is rough'); });
    act(() => { hook.result.current.release(); });
    await quiet();
    expect(made.startCount()).toBe(1);
    act(() => { hook.result.current.sayWrong(' '); });
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
  });

  it('pressing Send Correction twice hands it over once, and the rest cannot go while it is out', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    const first = await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.sayWrong(' the left edge is rough '); });
    act(() => { hook.result.current.correct('open'); hook.result.current.correct('open'); });
    await waitFor(() => expect(made.corrections).toHaveLength(1));
    act(() => { hook.result.current.correct('open'); hook.result.current.release(); });
    await quiet();
    // One press, one photo, the words the card shows; no other photo was started.
    expect(made.corrections).toEqual([{ refId: first, words: `${REQUEST}\nthe left edge is rough` }]);
    expect(made.startCount()).toBe(1);
    await act(async () => { made.settleCorrection('new'); });
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('first-shown'));
    // The new picture has not been on screen yet, so the rest still wait.
    expect(hook.result.current.card).toMatchObject({ words: `${REQUEST}\nthe left edge is rough`, wrong: '', first: { shown: false } });
    act(() => { hook.result.current.release(); });
    await quiet();
    expect(made.startCount()).toBe(1);
    showFirst(hook);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    expect(made.starts[1]!.words).toBe(`${REQUEST}\nthe left edge is rough`);
    expect(made.corrections).toHaveLength(1);
  });

  it.each([
    // Its task has the words now and keeps them, so other words need the photo sent again.
    ['same', { last: 'unchanged', send: 'closed', closedBy: 'unchanged' }],
    ['closed', { last: 'closed', send: 'closed' }],
    ['not-sent', { last: 'not-sent', send: 'open' }],
  ] as const)('a correction that ends %s leaves the earlier result, the typed words and the words for the rest', async (how, correction) => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    const first = await approveAndShowFirst(made, hook);
    await correct(made, hook, 'the left edge is rough', how);
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('first-shown'));
    expect(hook.result.current.card).toMatchObject({ correction, words: REQUEST, wrong: 'the left edge is rough', first: { resultUrl: `blob:result-${first}` } });
    expect(made.startCount()).toBe(1);
    expect(made.requeued).toEqual([]);
  });

  it('one press makes one call, also when the set is drawn again before the run has taken the end of it', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    const first = await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.sayWrong('the left edge is rough'); });
    act(() => { hook.result.current.correct('open'); });
    await waitFor(() => expect(made.corrections).toHaveLength(1));
    // A store's change is drawn ahead of what an effect asked for, so this draw still holds the run as it was.
    let draws = 0;
    made.afterEffects = () => {
      if (draws >= 4) return;
      draws += 1;
      made.patch(first, { note: `drawn ${draws.toString()}` });
      made.emit();
    };
    await act(async () => { made.settleCorrection('same'); });
    await quiet();
    expect(draws).toBe(4);
    expect(hook.result.current.card?.phase).toBe('first-shown');
    expect(made.corrections).toHaveLength(1);
  });

  it('a correction pressed while another reply is out is answered: nothing was sent, and it can be pressed again', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.sayWrong('the left edge is rough'); });
    act(() => { made.busyWithAnother(true); });
    act(() => { hook.result.current.correct('open'); });
    await quiet();
    act(() => { made.busyWithAnother(false); });
    await waitFor(() => expect(hook.result.current.card).toMatchObject({ phase: 'first-shown', correction: { last: 'not-sent' }, wrong: 'the left edge is rough' }));
    expect(made.corrections).toEqual([]);
    showFirst(hook);
    act(() => { hook.result.current.correct('open'); });
    await waitFor(() => expect(made.corrections).toHaveLength(1));
  });

  it('a correction the engine asks about waits for the answer; one that loses the photo ends the run', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    const first = await approveAndShowFirst(made, hook);
    await correct(made, hook, 'the left edge is rough', 'question');
    await quiet();
    expect(hook.result.current.card).toMatchObject({ phase: 'first-sending', needsAnswer: [{ refId: first }] });
    act(() => { made.answered(first); });
    await waitFor(() => expect(hook.result.current.card).toMatchObject({ phase: 'first-shown', words: `${REQUEST}\nthe left edge is rough` }));
    showFirst(hook);
    await correct(made, hook, 'the right one too', 'failed');
    await waitFor(() => expect(hook.result.current.card).toMatchObject({ phase: 'stopped', stop: { cause: 'first-failed' }, notSent: 3 }));
    expect(made.startCount()).toBe(1);
  });

  it('too late to correct: sent again from the start only when the set queues it, with every word, on the same key', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    const first = await approveAndShowFirst(made, hook);
    // While its task still takes a correction, the longer way is not open.
    act(() => { hook.result.current.sayWrong('the left edge is rough'); });
    act(() => { hook.result.current.correct('closed'); });
    await quiet();
    expect(made.requeued).toEqual([]);
    await correct(made, hook, 'the left edge is rough', 'closed');
    await waitFor(() => expect(hook.result.current.card?.correction?.send).toBe('closed'));
    showFirst(hook);
    made.takesAgain = false;
    act(() => { hook.result.current.correct('closed'); });
    await waitFor(() => expect(hook.result.current.card?.correction?.last).toBe('not-sent'));
    expect(made.startCount()).toBe(1);
    made.takesAgain = true;
    showFirst(hook);
    act(() => { hook.result.current.correct('closed'); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    const words = `${REQUEST}\nthe left edge is rough`;
    expect(made.requeued).toEqual([{ refId: first, words }]);
    expect(made.starts[1]).toEqual({ key: KEY, sent: [first], words });
    expect(hook.result.current.card).toMatchObject({ phase: 'first-sending', words, notSent: 3 });
  });

  it.each([
    ['the connection changed', (made: MadeSet, hook: Mounted, plan: AskProjectRepeatPlan) => { hook.rerender({ plan, engineCost: { ...COST, consentKey: 'consent-key-2' } }); void made; }, 'connection-changed'],
    ['the receiver changed', (made: MadeSet, hook: Mounted, plan: AskProjectRepeatPlan) => { hook.rerender({ plan, engineCost: { ...COST, recipients: 'Another / model' } }); void made; }, 'recipients-changed'],
  ] as const)('no correction is handed over once %s', async (_what, change, why) => {
    const made = new MadeSet(refs(4));
    const plan = consentPlan(refs(4));
    const hook = mount(made, plan);
    await approveAndShowFirst(made, hook);
    change(made, hook, plan);
    act(() => { hook.result.current.sayWrong('the left edge is rough'); });
    act(() => { hook.result.current.correct('open'); });
    await waitFor(() => expect(hook.result.current.card).toMatchObject({ phase: 'stopped', stop: { cause: 'approval-void', why } }));
    expect(made.corrections).toEqual([]);
  });

  it('no correction is offered when the limit cannot cover one, or once the person kept the first; the rest can then go', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    const first = await approveAndShowFirst(made, hook);
    act(() => {
      made.engineSpend = { assignmentId: 'a', allowanceMicros: 1_400_000, settledMicros: 1_400_000, heldMicros: 0, unconfirmedMicros: 0,
        unmatchedMicros: 0, remainingMicros: 0, calls: [] };
      made.emit();
    });
    expect(hook.result.current.card?.correction).toMatchObject({ mostMicros: null });
    act(() => { hook.result.current.sayWrong('the left edge is rough'); });
    act(() => { hook.result.current.correct('open'); });
    await quiet();
    expect(made.corrections).toEqual([]);
    act(() => { made.engineSpend = null; made.patch(first, { status: 'kept' }); made.emit(); });
    expect(hook.result.current.card).toMatchObject({ correction: null, wrong: 'the left edge is rough' });
    // Nothing on the card can send or clear those words any more, so they hold nothing back.
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
  });

  it('a result corrected in the grid while the rest go holds the next photos until it is back, and ends nothing', async () => {
    const made = new MadeSet(refs(5));
    const hook = mount(made, consentPlan(refs(5)));
    const first = await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    act(() => { void made.correctEnginePhoto(`tile-${first}`, `${REQUEST}\nthe left edge is rough`); });
    await act(async () => { for (const refId of made.starts[1]!.sent) made.settle(refId, 'ok'); });
    await quiet();
    expect(made.startCount()).toBe(2);
    expect(hook.result.current.card).toMatchObject({ phase: 'rest-sending', notSent: 2 });
    await act(async () => { made.settleCorrection('new'); });
    await waitFor(() => expect(made.startCount()).toBe(3));
    expect(made.starts[2]!.sent).toHaveLength(2);
    expect(hook.result.current.card).toMatchObject({ phase: 'rest-sending', cameBack: 3, notSent: 0 });
  });

  // The Stop in the set's own header, another set and other terms change nothing the card holds. Each stands here between a yes and what it sends.
  it('the set’s own Stop right after a yes: nothing goes for it, and the rest are offered again', async () => {
    const made = new MadeSet(refs(5));
    const hook = mount(made, consentPlan(refs(5)));
    act(() => { hook.result.current.approve(); made.stop(); });
    await quiet();
    expect(made.starts).toEqual([]);
    expect(hook.result.current.card).toMatchObject({ phase: 'stopped', stop: { cause: 'person' }, notSent: 5, stoppedWithEngine: 0 });
    act(() => { hook.result.current.offerAgain!(); });
    const first = await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.release(); made.stop(); });
    await quiet();
    expect(made.starts.map(start => start.sent)).toEqual([[first]]);
    expect(hook.result.current.card).toMatchObject({ phase: 'stopped', stop: { cause: 'person' }, cameBack: 1, notSent: 4 });
    expect(hook.result.current.offerAgain).toBeDefined();
  });

  it('the set’s own Stop while two of the rest are out: no next two, and the one it stopped is not said to have failed', async () => {
    const made = new MadeSet(refs(5));
    const hook = mount(made, consentPlan(refs(5)));
    await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    await act(async () => { made.settle(made.starts[1]!.sent[0]!, 'ok'); });
    act(() => { made.stop(); });
    await quiet();
    expect(made.startCount()).toBe(2);
    expect(hook.result.current.card).toMatchObject({ phase: 'stopped', stop: { cause: 'person' }, cameBack: 2, stoppedWithEngine: 1, failed: 0, notSent: 2 });
  });

  it.each([
    ['another set has these photos', 'replaced', 'run-changed'],
    ['what it is charged to is another one', 'limit', 'connection-changed'],
  ] as const)('a yes given before %s sends nothing: not the first photo, not a correction, not the rest', async (_what, ended, why) => {
    const presses = {
      first: (hook: Mounted) => { hook.result.current.approve(); },
      correction: (hook: Mounted) => { hook.result.current.correct('open'); },
      rest: (hook: Mounted) => { hook.result.current.release(); },
    };
    for (const [what, press] of Object.entries(presses)) {
      const made = new MadeSet(refs(4));
      const hook = mount(made, consentPlan(refs(4)));
      if (what !== 'first') await approveAndShowFirst(made, hook);
      if (what === 'correction') act(() => { hook.result.current.sayWrong('the left edge is rough'); });
      act(() => { press(hook); made.pressesEnded = ended; });
      await quiet();
      expect([what, made.startCount(), made.corrections.length]).toEqual([what, what === 'first' ? 0 : 1, 0]);
      expect(hook.result.current.card).toMatchObject({ phase: 'stopped', stop: { cause: 'approval-void', why }, notSent: what === 'first' ? 4 : 3 });
      // What another set does with them is its own: only this one's work is stopped.
      expect(made.stops).toBe(ended === 'replaced' ? 0 : 1);
      hook.unmount();
    }
  });

  it.each([
    ['stopped', { phase: 'first-shown', correction: { last: 'stopped' } }],
    ['limit', { phase: 'stopped', stop: { cause: 'approval-void', why: 'connection-changed' } }],
    ['replaced', { phase: 'stopped', stop: { cause: 'approval-void', why: 'run-changed' } }],
  ] as const)('a correction whose yes has ended (%s) between its last check and its send is not handed over', async (ended, card) => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.sayWrong('the left edge is rough'); });
    let asked = 0;
    act(() => { made.enginePress = () => () => { asked += 1; return asked === 1 ? null : ended; }; made.emit(); });
    act(() => { hook.result.current.correct('open'); });
    await quiet();
    expect(asked).toBeGreaterThan(1);
    expect(made.corrections).toEqual([]);
    expect(hook.result.current.card).toMatchObject(card);
  });

  it('terms that change while the first photo waits its turn inside the set: it stays, and the card names them, not the engine', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    made.refuse = 'silent';
    made.beforeStart = () => { made.pressesEnded = 'limit'; };
    act(() => { hook.result.current.approve(); });
    await waitFor(() => expect(hook.result.current.card).toMatchObject({ phase: 'stopped', stop: { cause: 'approval-void', why: 'connection-changed' }, notSent: 4 }));
    expect(made.startCount()).toBe(1);
  });

  it('terms that change while two of the rest are out let those two finish, and the next two do not go', async () => {
    const made = new MadeSet(refs(5));
    const hook = mount(made, consentPlan(refs(5)));
    await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(made.startCount()).toBe(2));
    made.pressesEnded = 'limit';
    await act(async () => { made.settle(made.starts[1]!.sent[0]!, 'ok'); });
    await quiet();
    expect([hook.result.current.card?.phase, made.stops]).toEqual(['rest-sending', 0]);
    await act(async () => { made.settle(made.starts[1]!.sent[1]!, 'ok'); });
    await waitFor(() => expect(hook.result.current.card).toMatchObject({ phase: 'stopped', stop: { cause: 'approval-void' }, cameBack: 3, notSent: 2 }));
    expect(made.startCount()).toBe(2);
  });

  it('a stop during a correction stops the set once and counts the earlier result as back', async () => {
    const made = new MadeSet(refs(4));
    const hook = mount(made, consentPlan(refs(4)));
    await approveAndShowFirst(made, hook);
    act(() => { hook.result.current.sayWrong('the left edge is rough'); });
    act(() => { hook.result.current.correct('open'); });
    await waitFor(() => expect(made.corrections).toHaveLength(1));
    act(() => { hook.result.current.stopHere('person'); });
    await quiet();
    expect(made.stops).toBe(1);
    expect(hook.result.current.card).toMatchObject({ phase: 'stopped', cameBack: 1, failed: 0, stoppedWithEngine: 0, notSent: 3 });
    expect(made.startCount()).toBe(1);
  });

  it('what the group spent is recorded under the yes that sent the last photos, which is how the reader pairs them', async () => {
    const made = new MadeSet(refs(4));
    made.auto = () => 'ok';
    const sentRows: Record<string, unknown>[] = [];
    const spentRows: Record<string, unknown>[] = [];
    const row = (type: string, input: object) => ({ v: 1, projectCreatedAt: 1, installId: 'c'.repeat(32), actor: 'person', refId: null,
      seq: sentRows.length + spentRows.length + 1, at: (sentRows.length + spentRows.length + 1) * 100, type, ...input });
    const hook = mount(made, consentPlan(refs(4)), { sent: input => { sentRows.push(row('sent', input)); }, spent: input => { spentRows.push(row('spent', input)); } });
    await approveAndShowFirst(made, hook);
    await correct(made, hook, 'the left edge is rough', 'new');
    await waitFor(() => expect(hook.result.current.card?.phase).toBe('first-shown'));
    showFirst(hook);
    act(() => { made.engineSpend = { assignmentId: 'a', allowanceMicros: 0, settledMicros: 90_000, heldMicros: 0, unconfirmedMicros: 0,
      unmatchedMicros: 0, remainingMicros: 1_000_000, calls: [] }; made.emit(); });
    act(() => { hook.result.current.release(); });
    await waitFor(() => expect(spentRows).toHaveLength(1));
    // A correction stays on the photo's own task, so the record gets no second `sent` row for it.
    expect(sentRows).toHaveLength(4);
    expect(spentRows[0]).toMatchObject({ approvalDigest: sentRows.at(-1)!.approvalDigest, photos: 4, settledMicros: 90_000, ended: 'done' });
    expect(sentRows[0]!.approvalDigest).not.toBe(sentRows.at(-1)!.approvalDigest);
    expect(lastGroupSend(sentRows, spentRows, 'job-1')?.spentMicros).toBe(90_000);
  });
});
