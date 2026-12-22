// @vitest-environment jsdom
// The set review's Review and Send… opens the engine's send card in the real host: real set, real review, real engine
// entry, host and panel. Only photo reads and the engine's network client are stand-ins.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { LibraryProject } from '@/lib/library/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { getAskAreaRawState, resetAskAreaState, setAskAreaToolMode } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
import { askApp, askSetReview, expectSetReviewStays, renderAskHost, resetAskApp } from '@/ui/automation/agentRun/creative/partner/testing/renderAskHost';
import { GENERAL_IMAGE_COPY } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { GENERAL_IMAGE_SEND_CARD_COPY as CARD } from '@/ui/automation/agentRun/generalImage/generalImageSendCardCopy';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';

const effects = vi.hoisted(() => ({ createSession: vi.fn(), capture: vi.fn(async () => null), propose: vi.fn(), imageEdit: vi.fn() }));
const status: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'send-card-escape', runtime: 'ready',
  provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null,
};
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...actual.generalImageConnection, discover: async () => {} } };
});
vi.mock('@/lib/automation/generalImage/client', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/generalImage/client')>(),
  createGeneralImageWorkerClient: (): GeneralImageWorkerPort => ({
    status: async () => status,
    deliveryGateStatus: async () => ({ version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, ready: false, segmentation: null, gateVersion: 1 }),
    propose: effects.propose, experiment: vi.fn(), imageEdit: effects.imageEdit, cancel: vi.fn(async () => {}),
  }),
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null,
    generalImage: { capture: effects.capture }, applyAskSetFullSize: vi.fn(),
    sampleAskSetDocument: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }) };
  return { useCanvasActions: () => actions, useOptionalCanvasActions: () => actions };
});
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({ warmSubjectCutoutRuntime: async () => undefined, computeSubjectCutout: async () => null }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
    projectSnapshotStorageHeadroom: async () => Infinity, projectDocumentToFile: vi.fn(),
  }),
}));

const PROJECT: LibraryProject = {
  id: 'project-p', name: 'Jars', createdAt: 1, updatedAt: 1,
  documents: ['photo-1', 'photo-2', 'photo-3'].map(id => ({
    id, title: `Jar ${id.slice(-1)}`, width: 360, height: 360, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
  })),
};

function quietSession(): CreativePartnerCanvasSessionV1 {
  const view = creativeAssignmentViewFixtureV1({ brief: null });
  const client = { getView: () => view, subscribe: () => () => undefined, getReviewedRegions: () => null, dispatch: vi.fn(() => ({ code: 'accepted' as const })) };
  const recovery = { retirement: null, busy: false, failure: null, notice: null };
  const provider = { route: 'local', provider: 'openai', model: 'test', available: false, status: 'idle', failure: null, review: null } as const;
  const protection = { held: null, pending: null, canProtect: false, canUpdate: false, unavailable: 'no-area', failure: null, working: false } as const;
  return {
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
    provider: { getView: () => provider, subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: () => false, cancel: vi.fn() },
    protection: {
      getView: () => protection, subscribe: () => () => undefined, protect: async () => false, proposeUpdate: async () => false,
      acceptUpdate: async () => false, cancelUpdate: vi.fn(), release: () => false,
    },
    admitSource: async () => ({ code: 'admitted' }),
    keep: async review => ({ code: 'refused', reviewId: review.reviewId, reason: 'publication-refused' }),
    createRegionReview: () => null, markRegion: async () => false, cancelRegionReview: vi.fn(), cancelRegionMark: () => false,
    dispose: vi.fn(),
  };
}

const sendCard = () => screen.queryByRole('region', { name: CARD.region });
const opener = () => within(askSetReview() as HTMLElement).getByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton });
const box = () => document.querySelector<HTMLTextAreaElement>('[data-ask-composer]')!;
const windowEscape = vi.fn();
const onWindowKey = (event: KeyboardEvent) => { if (event.key === 'Escape') windowEscape(); };

async function openCard(options?: Parameters<typeof renderAskHost>[0]) {
  askApp.openAsk();
  renderAskHost(options);
  askApp.openPhoto('Jar 1', { projectId: PROJECT.id, refId: 'photo-1' });
  await askApp.send('replace the background with a beach on all of these');
  await expectSetReviewStays();
  const button = await waitFor(opener, { timeout: 10_000 });
  await waitFor(() => expect((opener() as HTMLButtonElement).disabled).toBe(false), { timeout: 10_000 });
  await userEvent.click(button);
  await waitFor(() => expect(sendCard()).not.toBeNull(), { timeout: 10_000 });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  return sendCard()!;
}

function expectClosedUnsent() {
  expect(sendCard()).toBeNull();
  expect(askSetReview()).not.toBeNull();
  expect(document.activeElement).toBe(opener());
  expect(effects.capture).not.toHaveBeenCalled();
  expect(effects.propose).not.toHaveBeenCalled();
  expect(effects.imageEdit).not.toHaveBeenCalled();
}

beforeAll(() => preloadAskOpenSurfaces());
beforeEach(() => {
  resetAskApp();
  localStorage.clear();
  windowEscape.mockClear();
  window.addEventListener('keydown', onWindowKey);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  // A browser refuses focus inside anything not displayed; jsdom grants it, which hid that the card never got focus.
  const focus = HTMLElement.prototype.focus;
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
    if (!this.closest('[hidden], .hidden')) focus.call(this, options);
  });
  effects.createSession.mockResolvedValue(quietSession());
  generalImageSessionSetup.offer('a'.repeat(64));
  generalImageConnection.paired(status);
  askApp.loadProjects([PROJECT]);
});
afterEach(() => {
  cleanup();
  window.removeEventListener('keydown', onWindowKey);
  generalImageSessionSetup.clear();
  generalImageConnection.disconnect();
  resetAskAreaState();
  resetAskApp();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('Esc on the send card opened from the set review', { timeout: 30_000 }, () => {
  it('gives the card focus, and Esc closes it back to Review and Send… without sending', async () => {
    const card = await openCard();
    expect(document.activeElement).toBe(card);
    await userEvent.keyboard('{Escape}');
    expectClosedUnsent();
    // The key stops at the card: no editor shortcut sees it, so nothing else is cancelled or deselected.
    expect(windowEscape).not.toHaveBeenCalled();
  });

  it('Back to Ask lands in the same place', async () => {
    await openCard();
    await userEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_COPY.backToAsk }));
    expectClosedUnsent();
  });

  it('closes from a button on the card, and after a click on plain text dropped focus', async () => {
    const card = await openCard();
    within(card).getAllByRole('button').find(button => !(button as HTMLButtonElement).disabled)!.focus();
    await userEvent.keyboard('{Escape}');
    expectClosedUnsent();

    await userEvent.click(opener());
    await waitFor(() => expect(sendCard()).not.toBeNull(), { timeout: 10_000 });
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    await userEvent.keyboard('{Escape}');
    expectClosedUnsent();
    expect(windowEscape).not.toHaveBeenCalled();
  });

  it('keeps the words typed in the box', async () => {
    const card = await openCard();
    fireEvent.change(box(), { target: { value: 'and warmer light' } });
    card.focus();
    await userEvent.keyboard('{Escape}');
    expectClosedUnsent();
    expect(box().value).toBe('and warmer light');
  });

  it('a held Esc or Enter does nothing more once the card is closed', async () => {
    const card = await openCard();
    fireEvent.change(box(), { target: { value: 'and warmer light' } });
    card.focus();
    fireEvent.keyDown(card, { key: 'Escape' });
    expectClosedUnsent();
    fireEvent.keyDown(opener(), { key: 'Escape', repeat: true });
    expectClosedUnsent();
    fireEvent.keyDown(box(), { key: 'Escape', repeat: true });
    expect(box().value).toBe('and warmer light');
    fireEvent.keyUp(opener(), { key: 'Escape' });

    // Enter on Back to Ask presses it on keydown, so the same press can still be repeating in the box.
    await userEvent.click(opener());
    await waitFor(() => expect(sendCard()).not.toBeNull(), { timeout: 10_000 });
    fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_COPY.backToAsk }));
    expect(fireEvent.keyDown(opener(), { key: 'Enter', repeat: true })).toBe(false);
    fireEvent.keyDown(box(), { key: 'Enter', repeat: true });
    expect(box().value).toBe('and warmer light');
    expectClosedUnsent();
    // The next press is the person's own again.
    fireEvent.keyUp(opener(), { key: 'Enter' });
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(box().value).toBe('');
  });

  it('leaves the page\'s Esc alone while the card is not on screen or a menu is open', async () => {
    const card = await openCard();
    const seat = card.closest<HTMLElement>('[data-creative-partner-host]')!.parentElement!;
    (document.activeElement as HTMLElement).blur();
    const wasClass = seat.className;
    seat.className = 'hidden';
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(windowEscape).toHaveBeenCalledTimes(1);
    expect(card.isConnected).toBe(true);
    seat.className = wasClass;
    const menu = document.body.appendChild(document.createElement('div'));
    menu.setAttribute('role', 'menu');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    menu.remove();
    expect(windowEscape).toHaveBeenCalledTimes(2);
    expect(card.isConnected).toBe(true);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expectClosedUnsent();
  });

  it('in Ask\'s sheet, where the review leaves while the card is open, lands on its button again', async () => {
    await openCard({ presentation: 'sheet-review' });
    expect(askSetReview()).toBeNull();
    await userEvent.keyboard('{Escape}');
    expectClosedUnsent();
  });
});

describe('Esc on the send card opened from the box', { timeout: 30_000 }, () => {
  it('leaves Esc to text composition and to an active Brush first, then returns to the box, never to Send', async () => {
    askApp.openAsk();
    renderAskHost();
    askApp.openPhoto('Loose photo');
    await screen.findByRole('textbox');
    fireEvent.change(box(), { target: { value: 'Use the image engine to make the photo a little warmer.' } });
    await userEvent.click(screen.getByTestId('drive-ask-send'));
    await waitFor(() => expect(sendCard()).not.toBeNull(), { timeout: 10_000 });
    const card = sendCard()!;
    expect(document.activeElement).toBe(card);
    // The press that opened the card may still be down: neither Enter nor Space on the card itself sends.
    fireEvent.keyDown(card, { key: 'Enter', repeat: true });
    await userEvent.keyboard('{Enter} ');
    expect(effects.capture).not.toHaveBeenCalled();
    fireEvent.keyDown(card, { key: 'Escape', isComposing: true });
    expect(sendCard()).toBe(card);
    act(() => { setAskAreaToolMode('brush'); });
    expect(getAskAreaRawState().toolMode).toBe('brush');
    fireEvent.keyDown(card, { key: 'Escape' });
    expect(sendCard()).toBe(card);
    act(() => { setAskAreaToolMode('idle'); });
    card.focus();
    await userEvent.keyboard('{Escape}');
    expect(sendCard()).toBeNull();
    expect(document.activeElement).toBe(box());
    expect(effects.capture).not.toHaveBeenCalled();
    expect(effects.propose).not.toHaveBeenCalled();
  });
});
