// @vitest-environment jsdom
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { readBackgroundFrameCompoundV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { renderStrict } from '@/ui/automation/agentRun/creative/partner/testing/renderStrict';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ASK_CUTOUT_ROUGH_RIM_NOTE, askCutoutServedOnDevice, askFrameGoesToLocalEngine, withAskRoughRimNote } from './askCutoutRoute';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';
import '@/test/askLateModules';

const hoisted = vi.hoisted(() => ({
  createSession: vi.fn(),
  generalImageCapture: vi.fn(),
}));

vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...actual.generalImageConnection, discover: async () => {} } };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = {
    createCreativePartnerSession: hoisted.createSession,
    sampleMergedPixels: () => null,
    generalImage: {
      capture: hoisted.generalImageCapture,
    },
  };
  return { useCanvasActions: () => actions };
});
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));

function mockSession() {
  const base = creativeAssignmentViewFixtureV1({ brief: null });
  const view = {
    ...base,
    actions: {
      ...base.actions,
      steer: { enabled: false as const, reason: 'unsupported' as const },
    },
  };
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
    createRegionReview: () => null, markRegion: async () => false, cancelRegionReview: vi.fn(), cancelRegionMark: vi.fn(() => false),
    dispose: vi.fn(),
  };
  return { session, dispatch };
}

describe('askCutoutRoute', () => {
  it('routes every background and framed-background wish through Ask on-device, never the engine card', () => {
    const wishes = [
      'remove the background',
      'make the background transparent',
      'cut out the product',
      'white background',
      'put it on light gray',
      'white background, square',
      'white background, square, 10 % margin',
      'Make it 1000 × 1000 on white with 10% margins',
    ];
    for (const wish of wishes) {
      expect(askCutoutServedOnDevice(wish), wish).toBe(true);
      expect(askFrameGoesToLocalEngine(wish), wish).toBe(false);
    }
    // Non-background ratio/rectangular framing remains supported on its local frame path.
    expect(askFrameGoesToLocalEngine('fit in a 4:5 frame')).toBe(true);
  });

  it('parses combined background + frame requests without matching bare square', () => {
    expect(readBackgroundFrameCompoundV1('white background, square')).toEqual({
      backgroundWording: 'white background',
      frameWording: 'extend to a square',
    });
    expect(readBackgroundFrameCompoundV1('white background, square, 10 % margin')).toEqual({
      backgroundWording: 'white background',
      frameWording: 'extend to a square with 10% margin',
    });
    expect(readBackgroundFrameCompoundV1('Make it 1000 × 1000 on white with 10% margins')).toEqual({
      backgroundWording: 'white background',
      frameWording: 'center the product on pure white at 1000 x 1000 with 10% margin',
    });
    expect(readBackgroundFrameCompoundV1('square')).toBeNull();
  });

  it('appends the rough-rim note once when the fallback without the subject finder answered', () => {
    const noted = withAskRoughRimNote('Made the background transparent.', true);
    expect(noted).toContain(ASK_CUTOUT_ROUGH_RIM_NOTE);
    expect(withAskRoughRimNote(noted, true)).toBe(noted);
    expect(withAskRoughRimNote('Made the background transparent.', false)).toBe('Made the background transparent.');
  });
});

describe('CreativePartnerWorkspaceHost cutout routing', () => {
  let dispatch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    hoisted.generalImageCapture.mockReset();
    hoisted.generalImageCapture.mockResolvedValue({
      binding: { documentId: 'doc', revision: 1, generation: 1 },
      sourceKey: null,
      asset: { id: 'source', name: 'Photo', role: 'source', width: 64, height: 64, rgbaBase64: '' },
    });
    const created = mockSession();
    dispatch = created.dispatch;
    hoisted.createSession.mockResolvedValue(created.session);
  });

  afterEach(() => {
    cleanup();
    resetAskAreaState();
    useEditorStore.setState({ document: null });
    vi.restoreAllMocks();
  });

  it.each([
    'remove the background',
    'white background',
    'white background, square, 10 % margin',
  ])('keeps "%s" in Ask with zero engine hand-off or engine words in the thread', async (wish) => {
    const doc = createBlankDocument(64, 64, 'Mug');
    useEditorStore.setState({ document: doc });
    renderStrict(
      <EditorCommandRegistryProvider>
        <TooltipProvider>
          <CreativePartnerWorkspaceHost active presentation="column" />
        </TooltipProvider>
      </EditorCommandRegistryProvider>,
    );
    const box = await waitFor(() => {
      const el = document.querySelector<HTMLTextAreaElement>('[data-ask-composer]');
      expect(el).not.toBeNull();
      return el!;
    });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
    fireEvent.change(box, { target: { value: wish } });
    fireEvent.keyDown(box, { key: 'Enter', code: 'Enter' });
    await waitFor(() => {
      expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: wish }));
    });
    expect(hoisted.generalImageCapture).not.toHaveBeenCalled();
    expect(document.querySelector('[data-general-image-task]')).toBeNull();
    const visible = document.body.cloneNode(true) as HTMLElement;
    visible.querySelectorAll('details, .hidden, [hidden]').forEach(node => node.remove());
    const threadText = visible.textContent ?? '';
    expect(threadText).toContain(wish);
    expect(threadText).not.toMatch(/image engine|could not connect|Start this request in the card above|Partial result|This draft was not checked/iu);
  });
});
