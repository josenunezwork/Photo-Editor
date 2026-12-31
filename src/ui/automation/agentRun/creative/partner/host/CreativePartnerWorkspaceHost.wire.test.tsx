// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { createBlankDocument } from '@/model/Document';
import { commandPublishedForWitness, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { createRasterLayer } from '@/model/Layer';
import { askKeepReceipt } from './askDocumentConversations';
import type { AskExperienceHostProps, AskExperienceProps } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ENGINE_SEEN_STORAGE_KEY } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';
import { provideAskProjectLook } from './askProjectLookPort';
import { askProjectConversationKey, clearAskProjectConversation, isAskProjectKeptFix, readAskProjectConversation } from './askProjectConversations';
import { rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { lookRequestRoute } from '@/ui/projects/catalogue-flow/lookRequestRoute';
import type { HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { useLibraryStore } from '@/state/libraryStore';
import { ASK_SET_REVIEW_THREAD_COPY as ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import '@/test/askLateModules';

const effects = vi.hoisted(() => ({ createSession: vi.fn(), props: null as null | AskExperienceProps, renders: [] as AskExperienceProps[] }));

vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  return { ...actual, generalImageConnection: { ...actual.generalImageConnection, discover: vi.fn(async () => {}) } };
});
// The engine's loopback check itself: what opening Ask may or may not start.
const engineProbe = vi.hoisted(() => ({ check: vi.fn(async () => null) }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnectionProbe', () => ({ probeEngineConnection: engineProbe.check }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null, generalImage: { capture: vi.fn(async () => null) } };
  return { useCanvasActions: () => actions };
});
// What the host hands Ask is what this file checks; Ask's own drawing has its own tests.
vi.mock('@/ui/automation/agentRun/creative/partner/AskExperience', () => ({
  AskExperience: (props: AskExperienceProps) => { effects.props = props; effects.renders.push(props); return null; },
}));
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry', () => ({ GeneralImageTaskEntry: () => null }));
// A set painting on the project grid, live for routing while the panel stays the thread: what the host gates read.
const gridSet = vi.hoisted(() => ({ live: false }));
vi.mock('@/ui/automation/agentRun/creative/partner/useDeferredAskSet', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/creative/partner/useDeferredAskSet')>();
  return { ...actual, useDeferredAskSet: (options: Parameters<typeof actual.useDeferredAskSet>[0]) => {
    const real = actual.useDeferredAskSet(options);
    return gridSet.live ? { ...real, askSet: { ...real.askSet, view: { open: true, onGrid: true } } } : real;
  } };
});
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));

type Stub = { session: CreativePartnerCanvasSessionV1; dispatch: ReturnType<typeof vi.fn>; setView: (view: CreativeAssignmentViewV1) => void };

function stubSession(initial: CreativeAssignmentViewV1, overrides: Partial<CreativePartnerCanvasSessionV1> = {}): Stub {
  let view = initial;
  const listeners = new Set<() => void>();
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const client = {
    getView: () => view,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getReviewedRegions: () => null,
    dispatch,
  };
  const recovery = { retirement: null, busy: false, failure: null, notice: null };
  const provider = { route: 'local', provider: 'openai', model: 'test', available: false, status: 'idle', failure: null, review: null } as const;
  const protection = { held: null, pending: null, canProtect: false, canUpdate: false, unavailable: 'no-area', failure: null, working: false } as const;
  const session: CreativePartnerCanvasSessionV1 = {
    client,
    getTasteReview: () => null,
    reviewedAreas: { getSnapshot: () => null, isCurrent: () => false, inspect: () => ({ code: 'unavailable' }), releasePreview: vi.fn() },
    context: {
      admission: { begin: () => null },
      recovery: { getView: () => recovery, subscribe: () => () => undefined, startFresh: async () => false },
      getConsumed: () => null, install: () => false, invalidate: vi.fn(), canCaptureDirection: () => false, captureDirection: async () => null,
    },
    demonstration: createCreativePartnerDemonstrationAdapterV1({
      native: () => null, readEnvironment: () => null, subscribeInvalidation: () => () => undefined, reconciled: () => false,
      assignment: { client, host: { notify: vi.fn(), dispose: vi.fn() } },
    }),
    provider: {
      getView: () => provider,
      subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: () => false, cancel: vi.fn(),
    },
    protection: {
      getView: () => protection,
      subscribe: () => () => undefined, protect: async () => false, proposeUpdate: async () => false,
      acceptUpdate: async () => false, cancelUpdate: vi.fn(), release: () => false,
    },
    admitSource: async () => ({ code: 'admitted' }),
    keep: async review => ({ code: 'refused', reviewId: review.reviewId, reason: 'publication-refused' }),
    createRegionReview: () => null, markRegion: async () => false, cancelRegionReview: vi.fn(), cancelRegionMark: () => false,
    dispose: vi.fn(),
    ...overrides,
  };
  effects.createSession.mockResolvedValue(session);
  return { session, dispatch, setView: next => { view = next; for (const listener of [...listeners]) listener(); } };
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null });
  vi.restoreAllMocks();
  vi.clearAllMocks();
  effects.props = null;
  effects.renders.length = 0;
});

async function mount(keepOpenPhoto = false) {
  if (!keepOpenPhoto) useEditorStore.setState({ document: createBlankDocument(20, 10, 'Product') });
  const result = render(<EditorCommandRegistryProvider><TooltipProvider>
    <CreativePartnerWorkspaceHost active presentation="column" />
  </TooltipProvider></EditorCommandRegistryProvider>);
  await waitFor(() => expect(effects.props?.view?.assignmentId).toBeTruthy());
  return result;
}

const draftedView = () => creativeAssignmentViewFixtureV1();
const messages = () => effects.props?.messages ?? [];


describe('the project save line', () => {

  it('after a Keep on an unstored photo outside any project, says plainly the conversation is not saved, never "saved on this device"', async () => {
    const { checked } = await draftedTurn();
    await act(async () => { await effects.props!.onKeep(checked.publicationReview!); });
    await waitFor(() => expect(effects.props?.slots?.conversationNote).toBeTruthy());
    const note = render(<EditorCommandRegistryProvider><TooltipProvider>{effects.props!.slots!.conversationNote}</TooltipProvider></EditorCommandRegistryProvider>);
    expect(note.container.textContent).not.toContain('Conversation saved on this device');
    // One sentence about the conversation: no dash, no mention of projects.
    expect(note.container.querySelector('[data-ask-conversation-note]')?.textContent).toBe('This conversation is not saved on this device.');
  });

  it('leaves Export filled on a photo outside any project', async () => {
    stubSession(draftedView());
    await mount();
    expect(effects.props!.exportQuiet).toBe(false);
  });
});

describe('a picked request is recorded as picked', () => {
  it('records a picked submit with via: picked and the chip label; a typed one carries no mark', async () => {
    const stub = stubSession(draftedView());
    await mount();
    const context = stub.session.client.getView().inputContext;
    act(() => { effects.props!.onInputMeta?.({ via: 'picked', label: 'White Background' }); effects.props!.onInput({ type: 'submit', text: 'Make the background white', context }); });
    await waitFor(() => expect(messages().filter(message => message.role === 'user')).toHaveLength(1));
    expect(messages().at(-1)).toMatchObject({ text: 'Make the background white', via: 'picked', label: 'White Background' });
    act(() => { effects.props!.onInputMeta?.(null); effects.props!.onInput({ type: 'submit', text: 'warmer', context }); });
    await waitFor(() => expect(messages().filter(message => message.role === 'user')).toHaveLength(2));
    expect(messages().at(-1)!.via).toBeUndefined();
  });

  it('sends an offer\'s then-steer but records no row for it', async () => {
    const stub = stubSession(draftedView());
    await mount();
    const context = stub.session.client.getView().inputContext;
    act(() => { effects.props!.onInputMeta?.({ via: 'picked', label: 'Light from the Left' }); effects.props!.onInput({ type: 'submit', text: 'Light from the left', context }); });
    await waitFor(() => expect(messages()).toHaveLength(1));
    act(() => { effects.props!.onInputMeta?.({ via: 'picked', label: 'Light from the Left', then: true }); effects.props!.onInput({ type: 'steer', text: 'Only the left side', context: context! }); });
    expect(stub.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'steer', text: 'Only the left side' }));
    expect(messages()).toHaveLength(1);
  });
});

/** The canvas's Keep: one native History command, as the real canvas publishes it. */
function commitKeepCommand() {
  const state = useEditorStore.getState();
  const before = state.document!;
  const layer = createRasterLayer({ name: 'Ask edit', width: before.width, height: before.height });
  const command = commandPublishedForWitness(state.commitDocumentChange('Ask edit', before, { ...before, layers: [...before.layers, layer], activeLayerId: layer.id }));
  if (!command) throw new Error('Test Keep did not publish.');
  return command;
}

async function draftedTurn(keepOpenPhoto = false, shape: (view: CreativeAssignmentViewV1) => CreativeAssignmentViewV1 = view => view) {
  const checked = shape(await creativeAssignmentCheckedViewFixtureV1());
  let release: (() => void) | null = null;
  const held = { hold: false, command: null as Command | null };
  const stub = stubSession(checked, {
    keep: vi.fn(async review => {
      const historyCommand = commitKeepCommand();
      held.command = historyCommand;
      stub.setView({ ...checked, viewRevision: checked.viewRevision + 2, publication: 'committed', publicationReview: null, displayedFrame: null,
        presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } });
      if (held.hold) await new Promise<void>(resolve => { release = resolve; });
      return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
    }),
  });
  const view = await mount(keepOpenPhoto);
  act(() => { effects.props!.onInput({ type: 'submit', text: 'warmer', context: checked.inputContext }); });
  act(() => { effects.props!.onReply?.('Warmer.', true); });
  await waitFor(() => expect(messages().at(-1)?.unkept).toBe(true));
  return { checked, stub, held, view, release: () => release?.() };
}

describe('a Keep\'s receipt is written in the tick the Keep returns', () => {
  it('after Keep the receipt is present on the very next render', async () => {
    const { checked, held } = await draftedTurn();
    effects.renders.length = 0;
    const seen: Array<{ settled: boolean; receipt: boolean }> = [];
    await act(async () => { await effects.props!.onKeep(checked.publicationReview!); });
    for (const props of effects.renders) {
      const turn = (props.messages ?? []).at(-1)!;
      seen.push({ settled: !turn.unkept, receipt: (askKeepReceipt(held.command)?.turns?.length ?? 0) === 1 });
    }
    expect(seen.some(entry => entry.settled)).toBe(true);
    // No render shows the turn settled while History holds a Keep without the receipt naming it.
    expect(seen.filter(entry => entry.settled && !entry.receipt)).toEqual([]);
    expect(askKeepReceipt(held.command)?.turns).toHaveLength(1);
  });

  it('writes the receipt even when Ask closes while the Keep is publishing, so Cmd+Z can still restore it', async () => {
    const { checked, held, view, release } = await draftedTurn();
    held.hold = true;
    const keeping = effects.props!.onKeep(checked.publicationReview!);
    await waitFor(() => expect(held.command).not.toBeNull());
    view.unmount();
    release();
    await keeping;
    expect(askKeepReceipt(held.command)).toMatchObject({ requests: ['warmer'] });
    expect(askKeepReceipt(held.command)?.turns).toHaveLength(1);
  });
});

describe('Undo of a Keep has its Redo twin, Keep again', () => {
  type Binding = { available: boolean; undone?: boolean; onUndo: () => void; onRedo?: () => void };
  const binding = () => effects.props!.keptUndo as Binding | null | undefined;

  async function kept() {
    const turn = await draftedTurn();
    await act(async () => { await effects.props!.onKeep(turn.checked.publicationReview!); });
    await waitFor(() => expect(binding()?.available).toBe(true));
    return turn;
  }

  it('Undo then Redo restores the same History step', async () => {
    const { held } = await kept();
    const keep = held.command!;
    const layers = useEditorStore.getState().document!.layers.length;
    act(() => binding()!.onUndo());
    expect(useEditorStore.getState().history.redoStack.at(-1)).toBe(keep);
    expect(useEditorStore.getState().document!.layers.length).toBe(layers - 1);
    await waitFor(() => expect(binding()?.onRedo).toBeTypeOf('function'));
    act(() => binding()!.onRedo!());
    const { history, document } = useEditorStore.getState();
    expect(history.undoStack.at(-1)).toBe(keep);
    expect(history.redoStack).toHaveLength(0);
    expect(document!.layers.length).toBe(layers);
    await waitFor(() => expect(messages().at(-1)!.unkept).toBeFalsy());
    expect(binding()?.undone ?? false).toBe(false);
  });

  it('Undo refuses unless the Keep is the top command', async () => {
    const { held } = await kept();
    // The Undo the person can still press: a stale row or pill whose Keep has since been covered by a later edit.
    const undo = binding()!.onUndo;
    const later = commitKeepCommand();
    const layers = useEditorStore.getState().document!.layers.length;
    act(() => undo());
    const { history, document } = useEditorStore.getState();
    expect(history.undoStack.slice(-2)).toEqual([held.command, later]);
    expect(document!.layers.length).toBe(layers);
  });

  it('Keep again stays offered past the next request while that Keep waits in Redo', async () => {
    const { held, checked } = await kept();
    act(() => binding()!.onUndo());
    await waitFor(() => expect(binding()?.undone).toBe(true));
    act(() => { effects.props!.onInput({ type: 'submit', text: 'brighter', context: checked.inputContext }); });
    await waitFor(() => expect(messages().at(-1)?.text).toBe('brighter'));
    expect(binding()?.undone ?? false).toBe(false);
    expect(binding()?.onRedo).toBeTypeOf('function');
    act(() => binding()!.onRedo!());
    expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(held.command);
  });

  it('after the newest Keep is undone, the step rows offer Undo of the Ask Keep now on top of History', async () => {
    const { held, checked } = await kept();
    const first = held.command!;
    act(() => { effects.props!.onInput({ type: 'submit', text: 'brighter', context: checked.inputContext }); });
    act(() => { effects.props!.onReply?.('Brighter.', true); });
    await waitFor(() => expect(messages().at(-1)?.unkept).toBe(true));
    await act(async () => { await effects.props!.onKeep(checked.publicationReview!); });
    const second = held.command!;
    expect(second).not.toBe(first);
    await waitFor(() => expect(binding()?.available).toBe(true));
    act(() => binding()!.onUndo());
    expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(first);
    const step = () => effects.props!.keptUndo as (Binding & { stepUndoAvailable?: boolean; onStepUndo?: () => void }) | null | undefined;
    await waitFor(() => expect(step()?.stepUndoAvailable).toBe(true));
    // The kept line's own Undo is not offered for it: only the step row's.
    expect(step()?.available).toBe(false);
    act(() => step()!.onStepUndo!());
    const { history } = useEditorStore.getState();
    expect(history.undoStack).not.toContain(first);
    expect(history.redoStack.slice(-2)).toEqual([second, first]);
  });

  it('Keep again refuses once anything else has replaced Redo', async () => {
    const { held } = await kept();
    act(() => binding()!.onUndo());
    await waitFor(() => expect(binding()?.onRedo).toBeTypeOf('function'));
    const redo = binding()!.onRedo!;
    const other = commitKeepCommand();
    act(() => redo());
    const { history } = useEditorStore.getState();
    expect(history.undoStack.at(-1)).toBe(other);
    expect(history.undoStack).not.toContain(held.command);
  });

  it('external Redo of undone Ask Keeps reads as Ask\'s own change from the first render, for one or two Keeps in turn', async () => {
    const { held, checked, stub } = await kept();
    const first = held.command!;
    act(() => { effects.props!.onInput({ type: 'submit', text: 'brighter', context: checked.inputContext }); });
    act(() => { effects.props!.onReply?.('Brighter.', true); });
    await waitFor(() => expect(messages().at(-1)?.unkept).toBe(true));
    await act(async () => { await effects.props!.onKeep(checked.publicationReview!); });
    const second = held.command!;
    // Undo both Keeps through the editor (as Cmd+Z / History does), then Redo both in turn.
    await act(async () => { useEditorStore.getState().undo(); });
    await act(async () => { useEditorStore.getState().undo(); });
    effects.renders.length = 0;
    await act(async () => {
      stub.setView({ ...checked, viewRevision: checked.viewRevision + 10, sourceStatus: 'changed', currentDraft: null, publication: 'none', publicationReview: null });
      useEditorStore.getState().redo();
    });
    expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(first);
    // From the very first render after Redo, Ask marks the photo change as its own so "The photo changed" never flashes.
    const changedRenders1 = effects.renders.filter(renderProps => renderProps.view.sourceStatus === 'changed');
    expect(changedRenders1.length).toBeGreaterThan(0);
    for (const renderProps of changedRenders1) {
      expect(renderProps.keptUndo).toMatchObject({ redone: true, readingOwnChange: true });
    }
    expect(binding()?.available).toBe(true);
    effects.renders.length = 0;
    await act(async () => {
      stub.setView({ ...checked, viewRevision: checked.viewRevision + 11, sourceStatus: 'changed', currentDraft: null, publication: 'none', publicationReview: null });
      useEditorStore.getState().redo();
    });
    expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(second);
    const changedRenders2 = effects.renders.filter(renderProps => renderProps.view.sourceStatus === 'changed');
    expect(changedRenders2.length).toBeGreaterThan(0);
    for (const renderProps of changedRenders2) {
      expect(renderProps.keptUndo).toMatchObject({ redone: true, readingOwnChange: true });
    }
    expect(binding()?.available).toBe(true);
  });
});

describe('while a set paints on the project grid', () => {
  afterEach(() => { gridSet.live = false; });

  /** The set goes live on the grid: the next render's gates read it. */
  function goLive(view: ReturnType<typeof render>) {
    gridSet.live = true;
    view.rerender(<EditorCommandRegistryProvider><TooltipProvider>
      <CreativePartnerWorkspaceHost active presentation="column" />
    </TooltipProvider></EditorCommandRegistryProvider>);
  }

  it('a photo draft still keeps: only the set\'s own review in the panel holds Keep', async () => {
    const turn = await draftedTurn();
    goLive(turn.view);
    await act(async () => { await effects.props!.onKeep(turn.checked.publicationReview!); });
    expect(turn.held.command).not.toBeNull();
    expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(turn.held.command);
  });

  it('"the same on the other photos" answers that the set already has its drafts, and starts nothing', async () => {
    const turn = await draftedTurn();
    goLive(turn.view);
    act(() => { effects.props!.onInput({ type: 'submit', text: 'do the same on the other photos', context: turn.checked.inputContext }); });
    await waitFor(() => expect(messages().at(-1)?.reply).toBe(ASK_SET_REVIEW_COPY.replyRepeatSet));
  });
});

describe('a kept fix reaches the repeat offer under a kept project photo', () => {
  it('after a device Keep, the conversation note carries the kept words and a repeat that goes to the set', async () => {
    const turn = await draftedTurn();
    await act(async () => { await effects.props!.onKeep(turn.checked.publicationReview!); });
    await waitFor(() => expect((effects.props!.keptUndo as { available: boolean } | null | undefined)?.available).toBe(true));
    // The note is a fragment: [saved note, AskProjectNextStep]. Its props are what the offer is drawn from.
    const note = effects.props!.slots?.conversationNote as React.ReactElement<{ children: React.ReactNode[] }>;
    const step = note.props.children[1] as React.ReactElement<{ keptRequest?: unknown; onRepeat?: unknown }>;
    expect(step.props.keptRequest).toEqual({ words: expect.stringMatching(/\S/u), madeBy: 'device', markedArea: expect.any(Boolean) });
    expect(step.props.onRepeat).toBeTypeOf('function');
  });

  it('the repeat carries every request the Keep settled, not only the first', async () => {
    const turn = await draftedTurn();
    act(() => { effects.props!.onInput({ type: 'steer', text: 'a bit warmer', context: turn.checked.inputContext! }); });
    act(() => { effects.props!.onReply?.('Warmer still.', true); });
    await waitFor(() => expect(messages().at(-1)?.text).toBe('a bit warmer'));
    await act(async () => { await effects.props!.onKeep(turn.checked.publicationReview!); });
    await waitFor(() => expect((effects.props!.keptUndo as { available: boolean } | null | undefined)?.available).toBe(true));
    const note = effects.props!.slots?.conversationNote as React.ReactElement<{ children: React.ReactNode[] }>;
    const step = note.props.children[1] as React.ReactElement<{ keptRequest?: { words: string } }>;
    expect(step.props.keptRequest?.words).toBe('warmer, a bit warmer');
  });

  it('while the repeat offer shows, the Next row gets no Apply to Other Photos; More Options keeps it', async () => {
    // A kept look is captured, so the Keep offers Apply to Other Photos in the Next row.
    const { useCanvasActions } = await import('@/ui/canvas/CanvasActionsContext');
    const actions = useCanvasActions() as unknown as { captureAskSetReference?: unknown };
    actions.captureAskSetReference = vi.fn(async () => ({ medianLuminance: .4, backdrop: null }));
    // A whole-photo device draft: the only kind a look is taken from.
    const wholePhoto = (view: CreativeAssignmentViewV1) => ({ ...view, currentDraft: { ...view.currentDraft!, graph: { ...view.currentDraft!.graph,
      regions: [], protection: null, operations: view.currentDraft!.graph.operations.filter(operation => operation.scope.kind === 'whole-photo') } },
    displayedFrame: { ...view.displayedFrame!, attempt: { ...view.displayedFrame!.attempt, origin: 'local' } } }) as CreativeAssignmentViewV1;
    try {
    const turn = await draftedTurn(false, wholePhoto);
    await act(async () => { await effects.props!.onKeep(turn.checked.publicationReview!); });
    await waitFor(() => expect(effects.props!.onApplyToOtherPhotos).toBeTypeOf('function'));
    const apply = effects.props!.onApplyToOtherPhotos;
    const note = effects.props!.slots?.conversationNote as React.ReactElement<{ children: React.ReactNode[] }>;
    const step = note.props.children[1] as React.ReactElement<{ onOfferShown?: (shown: boolean) => void }>;
    expect(step.props.onOfferShown).toBeTypeOf('function');
    act(() => { step.props.onOfferShown!(true); });
    expect(effects.props!.onApplyToOtherPhotos).toBeUndefined();
    // The same handler, still one press away in More Options.
    expect(effects.props!.onApplyLookFromOptions).toBe(apply);
    act(() => { step.props.onOfferShown!(false); });
    expect(effects.props!.onApplyToOtherPhotos).toBe(apply);
    } finally { delete actions.captureAskSetReference; }
  });
});

describe('a discarded draft can come back', () => {
  const hooks = () => ({ onBringBack: (effects.props as AskExperienceHostProps | null)?.discardedDraft?.onBringBack as (() => string | null) | undefined });

  it('Discard then Bring back restores the same draft id and writes nothing to History', async () => {
    const { checked, stub } = await draftedTurn();
    const draftId = checked.currentDraft!.branchId;
    const { undoStack, redoStack } = useEditorStore.getState().history;
    act(() => { effects.props!.onInput({ type: 'dismiss-preview' }); });
    stub.setView({ ...checked, viewRevision: checked.viewRevision + 1, currentDraft: null, displayedFrame: null, publicationReview: null });
    await waitFor(() => expect(hooks().onBringBack).toBeTypeOf('function'));
    expect(messages().at(-1)).toMatchObject({ discarded: true });
    stub.dispatch.mockClear();
    let restored: string | null = null;
    act(() => { restored = hooks().onBringBack!(); });
    expect(restored).toBe(draftId);
    expect(messages().at(-1)).toMatchObject({ unkept: true });
    expect(messages().at(-1)!.discarded).toBeUndefined();
    await waitFor(() => expect(stub.dispatch).toHaveBeenCalledWith(expect.objectContaining({ text: 'warmer' })));
    expect(useEditorStore.getState().history.undoStack).toEqual(undoStack);
    expect(useEditorStore.getState().history.redoStack).toEqual(redoStack);
    // The slot is spent: a second Bring back has nothing to restore.
    await waitFor(() => expect(hooks().onBringBack).toBeUndefined());
  });

  it('a new request releases the discarded draft', async () => {
    const { checked, stub } = await draftedTurn();
    act(() => { effects.props!.onInput({ type: 'dismiss-preview' }); });
    stub.setView({ ...checked, viewRevision: checked.viewRevision + 1, currentDraft: null, displayedFrame: null, publicationReview: null });
    await waitFor(() => expect(hooks().onBringBack).toBeTypeOf('function'));
    act(() => { effects.props!.onInput({ type: 'submit', text: 'cooler', context: checked.inputContext }); });
    await waitFor(() => expect(hooks().onBringBack).toBeUndefined());
  });

  it('saying thanks over a strength-adjusted draft keeps the chosen strength for Discard then Bring back', async () => {
    const { checked, stub } = await draftedTurn();
    act(() => { effects.props!.onInput({ type: 'set-strength', percent: 60, context: checked.inputContext! }); });
    act(() => { effects.props!.onInput({ type: 'submit', text: 'thanks', context: checked.inputContext }); });
    expect(messages().at(-1)?.reply).toBe('You’re welcome. What would you like to change next?');
    act(() => { effects.props!.onInput({ type: 'dismiss-preview' }); });
    stub.setView({ ...checked, viewRevision: checked.viewRevision + 1, currentDraft: null, displayedFrame: null, publicationReview: null });
    await waitFor(() => expect(hooks().onBringBack).toBeTypeOf('function'));
    stub.dispatch.mockClear();
    let rev = checked.viewRevision + 2;
    stub.dispatch.mockImplementation(() => {
      stub.setView({ ...checked, viewRevision: rev++ });
      return { code: 'accepted' as const };
    });
    act(() => { hooks().onBringBack!(); });
    await waitFor(() => expect(stub.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'set-strength', percent: 60 })));
  });

  it.each(['asdf qwer', 'asd qwe', 'asdf 😊', '😊', 'thanks', 'what can you do?'])(
    'keeps an open draft and follow-up intact after %j without dispatching or opening the engine',
    async nonEdit => {
      const { checked, stub } = await draftedTurn();
      stub.dispatch.mockClear();
      act(() => { effects.props!.onInput({ type: 'submit', text: nonEdit, context: checked.inputContext }); });
      expect(stub.dispatch).not.toHaveBeenCalled();
      expect(messages().at(-1)?.reply).toBeTruthy();
      expect(messages().at(-1)?.reply).not.toMatch(/image engine/iu);
      // Follow-up still reaches the session right after the non-edit turn.
      act(() => { effects.props!.onInput({ type: 'steer', text: 'a bit more', context: checked.inputContext! }); });
      expect(stub.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'steer', text: 'a bit more' }));
    },
  );

  it.each(['thanks', 'what can you do?', '😊', 'asdf qwer'])(
    'preserves a discarded draft’s Bring it back offer after %j',
    async nonEdit => {
      const { checked, stub } = await draftedTurn();
      act(() => { effects.props!.onInput({ type: 'dismiss-preview' }); });
      stub.setView({ ...checked, viewRevision: checked.viewRevision + 1, currentDraft: null, displayedFrame: null, publicationReview: null });
      await waitFor(() => expect(hooks().onBringBack).toBeTypeOf('function'));
      act(() => { effects.props!.onInput({ type: 'submit', text: nonEdit, context: checked.inputContext }); });
      expect(hooks().onBringBack).toBeTypeOf('function');
    },
  );

  it('recovers cleanly for the next plain wish after a failed photo admission and closes engine setup on a question', async () => {
    const base = creativeAssignmentViewFixtureV1({ brief: null, source: null, sourceStatus: 'unavailable', inputContext: null });
    const admitSource = vi.fn<CreativePartnerCanvasSessionV1['admitSource']>()
      .mockRejectedValueOnce(new Error('read failed'))
      .mockResolvedValue({ code: 'admitted' });
    const stub = stubSession(base, { admitSource });
    useEditorStore.setState({ document: createBlankDocument(20, 20, 'Photo') });
    render(<EditorCommandRegistryProvider><TooltipProvider><CreativePartnerWorkspaceHost active presentation="column" /></TooltipProvider></EditorCommandRegistryProvider>);
    await waitFor(() => expect(effects.props).not.toBeNull());
    // 1. Failed photo admission leaves the next plain wish working cleanly.
    act(() => { effects.props!.onInput({ type: 'submit', text: 'make it warmer', context: null }); });
    await waitFor(() => expect(admitSource).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(effects.props!.checkingPhoto).toBe(false));
    stub.dispatch.mockClear();
    act(() => { effects.props!.onInput({ type: 'submit', text: 'make it brighter', context: null }); });
    await waitFor(() => expect(stub.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: 'make it brighter' })));

    // 2. Answering a question ("what can you do?") closes an open engine setup card (Finding 6).
    const hostProps = () => effects.props as AskExperienceHostProps;
    if (effects.props!.onConnectEngine) {
      act(() => { effects.props!.onConnectEngine!('remove the lamp'); });
      await waitFor(() => expect(hostProps().engineSetupOpen).toBe(true));
      act(() => { effects.props!.onInput({ type: 'submit', text: 'what can you do?', context: null }); });
      await waitFor(() => expect(hostProps().engineSetupOpen).toBe(false));
    }
  });
});

describe('project Ask routes look words to the look on the page first', () => {
  const look: HandBuiltMethodSettings = { name: '', request: '', margin: 0.25, background: '#ffffff', shadow: 'keep', size: { width: 1600, height: 1600 } };
  let withdraw: (() => void) | null = null;
  afterEach(() => {
    withdraw?.(); withdraw = null;
    useLibraryStore.setState({ projects: [], hubProjectId: null });
    useEditorStore.setState({ hubOpen: false });
  });

  async function projectAsk(id: string) {
    const project = { id, name: 'Sample products', createdAt: 1, updatedAt: 1, documents: [1, 2, 3].map(n => ({
      id: `${id}-photo-${n}`, title: `Photo ${n}`, width: 400, height: 300, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}-${n}` } })) };
    clearAskProjectConversation(askProjectConversationKey(project.id, project.createdAt));
    useLibraryStore.setState({ projects: [project] as never, hubProjectId: project.id });
    const base = creativeAssignmentViewFixtureV1({ brief: null, source: null, sourceStatus: 'unavailable', inputContext: null });
    const stub = stubSession(base);
    render(<EditorCommandRegistryProvider><TooltipProvider>
      <CreativePartnerWorkspaceHost active presentation="column" />
    </TooltipProvider></EditorCommandRegistryProvider>);
    act(() => useEditorStore.setState({ document: null, hubOpen: true }));
    await waitFor(() => expect(effects.props).not.toBeNull());
    return { project, stub };
  }

  it('a project "light grey" submit revises the look and records one turn', async () => {
    const revise = vi.fn(() => true);
    const { stub } = await projectAsk('look-route');
    withdraw = provideAskProjectLook({ projectId: 'look-route', route: words => lookRequestRoute({ words, look: { settings: look } }), revise });
    act(() => { effects.props!.onInput({ type: 'submit', text: 'Light grey background', context: null }); });
    expect(revise).toHaveBeenCalledTimes(1);
    expect(revise).toHaveBeenCalledWith(expect.objectContaining({ kind: 'revise', settings: expect.objectContaining({ background: '#f2f2f2' }) }));
    await waitFor(() => expect(messages()).toHaveLength(1));
    expect(messages()[0]).toMatchObject({ role: 'user', text: 'Light grey background', reply: expect.stringContaining('Trying it on the 3 samples.') });
    expect(stub.dispatch).not.toHaveBeenCalled();
  });

  // The send button reads the look's own reading of the words while they are typed (Send revises the look before any
  // engine step); typing must never revise it, and the button names this device for words the look takes.
  it('typing look words names this device on the send button and never revises the look', async () => {
    const revise = vi.fn(() => true);
    await projectAsk('look-label');
    withdraw = provideAskProjectLook({ projectId: 'look-label', route: words => lookRequestRoute({ words, look: { settings: look } }), revise });
    act(() => { effects.props!.onDraftChange({ text: 'Light grey background', context: null }); });
    await waitFor(() => expect(effects.props!.slots?.submitLabel).toBe(ASK_COPY.submit));
    expect(revise).not.toHaveBeenCalled();
  });

  // No engine and no new Ask here, so nobody could do the handles: the words stay, and nothing happens before Send is pressed again.
  it('words the look follows only in part wait where nobody can take them, and say what was not followed', async () => {
    const revise = vi.fn(() => true), text = 'Light grey background and make the handles red';
    const { stub } = await projectAsk('look-half');
    withdraw = provideAskProjectLook({ projectId: 'look-half', route: words => lookRequestRoute({ words, look: { settings: look } }), revise });
    act(() => { effects.props!.onDraftChange({ text, context: null }); });
    act(() => { effects.props!.onInput({ type: 'submit', text, context: null }); });
    expect(revise).not.toHaveBeenCalled();
    expect(messages()).toHaveLength(0);
    await waitFor(() => expect(render(<TooltipProvider>{effects.props!.slots!.project}</TooltipProvider>).container.textContent)
      .toContain('Did not understand “make the handles red”, so nothing has changed. Press Send again for the rest: light gray background.'));
    expect(effects.props!.draft.text).toBe(text);
    act(() => { effects.props!.onInput({ type: 'submit', text, context: null }); });
    expect(revise).toHaveBeenCalledWith(expect.objectContaining({ settings: expect.objectContaining({ background: '#f2f2f2' }) }));
    await waitFor(() => expect(messages()[0]).toMatchObject({ text, reply: expect.stringContaining('Skipped “make the handles red”.') }));
    expect(stub.dispatch).not.toHaveBeenCalled();
  });

  it('words the look cannot take go on to project Ask, and the look is untouched', async () => {
    const revise = vi.fn(() => true);
    await projectAsk('look-hand');
    withdraw = provideAskProjectLook({ projectId: 'look-hand', route: words => lookRequestRoute({ words, look: { settings: look } }), revise });
    act(() => { effects.props!.onInput({ type: 'submit', text: 'remove the price sticker', context: null }); });
    expect(revise).not.toHaveBeenCalled();
    expect(messages().some(message => message.reply?.includes('samples'))).toBe(false);
  });
});

describe('a project photo keeps the project in view', () => {
  afterEach(() => { useLibraryStore.setState({ projects: [], hubProjectId: null }); });

  async function projectPhoto() {
    const project = { id: 'pinned', name: 'Sample products', createdAt: 2, updatedAt: 2, documents: [{
      id: 'honey', title: 'Honey jar', width: 20, height: 10, layerCount: 1, thumbnail: null, addedAt: 2,
      source: { kind: 'snapshot' as const, tileDocumentId: 'tile-honey' } }] };
    const key = askProjectConversationKey(project.id, project.createdAt);
    clearAskProjectConversation(key);
    useLibraryStore.setState({ projects: [project] as never, hubProjectId: project.id });
    const photo = createBlankDocument(20, 10, 'Honey jar');
    useEditorStore.setState({ document: photo, hubOpen: false });
    rememberProjectDocumentLink(photo.id, { projectId: project.id, refId: 'honey' });
    return { project, key };
  }

  it('pins the project row above the photo\'s turns, and its click goes back to the project', async () => {
    const { project } = await projectPhoto();
    stubSession(draftedView());
    render(<EditorCommandRegistryProvider><TooltipProvider><CreativePartnerWorkspaceHost active presentation="column" /></TooltipProvider></EditorCommandRegistryProvider>);
    await waitFor(() => expect(effects.props?.slots?.project).toBeTruthy());
    const slot = render(<>{effects.props!.slots!.project}</>);
    const row = slot.container.querySelector(`[data-ask-project-pinned="${project.id}"]`);
    expect(row?.textContent).toContain('Sample products');
    act(() => { (row as HTMLButtonElement).click(); });
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
  });

  it('keeps Export quiet on a project photo, so the save row holds the one filled button', async () => {
    await projectPhoto();
    stubSession(draftedView());
    render(<EditorCommandRegistryProvider><TooltipProvider><CreativePartnerWorkspaceHost active presentation="column" /></TooltipProvider></EditorCommandRegistryProvider>);
    await waitFor(() => expect(effects.props?.view?.assignmentId).toBeTruthy());
    expect(effects.props!.exportQuiet).toBe(true);
  });

  it('a Keep on a project photo writes one kept-fix line into the project thread', async () => {
    const { key } = await projectPhoto();
    const { checked } = await draftedTurn(true);
    await act(async () => { await effects.props!.onKeep(checked.publicationReview!); });
    const lines = readAskProjectConversation(key).filter(isAskProjectKeptFix);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ keptPhotoId: 'honey' });
    // Named as the step row and the bar name the change, not by the internal request words.
    expect(lines[0]!.text).toBe('Warmer');
  });
});

// Order matters: the check runs at most once per page load, so the never-connected case goes first.
describe('opening Ask checks the engine only on a browser that has connected before', () => {
  afterEach(() => { localStorage.removeItem(ENGINE_SEEN_STORAGE_KEY); });

  it('starts no probe without the seen flag', async () => {
    stubSession(draftedView());
    await mount();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(engineProbe.check).not.toHaveBeenCalled();
  });

  it('probes once when Ask opens with the seen flag, and not again on the next open', async () => {
    localStorage.setItem(ENGINE_SEEN_STORAGE_KEY, '1');
    stubSession(draftedView());
    const first = await mount();
    await waitFor(() => expect(engineProbe.check).toHaveBeenCalled());
    const calls = engineProbe.check.mock.calls.length;
    first.unmount();
    stubSession(draftedView());
    await mount();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(engineProbe.check.mock.calls.length).toBe(calls);
  });
});
