// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreativeAssignmentClientV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { getPlatformHost, installPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { MAC_APP_URL } from '@/lib/shell/macAppLink';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { ASK_WEB_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/AskWebRefusal';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1, CreativePartnerProtectionControlsV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';
import '@/test/askLateModules';

vi.mock('@/ui/primitives/startHeldAfterStop', async original => ({
  ...await original<object>(),
  useHeldAfterSwap: () => false,
}));
vi.mock('./afterNextPaint', () => ({
  afterNextPaint: (run: () => void) => {
    run();
    return () => undefined;
  },
}));
const actions = vi.hoisted(() => ({
  createCreativePartnerSession: vi.fn(),
  openFilePicker: vi.fn(),
  sampleMergedPixels: vi.fn(),
  generalImage: { capture: vi.fn(async () => null) },
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => actions }));

const originalHost = getPlatformHost();

beforeAll(() => preloadAskOpenSurfaces());

function setBrowserNavigator(platform: string, userAgent: string, maxTouchPoints = 0) {
  Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: userAgent });
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: maxTouchPoints });
  Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: undefined });
}

function protectionFixture(): CreativePartnerProtectionControlsV1 {
  const view = { held: null, pending: null, canProtect: false, canUpdate: false, unavailable: 'no-area' as const, failure: null, working: false };
  return {
    getView: () => view,
    subscribe: () => () => undefined,
    protect: vi.fn(async () => false),
    proposeUpdate: vi.fn(async () => false),
    acceptUpdate: vi.fn(async () => false),
    cancelUpdate: vi.fn(),
    release: vi.fn(() => false),
  };
}

async function mountHostWithSession() {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const admitSource = vi.fn<CreativePartnerCanvasSessionV1['admitSource']>(async () => ({ code: 'admitted' }));
  const client: CreativeAssignmentClientV1 = {
    getReviewedRegions: () => null,
    getView: () => checked,
    subscribe: () => () => undefined,
    dispatch,
  };
  const providerView = { route: 'local' as const, provider: 'openai' as const, model: 'test', available: false, status: 'idle' as const, failure: null, review: null };
  const contextRecoveryView = Object.freeze({ retirement: null, busy: false, failure: null, notice: null });
  const session: CreativePartnerCanvasSessionV1 = {
    getTasteReview: () => null,
    reviewedAreas: { getSnapshot: () => null, isCurrent: () => false, inspect: () => ({ code: 'unavailable' }), releasePreview: vi.fn() },
    context: {
      admission: { begin: () => null },
      recovery: { getView: () => contextRecoveryView, subscribe: () => () => undefined, startFresh: async () => false },
      getConsumed: () => null,
      install: vi.fn(() => false),
      invalidate: vi.fn(),
      canCaptureDirection: () => false,
      captureDirection: async () => null,
    },
    demonstration: createCreativePartnerDemonstrationAdapterV1({
      native: () => null,
      readEnvironment: () => null,
      subscribeInvalidation: () => () => undefined,
      reconciled: () => false,
      assignment: { client, host: { notify: vi.fn(), dispose: vi.fn() } },
    }),
    provider: { getView: () => providerView, subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: vi.fn(() => false), cancel: vi.fn() },
    protection: protectionFixture(),
    client,
    admitSource,
    keep: vi.fn(async review => ({ code: 'refused' as const, reviewId: review.reviewId, reason: 'publication-refused' as const })),
    audition: vi.fn(async () => ({ code: 'auditioning' as const, isShowing: () => true, clear: vi.fn(async () => 'cleared' as const) })),
    captureBeforeImage: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    createRegionReview: vi.fn(() => null),
    markRegion: vi.fn(async () => false),
    cancelRegionReview: vi.fn(),
    cancelRegionMark: vi.fn(() => false),
    dispose: vi.fn(),
  };

  actions.createCreativePartnerSession.mockResolvedValue(session);
  useEditorStore.setState({ document: createBlankDocument(1200, 900, 'photo.jpg'), hubOpen: false });
  render(
    <EditorCommandRegistryProvider>
      <CreativePartnerWorkspaceHost active presentation="column" />
    </EditorCommandRegistryProvider>,
  );
  const composer = await screen.findByRole('textbox') as HTMLTextAreaElement;
  return { composer, dispatch, admitSource };
}

beforeEach(() => {
  useEditorStore.setState({ experienceMode: 'essentials' });
});

afterEach(() => {
  cleanup();
  installPlatformHost(originalHost);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetAskAreaState();
  actions.createCreativePartnerSession.mockReset();
  useEditorStore.setState({ document: null, hubOpen: false, experienceMode: 'essentials' });
  useEditorStore.getState().clearHistory();
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, hubAskTransientLeaseCount: 0, automatic: false, surface: 'legacy', editorPanelsVisible: false, open: false });
  useLibraryStore.setState({ projects: [] });
});

describe('CreativePartnerWorkspaceHost browser refusal', () => {
  it('refuses model-needing wishes in a Mac browser before sending, keeps the wish, and runs only the no-model part on click', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', false);
    setBrowserNavigator('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15');

    const { composer, dispatch } = await mountHostWithSession();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const wish = 'take the person at the back away';
    fireEvent.change(composer, { target: { value: wish } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));

    await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="remove-and-fill"]')).toBeTruthy());
    const card = document.querySelector('[data-ask-web-refusal="remove-and-fill"]') as HTMLElement;
    expect(within(card).getByText(/Taking something away and filling it cleanly needs the Mac app/u)).toBeTruthy();
    expect(screen.getAllByRole('status').some(node => /Taking something away and filling it cleanly needs the Mac app/u.test(node.textContent ?? ''))).toBe(true);
    const link = within(card).getByRole('link', { name: ASK_WEB_REFUSAL_COPY.getMacApp });
    expect(link.getAttribute('href')).toBe(MAC_APP_URL);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(within(card).getByRole('button', { name: ASK_WEB_REFUSAL_COPY.copyWish })).toBeTruthy();
    expect(within(card).getByRole('button', { name: ASK_WEB_REFUSAL_COPY.editByHand })).toBeTruthy();
    expect(composer.value).toBe(wish);
    expect(dispatch).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Compound wish offers only the no-model part and runs only it when clicked.
    fireEvent.change(composer, { target: { value: 'crop it square and take the person at the back away' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    const partBtn = await screen.findByRole('button', { name: 'Crop it square' });
    expect(dispatch).not.toHaveBeenCalled();

    fireEvent.click(partBtn);
    await waitFor(() => expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ text: 'crop it square' })));
    expect(screen.queryByRole('link', { name: ASK_WEB_REFUSAL_COPY.getMacApp })).toBeNull();
  });

  it('allows no-model wishes in the browser without refusal', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', false);
    setBrowserNavigator('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15');

    const { composer, dispatch } = await mountHostWithSession();
    fireEvent.change(composer, { target: { value: 'make it blue' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));

    await waitFor(() => expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ text: 'make it blue' })));
    expect(document.querySelector('[data-ask-web-refusal]')).toBeNull();
  });

  it('omits Get the Mac App and names Apple chip + macOS 15 on Windows browsers', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', false);
    setBrowserNavigator('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/136.0.0.0');

    const { composer, dispatch } = await mountHostWithSession();
    fireEvent.change(composer, { target: { value: 'make the background white' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));

    await waitFor(() => expect(document.querySelector('[data-ask-web-refusal="cutout"]')).toBeTruthy());
    const card = document.querySelector('[data-ask-web-refusal="cutout"]') as HTMLElement;
    expect(within(card).getByText(/Cutting this out cleanly needs the Mac app/u)).toBeTruthy();
    expect(within(card).getByText(/Apple chip and macOS 15 or later/u)).toBeTruthy();
    expect(within(card).queryByRole('link', { name: ASK_WEB_REFUSAL_COPY.getMacApp })).toBeNull();
    expect(composer.value).toBe('make the background white');
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('never shows browser refusal in the Mac app itself', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', false);
    setBrowserNavigator('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15');
    const macAppHost: PlatformHost = {
      ...originalHost,
      programBox: {
        status: vi.fn(async () => ({ ok: true as const, value: { on: false, isForced: false, isKnown: false } })),
        choose: vi.fn(async () => ({ ok: true as const, value: { on: false, isForced: false, isKnown: false } })),
        known: vi.fn(async () => ({ ok: true as const, value: { on: false, isForced: false, isKnown: false } })),
        start: vi.fn(async () => ({ ok: false as const, code: 'unavailable' as const })),
        step: vi.fn(async () => ({ ok: false as const, code: 'unavailable' as const })),
        end: vi.fn(async () => ({ ok: true as const, value: null })),
      },
    };
    installPlatformHost(macAppHost);

    const { composer, dispatch } = await mountHostWithSession();
    fireEvent.change(composer, { target: { value: 'take the person at the back away' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));

    await waitFor(() => expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ text: 'take the person at the back away' })));
    expect(document.querySelector('[data-ask-web-refusal]')).toBeNull();
  });
});
