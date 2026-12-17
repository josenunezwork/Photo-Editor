// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { resetAskAreaState, resolveActiveAskArea, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { GENERAL_IMAGE_SEND_CARD_COPY as CARD } from '@/ui/automation/agentRun/generalImage/generalImageSendCardCopy';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { EditorCommandRegistryProvider, useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';

type CanvasEngine = NonNullable<CanvasActions['generalImage']>;
const effects = vi.hoisted(() => ({
  createSession: vi.fn(),
  discover: vi.fn(async () => {}),
  capture: vi.fn<CanvasEngine['capture']>(async () => null),
  propose: vi.fn<GeneralImageWorkerPort['propose']>(),
  experiment: vi.fn<GeneralImageWorkerPort['experiment']>(),
  imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>(),
  open: new Set<number>(),
  express: new Set<number>(),
}));

const status: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'brush-test', runtime: 'ready',
  provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null,
};
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...actual.generalImageConnection, discover: effects.discover } };
});
vi.mock('@/lib/automation/generalImage/client', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/client')>();
  return {
    ...actual,
    createGeneralImageWorkerClient: (): GeneralImageWorkerPort => ({
      status: async () => status,
      deliveryGateStatus: async () => ({
        version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, ready: false, segmentation: null, gateVersion: 1,
      }),
      propose: effects.propose, experiment: effects.experiment, imageEdit: effects.imageEdit, cancel: vi.fn(async () => {}),
    }),
  };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = {
    createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null,
    generalImage: { capture: effects.capture },
  };
  return { useCanvasActions: () => actions };
});
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry')>();
  return { GeneralImageTaskEntry: (props: Parameters<typeof actual.GeneralImageTaskEntry>[0]) => {
    if (props.openRequest) effects.open.add(props.openRequest.id);
    if (props.expressRequest) effects.express.add(props.expressRequest.id);
    return <actual.GeneralImageTaskEntry {...props} />;
  } };
});
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));

function RegisteredRetouchTools() {
  const registry = useEditorCommandRegistry();
  useLayoutEffect(() => registry.registerCommands([
    { id: 'tool:heal', title: 'Healing Brush', group: 'Tools', enabled: true, run: vi.fn() },
    { id: 'tool:clone', title: 'Clone', group: 'Tools', enabled: true, run: vi.fn() },
  ]).release, [registry]);
  return null;
}

function decliningSession() {
  let view = creativeAssignmentViewFixtureV1({ brief: null });
  view = { ...view, actions: { ...view.actions, steer: { enabled: false, reason: 'invalid-input' } } };
  const listeners = new Set<() => void>();
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const client = {
    getView: () => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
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
  };
  effects.createSession.mockResolvedValue(session);
  return {
    dispatch,
    decline: () => act(() => {
      view = { ...view, viewRevision: view.viewRevision + 1, refusal: 'mark-removal-not-isolated' };
      listeners.forEach(listener => listener());
    }),
  };
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  generalImageSessionSetup.clear();
  resetAskAreaState();
  useEditorStore.setState({ document: null });
  vi.restoreAllMocks();
  vi.clearAllMocks();
  effects.open.clear();
  effects.express.clear();
});

it.each(['kept', 'offered', 'none'] as const)('keeps the brushed area and waits for Send after a local decline (%s engine)', async engine => {
  const { dispatch, decline } = decliningSession();
  const photo = createBlankDocument(20, 10, 'Mailbox');
  const brushedMask = new Float32Array(photo.width * photo.height).fill(0.8, 40, 60);
  useEditorStore.setState({ document: photo });
  setAskMarkedArea({ documentId: photo.id, revision: photo.revision, width: photo.width, height: photo.height }, brushedMask);
  const token = 'a'.repeat(64);
  if (engine === 'offered') generalImageSessionSetup.offer(token);
  if (engine === 'kept') generalImageSessionSetup.set({
    pairingAddress: `http://127.0.0.1:48732/#${token}`, sharePreviews: true, maxModelCostMicros: 900_000,
    pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null,
  });

  render(<EditorCommandRegistryProvider><TooltipProvider>
    <RegisteredRetouchTools />
    <CreativePartnerWorkspaceHost active presentation="column" />
  </TooltipProvider></EditorCommandRegistryProvider>);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(composer, { target: { value: 'Remove this' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  await waitFor(() => expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: 'Remove this' })));
  expect(effects.open.size).toBe(0);

  decline();

  expect(effects.express.size).toBe(0);
  expect(effects.capture).not.toHaveBeenCalled();
  expect(effects.propose).not.toHaveBeenCalled();
  expect(effects.experiment).not.toHaveBeenCalled();
  expect(effects.imageEdit).not.toHaveBeenCalled();
  expect(resolveActiveAskArea(useEditorStore.getState().document).featheredMask).toBe(brushedMask);

  if (engine === 'none') {
    expect(document.querySelector('[data-ask-reply]')?.textContent)
      .toBe(`${ASK_COPY.markedAreaRemovalDeclined} ${ASK_COPY.areaRetouchTools(true)}`);
    expect(screen.queryByRole('region', { name: CARD.region })).toBeNull();
    expect(effects.discover).not.toHaveBeenCalled();
    expect(effects.open.size).toBe(0);
    return;
  }

  const review = await screen.findByRole('region', { name: CARD.region });
  const send = within(review).getByRole<HTMLButtonElement>('button', { name: CARD.sendWithPhoto });
  await waitFor(() => expect(send.disabled).toBe(false));
  expect(effects.open.size).toBe(1);
  expect(effects.capture).not.toHaveBeenCalled();
  expect(effects.propose).not.toHaveBeenCalled();
  expect(effects.experiment).not.toHaveBeenCalled();
  expect(effects.imageEdit).not.toHaveBeenCalled();
  expect(within(review).getByText(CARD.areaMarked(1))).toBeTruthy();

  fireEvent.click(send);
  await waitFor(() => expect(effects.capture).toHaveBeenCalledOnce());
  // A stroke beside "remove this" points at the object: the engine gets the whole photo, not the stroke as its edit area.
  expect(effects.capture.mock.calls[0]?.[1]).toMatchObject({ selection: 'ignore', areaEdit: false, areaMask: null });
  expect(resolveActiveAskArea(useEditorStore.getState().document).featheredMask).toBe(brushedMask);
});

it.each(['same', 'changed'] as const)('hands a decline that settled before the engine was offered to review once (%s mask)', async mask => {
  const { dispatch, decline } = decliningSession();
  const photo = createBlankDocument(20, 10, 'Mailbox');
  const area = { documentId: photo.id, revision: photo.revision, width: photo.width, height: photo.height };
  const brushedMask = new Float32Array(photo.width * photo.height).fill(0.8, 40, 60);
  useEditorStore.setState({ document: photo });
  setAskMarkedArea(area, brushedMask);

  render(<EditorCommandRegistryProvider><TooltipProvider>
    <RegisteredRetouchTools />
    <CreativePartnerWorkspaceHost active presentation="column" />
  </TooltipProvider></EditorCommandRegistryProvider>);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(composer, { target: { value: 'Remove this' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  await waitFor(() => expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: 'Remove this' })));

  decline();
  expect(effects.open.size).toBe(0);
  expect(screen.queryByRole('region', { name: CARD.region })).toBeNull();

  // A different mark replaces the request's own: the old decline must not hand the new mark to the engine.
  if (mask === 'changed') act(() => setAskMarkedArea(area, new Float32Array(photo.width * photo.height).fill(0.8, 100, 120)));
  act(() => generalImageSessionSetup.offer('a'.repeat(64)));

  if (mask === 'changed') {
    decline();
    expect(effects.open.size).toBe(0);
    expect(screen.queryByRole('region', { name: CARD.region })).toBeNull();
    return;
  }
  await screen.findByRole('region', { name: CARD.region });
  expect(effects.open.size).toBe(1);
  decline();
  expect(effects.open.size).toBe(1);
  expect(effects.capture).not.toHaveBeenCalled();
  expect(effects.propose).not.toHaveBeenCalled();
});
