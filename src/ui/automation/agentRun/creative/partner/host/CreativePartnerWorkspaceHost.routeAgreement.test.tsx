// @vitest-environment jsdom
import { useContext } from 'react';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { ASK_ENGINE_TURN_COPY } from '@/ui/automation/agentRun/creative/partner/askEngineTurnCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_OFFER_COPY } from '@/ui/automation/agentRun/creative/partner/askOfferCopy';
import { ASK_ROUTE_LINE_COPY } from '@/ui/automation/agentRun/creative/partner/askRouteLineCopy';
import { peekAskReference, resetAskReferenceAttachmentState, stageAskReference } from '@/ui/automation/agentRun/creative/partner/askReferenceAttachmentState';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import type { GeneralImageTaskEntry as Entry } from '@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { GeneralImageThreadContext } from '@/ui/automation/agentRun/generalImage/generalImageThreadSeat';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { renderStrict } from '@/ui/automation/agentRun/creative/partner/testing/renderStrict';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';

// The send button and route line say where a press goes, and a press goes there: with the engine's panel open (where
// only a live run's queue takes the words), and for a compound perspective request, which opens the engine's review
// (or its setup, unpaired) whatever this device could serve.
const effects = vi.hoisted(() => ({
  createSession: vi.fn(),
  dispatch: vi.fn(() => ({ code: 'accepted' as const })),
  queue: vi.fn((_text: string) => true),
  opened: [] as string[],
  /** Requests sent through the remembered setup, and the attached image each engine hand-off could take. */
  express: [] as string[],
  images: [] as (string | null)[],
  capture: vi.fn(async () => null),
  connection: null as null | { phase: 'checking' | 'absent' | 'found' | 'connected'; worker: GeneralImageWorkerStatus | null; needsReconnect: boolean },
}));
const status: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'route-line', runtime: 'ready',
  provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null,
};
// The hold on a control that has just changed meaning has its own tests (AskSwapHold); here each press comes at once.
vi.mock('@/ui/primitives/startHeldAfterStop', async original => ({ ...await original<object>(), useHeldAfterSwap: () => false }));

vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  const real = actual.generalImageConnection;
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...real, discover: async () => {}, get: () => effects.connection ?? real.get() } };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null, generalImage: { capture: effects.capture } };
  return { useCanvasActions: () => actions };
});
// The engine's entry, reduced to what the host reads from it: its open state, the live run it seats in Ask's thread, and
// the review requests the host hands it.
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry', () => ({
  GeneralImageTaskEntry: (props: Parameters<typeof Entry>[0]) => {
    const seat = useContext(GeneralImageThreadContext);
    // As `GeneralImageTaskPanel` reads it at mount: the image goes with exactly the words that opened the engine.
    const image = (goal: string) => effects.images.push(peekAskReference(useEditorStore.getState().document?.id ?? null, goal)?.name ?? null);
    if (props.openRequest && !effects.opened.includes(props.openRequest.goal ?? '')) { effects.opened.push(props.openRequest.goal ?? ''); image(props.openRequest.goal ?? ''); }
    if (props.expressRequest && !effects.express.includes(props.expressRequest.goal)) { effects.express.push(props.expressRequest.goal); image(props.expressRequest.goal); }
    return <div>
      <button type="button" onClick={() => props.onOpenChange?.(true)}>Open stub engine</button>
      <button type="button" onClick={() => seat?.onLiveTurn({ queue: effects.queue, stop: () => undefined })}>Start stub run</button>
      <button type="button" onClick={() => seat?.onLiveTurn(null)}>End stub run</button>
      <button type="button" onClick={() => seat?.onPausedTurn?.({ goal: 'Replace the sign', status: 'Paused. The time limit keeps running.', spend: '$0.13 image generation · 1 try used' })}>Pause stub run</button>
      <button type="button" onClick={() => seat?.onPausedTurn?.(null)}>Resume stub run</button>
    </div>;
  },
}));
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));

function idleSession(steer = false, model = false) {
  const fixture = creativeAssignmentViewFixtureV1(steer ? {} : { brief: null });
  let view = { ...fixture, actions: { ...fixture.actions, steer: { ...fixture.actions.steer, enabled: steer } } } as typeof fixture;
  const listeners = new Set<() => void>();
  const dispatch = effects.dispatch;
  const client = {
    getView: () => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getReviewedRegions: () => null,
    dispatch,
  };
  const recovery = { retirement: null, busy: false, failure: null, notice: null };
  const provider = { route: model ? 'model' : 'local', provider: 'openai', model: 'test', available: false, status: 'idle', failure: null, review: null } as const;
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
  };
  return {
    session,
    resize: (width: number) => act(() => {
      view = { ...view, viewRevision: view.viewRevision + 1, source: view.source ? { ...view.source, width } : view.source };
      listeners.forEach(listener => listener());
    }),
  };
}


const token = 'a'.repeat(64);
const setup = {
  pairingAddress: `http://127.0.0.1:48732/#${token}`, sharePreviews: true, maxModelCostMicros: 900_000,
  pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null,
} as const;
const line = () => document.querySelector('[data-ask-route-line]')?.textContent ?? null;
const sendButton = () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const send = () => sendButton().getAttribute('aria-label');
const press = async () => {
  fireEvent.click(sendButton());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
};

async function renderAsk(phase: 'checking' | 'absent' | 'found' | 'connected', paired: boolean, { paid = false, steer = false, needsReconnect = false, model = false } = {}) {
  effects.connection = { phase, worker: phase === 'connected' ? status : null, needsReconnect };
  if (paired) generalImageSessionSetup.set(paid ? { ...setup, allowImageServices: true, maxImageCostMicros: 250_000, imageServiceName: 'fixture / image' } : setup);
  effects.createSession.mockResolvedValue(idleSession(steer, model).session);
  useEditorStore.setState({ document: createBlankDocument(1600, 1200, 'Drawn') });
  renderStrict(<EditorCommandRegistryProvider><TooltipProvider><CreativePartnerWorkspaceHost active presentation="column" /></TooltipProvider></EditorCommandRegistryProvider>);
  const composer = await screen.findByRole('textbox', { name: steer ? ASK_COPY.correctionLabel : ASK_COPY.initialLabel });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  return composer;
}
// The entry sits in Ask's engine slot, which is hidden from the accessibility tree while the panel is open.
const stub = (name: string) => screen.getByRole('button', { name, hidden: true });
const type = (composer: HTMLElement, value: string) => fireEvent.change(composer, { target: { value } });

const initialExperienceMode = useEditorStore.getState().experienceMode;
beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => {
  cleanup();
  effects.connection = null;
  effects.opened.length = 0;
  effects.express.length = 0;
  effects.images.length = 0;
  resetAskReferenceAttachmentState();
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null });
  generalImageSessionSetup.clear();
  resetAskAreaState();
  useEditorStore.setState({ document: null, experienceMode: initialExperienceMode });
  effects.dispatch.mockClear();
  effects.queue.mockClear();
  effects.capture.mockClear();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('Ask route with the engine panel open', () => {
  // The press joins the live run's queue whatever the status check says; the old line waited for 'connected'.
  it('names the engine while a live run takes the words, before the status check settles, and the press joins that run', async () => {
    const composer = await renderAsk('found', true);
    fireEvent.click(stub('Open stub engine'));
    fireEvent.click(stub('Start stub run'));
    for (const words of ['Put it on a beach', 'Make it brighter']) {
      type(composer, words);
      expect(send()).toBe(ASK_COPY.submitEngine);
      expect(line()).toBe(ASK_ROUTE_LINE_COPY.engine(null));
    }
    await press();
    expect(effects.queue).toHaveBeenCalledWith('Make it brighter');
    expect(effects.dispatch).not.toHaveBeenCalled();
  });
  // No live run: the box sends nothing, so it may not name this device or the engine.
  it('names no route when no run is live, even connected and for words this device serves', async () => {
    const composer = await renderAsk('connected', true);
    fireEvent.click(stub('Open stub engine'));
    for (const words of ['Put it on a beach', 'Make it brighter']) {
      type(composer, words);
      expect(send()).toBe(ASK_COPY.submit);
      expect(line()).toBeNull();
    }
    fireEvent.click(stub('Start stub run'));
    expect(send()).toBe(ASK_COPY.submitEngine);
    fireEvent.click(stub('End stub run'));
    expect(send()).toBe(ASK_COPY.submit);
    await press();
    expect(effects.queue).not.toHaveBeenCalled();
    expect(effects.dispatch).not.toHaveBeenCalled();
  });
});

describe('Ask Activity with a paused engine request', () => {
  it('lists the paused request under Needs You with the engine\'s own words, and Open Request goes back to the conversation', async () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    await renderAsk('connected', true);
    fireEvent.click(stub('Pause stub run'));
    fireEvent.click(screen.getByRole('radio', { name: ASK_COPY.activity }));
    expect(screen.getByText('Paused. The time limit keeps running.')).toBeTruthy();
    expect(screen.getByText('$0.13 image generation · 1 try used')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open Request Replace the sign' }));
    expect((screen.getByRole('radio', { name: ASK_COPY.activity }) as HTMLElement).getAttribute('aria-checked')).toBe('false');
    expect(effects.queue).not.toHaveBeenCalled();
    expect(effects.dispatch).not.toHaveBeenCalled();
    fireEvent.click(stub('Resume stub run'));
    fireEvent.click(screen.getByRole('radio', { name: ASK_COPY.activity }));
    expect(screen.queryByText('Paused. The time limit keeps running.')).toBeNull();
  });
});

// The panel holding a paused request may step aside for Activity, which lists that request; it never hides an engine open.
describe('Ask Activity beside the open engine panel', () => {
  const activityRadio = () => screen.getByRole('radio', { name: ASK_COPY.activity });
  const activityBody = () => document.querySelector<HTMLElement>('[id$="-body-activity"]');
  const conversationBody = () => document.querySelector<HTMLElement>('[data-ask-conversation-scroll="true"]')!;
  const openPausedActivity = async () => {
    useEditorStore.setState({ experienceMode: 'pro' });
    await renderAsk('connected', true);
    fireEvent.click(stub('Open stub engine'));
    fireEvent.click(stub('Pause stub run'));
    fireEvent.click(activityRadio());
  };
  it('opens Activity over a paused run with one Needs You card carrying the engine\'s words and spend, and sends or charges nothing', async () => {
    await openPausedActivity();
    expect(activityRadio().getAttribute('aria-checked')).toBe('true');
    expect(activityBody()?.hidden).toBe(false);
    expect(conversationBody().hidden).toBe(true);
    const needsYou = screen.getByRole('heading', { name: /^Needs You \(1\)$/ }).closest('section')!;
    expect(needsYou.querySelectorAll('article')).toHaveLength(1);
    expect(needsYou.textContent).toContain('Paused. The time limit keeps running.');
    expect(needsYou.querySelector('[data-activity-spend]')?.textContent).toBe('$0.13 image generation · 1 try used');
    // The panel stays mounted (hidden with the conversation), so the paused run and its result are not dropped.
    expect(stub('Resume stub run')).toBeTruthy();
    expect(effects.queue).not.toHaveBeenCalled();
    expect(effects.dispatch).not.toHaveBeenCalled();
    expect(effects.capture).not.toHaveBeenCalled();
    expect(effects.opened).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Open Request Replace the sign' }));
    expect(activityRadio().getAttribute('aria-checked')).toBe('false');
    expect(conversationBody().hidden).toBe(false);
    expect(effects.opened).toEqual([]);
  });
  it('returns to the conversation when an engine open lands while Activity shows', async () => {
    await openPausedActivity();
    expect(activityBody()?.hidden).toBe(false);
    fireEvent.click(stub('Open stub engine'));
    expect(activityRadio().getAttribute('aria-checked')).toBe('false');
    expect(conversationBody().hidden).toBe(false);
    expect(activityBody()).toBeNull();
  });
  it('keeps Context out of reach and leaves Activity once the run is no longer paused', async () => {
    await openPausedActivity();
    fireEvent.click(screen.getByRole('radio', { name: ASK_COPY.context }));
    expect(activityRadio().getAttribute('aria-checked')).toBe('true');
    fireEvent.click(stub('Resume stub run'));
    expect(activityRadio().getAttribute('aria-checked')).toBe('false');
    expect(conversationBody().hidden).toBe(false);
    fireEvent.click(activityRadio());
    expect(activityRadio().getAttribute('aria-checked')).toBe('false');
    fireEvent.click(stub('Pause stub run'));
    expect(conversationBody().hidden).toBe(false);
  });
});

describe('Ask route for a compound perspective request', () => {
  const words = 'Fix the perspective and brighten the photo.';
  it('says Review and Send… with a pairing, and the press opens the engine review, not this device', async () => {
    const composer = await renderAsk('connected', true);
    type(composer, words);
    expect(send()).toBe(ASK_OFFER_COPY.reviewInEngine);
    expect(line()).toBe(ASK_ROUTE_LINE_COPY.engine(null));
    await press();
    expect(effects.opened).toEqual([words]);
    expect(effects.dispatch).not.toHaveBeenCalled();
    expect(effects.capture).not.toHaveBeenCalled();
  });
  it('takes the neutral Send and no line without a pairing, where the press opens the engine setup', async () => {
    const composer = await renderAsk('found', false);
    type(composer, words);
    expect(send()).toBe(ASK_COPY.submit);
    expect(line()).toBeNull();
    await press();
    expect(effects.dispatch).not.toHaveBeenCalled();
    expect(effects.capture).not.toHaveBeenCalled();
    // Ask's session never answers it: the one reply names the route.
    expect([...document.querySelectorAll('[data-ask-reply]')].map(reply => reply.textContent)).toEqual([ASK_ENGINE_TURN_COPY.line.engine]);
  });
  // A plain perspective request (not compound) keeps its own step; the label is unchanged for it.
  it('leaves a plain perspective request on this device', async () => {
    const composer = await renderAsk('connected', true);
    type(composer, 'Straighten the verticals');
    expect(send()).toBe(ASK_COPY.submit);
  });
});

// The attached image's line comes from the decision Send takes, and each case presses Send to see where the words and
// the image went.
describe('Ask route for an attached image', () => {
  const CAN_GO = 'Can go to the image engine after you confirm';
  const STAYS = 'Stays on this device unless you confirm';
  const pill = () => document.querySelector('[data-ask-reference-route]')?.textContent ?? null;
  const attach = async () => {
    act(() => stageAskReference(useEditorStore.getState().document!.id, { file: new File(['x'], 'badge.png', { type: 'image/png' }), name: 'badge.png', width: 256, height: 128 }));
    await waitFor(() => expect(document.querySelector('[data-ask-reference-pill]')).toBeTruthy());
  };
  const reachedEngine = () => [...effects.express, ...effects.opened];

  it('says nothing until there are words, whatever the engine is', async () => {
    const composer = await renderAsk('connected', true);
    await attach();
    expect(pill()).toBeNull();
    type(composer, 'Make it brighter');
    expect(pill()).toBe(STAYS);
    type(composer, '');
    expect(pill()).toBeNull();
    expect(line()).toBeNull();
  });
  it.each([
    ['engine on', 'connected', true], ['engine off', 'found', false], ['paired engine gone', 'absent', true],
  ] as const)('an on-device request stays here, and the press sends nothing to the engine (%s)', async (_case, phase, paired) => {
    const composer = await renderAsk(phase, paired);
    await attach();
    type(composer, 'Make it brighter');
    expect([line(), pill()]).toEqual([ASK_ROUTE_LINE_COPY.onDevice, STAYS]);
    await press();
    expect(effects.dispatch).toHaveBeenCalled();
    expect(reachedEngine()).toEqual([]);
  });
  it.each([
    ['paid images on', true, ASK_ROUTE_LINE_COPY.engine(null) + ASK_ROUTE_LINE_COPY.upTo(250_000, null)],
    ['paid images off', false, ASK_ROUTE_LINE_COPY.engine(null)],
  ] as const)('an engine request can take the image, and the press hands both over (%s)', async (_case, paid, said) => {
    const composer = await renderAsk('connected', true, { paid });
    await attach();
    type(composer, 'Put it on a beach');
    expect([line(), pill()]).toEqual([said, CAN_GO]);
    await press();
    expect(effects.express).toEqual(['Put it on a beach']);
    expect(effects.images).toEqual(['badge.png']);
    expect(effects.dispatch).not.toHaveBeenCalled();
  });
  it('a request that opens the engine review can take the image too', async () => {
    const composer = await renderAsk('connected', true);
    await attach();
    type(composer, 'Use the image engine to make the photo a little warmer.');
    expect(pill()).toBe(CAN_GO);
    await press();
    expect(effects.opened).toHaveLength(1);
    expect(effects.images).toEqual(['badge.png']);
  });
  it.each([
    ['not paired', 'found', false, false], ['paired engine gone', 'absent', true, false], ['needs reconnecting', 'connected', true, true],
  ] as const)('names no route for engine words with the engine off (%s)', async (_case, phase, paired, needsReconnect) => {
    const composer = await renderAsk(phase, paired, { needsReconnect });
    await attach();
    type(composer, 'Put it on a beach');
    expect([line(), pill()]).toEqual([null, null]);
  });
  it('says nothing about the image during a live run, whose queue takes the words alone', async () => {
    const composer = await renderAsk('connected', true);
    await attach();
    fireEvent.click(stub('Open stub engine'));
    fireEvent.click(stub('Start stub run'));
    type(composer, 'Put it on a beach');
    expect([line(), pill()]).toEqual([ASK_ROUTE_LINE_COPY.engine(null), null]);
    await press();
    expect(effects.queue).toHaveBeenCalledExactlyOnceWith('Put it on a beach');
    expect(effects.images).toEqual([]);
    fireEvent.click(stub('End stub run'));
    type(composer, 'Make it brighter');
    expect([line(), pill()]).toEqual([null, null]);
  });
  // This device answers a removal first; when it declines, the engine's review opens by itself with the image listed.
  it('does not promise that the image stays for a removal', async () => {
    const composer = await renderAsk('connected', true);
    await attach();
    for (const words of ['Remove the watermark', 'Remove the logo in the corner']) {
      type(composer, words);
      expect(pill()).toBeNull();
    }
  });
  // `askInput` takes its perspective step for a submit only, so the same words as a steer never reach the engine.
  it('names no engine for a steer, which this device answers', async () => {
    const composer = await renderAsk('connected', true, { steer: true });
    await attach();
    type(composer, 'Fix the perspective and brighten the photo.');
    expect(line()).not.toBe(ASK_ROUTE_LINE_COPY.engine(null));
    expect(pill()).not.toBe(CAN_GO);
    await press();
    expect(effects.dispatch).toHaveBeenCalled();
    expect(reachedEngine()).toEqual([]);
  });
  it('names no engine for "keep it", which Ask answers itself', async () => {
    const composer = await renderAsk('connected', true);
    await attach();
    type(composer, 'keep it');
    expect([line(), pill()]).toEqual([null, null]);
    await press();
    expect(reachedEngine()).toEqual([]);
  });
  // Ask's own turn then goes to the person's model provider with the photo, reviewed once and not on every follow-up.
  it('claims no device route while Ask runs on a model provider', async () => {
    const composer = await renderAsk('connected', true, { model: true });
    await attach();
    type(composer, 'Make it brighter');
    expect([line(), pill()]).toEqual([null, null]);
    type(composer, 'Put it on a beach');
    expect([line(), pill()]).toEqual([ASK_ROUTE_LINE_COPY.engine(null), CAN_GO]);
  });
  // An upscale runs on this device; the same words over a photo that is already larger are no upscale. The words stay
  // in the box while the photo is resized, so the route has to follow the photo and not only the words.
  it('follows a photo that changed size after the words were typed', async () => {
    const composer = await renderAsk('connected', true);
    await attach();
    const words = 'Resize to 3200x2400';
    const resize = (width: number, height: number) => act(() => useEditorStore.setState(state => ({
      document: { ...state.document!, revision: state.document!.revision + 1, width, height } })));
    type(composer, words);
    const small = [line(), pill()];
    expect(small).toEqual([ASK_ROUTE_LINE_COPY.onDevice, STAYS]);
    resize(8000, 6000);
    const large = [line(), pill()];
    expect(large).not.toEqual(small);
    type(composer, '');
    type(composer, words);
    expect([line(), pill()]).toEqual(large);
    resize(1600, 1200);
    expect([line(), pill()]).toEqual(small);
  });
  // The label mirrors `askInput`'s order rather than sharing it, so every row presses Send and compares.
  it.each([
    'Make it brighter', 'Straighten the photo', 'Make it warmer and add contrast', 'Put it on a beach', 'Replace the sky with a sunset',
    'Use the image engine to make it warmer', 'Fix the perspective and brighten the photo.', 'keep it', 'undo', 'Remove the logo in the corner',
    'Make it look like brushed glass', 'Match this photo to the others', 'What is the weather today?', 'Match the look of this image.',
    'Use this image as the background.', 'Put this image in the photo.',
  ])('what the pill says agrees with where the press goes: %s', async words => {
    const composer = await renderAsk('connected', true);
    await attach();
    type(composer, words);
    const said = pill();
    await press();
    expect(said === CAN_GO).toBe(reachedEngine().length > 0);
    expect(effects.images).toEqual(said === CAN_GO ? ['badge.png'] : []);
  });
  it('says nothing about the image while Ask sits on a project, whose requests are not about the open photo', async () => {
    useAgentWorkspaceStore.setState({ projectScopeId: 'project-1' });
    const composer = await renderAsk('connected', true);
    await attach();
    for (const words of ['Make it brighter', 'Put it on a beach']) {
      type(composer, words);
      expect(pill()).toBeNull();
    }
  });
});
