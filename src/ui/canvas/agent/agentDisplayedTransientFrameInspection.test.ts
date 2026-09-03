import { describe, expect, it, vi } from 'vitest';

import {
  AGENT_IMAGE_INSPECTION_V1,
  type AgentImageInspectionPixels,
  type AgentImageInspectionV1,
} from '@/lib/automation/agent/agentImageInspection';

import {
  displayedTransientFrameIsLiveV1,
  inspectDisplayedTransientFrameV1,
  type DisplayedTransientFrameInspectionPortsV1,
  type DisplayedTransientFrameInspectionRequestV1,
  type DisplayedTransientFrameV1,
} from './agentDisplayedTransientFrameInspection';

/**
 * Two visibly different frames. `committed` stands for the store's 100%
 * document and `displayed` for the rail's 170% speculative frame; every
 * assertion below is about which one a result describes.
 */
const COMMITTED_PIXELS: AgentImageInspectionPixels = Object.freeze({
  width: 2,
  height: 1,
  data: new Uint8Array([100, 100, 100, 255, 100, 100, 100, 255]),
});
const DISPLAYED_PIXELS: AgentImageInspectionPixels = Object.freeze({
  width: 2,
  height: 1,
  data: new Uint8Array([170, 170, 170, 255, 170, 170, 170, 255]),
});

function frame(overrides: Partial<DisplayedTransientFrameV1> = {}): DisplayedTransientFrameV1 {
  return Object.freeze({
    lease: Object.freeze({}),
    ownerToken: 'canvas-reply:run-1:action-1:doc-1:7',
    leaseToken: 'lease-1',
    frameSequence: 3,
    documentId: 'doc-1',
    sourceRevision: 7,
    transientRenderRevision: -12,
    ...overrides,
  });
}

const REQUEST: DisplayedTransientFrameInspectionRequestV1 = Object.freeze({
  scope: 'document',
  metrics: Object.freeze(['channel-means'] as const),
});

function inspectionOf(pixels: AgentImageInspectionPixels): AgentImageInspectionV1 {
  return Object.freeze({
    version: AGENT_IMAGE_INSPECTION_V1,
    scope: 'document' as const,
    sampleCount: pixels.width * pixels.height,
    metrics: Object.freeze({ meanBp: pixels.data[0]! * 39 }),
    digest: 'x'.repeat(64),
  });
}

/**
 * The honest evaluator: it reports metrics of whatever `readPixels` hands it.
 * A test that wants to prove "the result describes the DISPLAYED frame" needs
 * exactly this — an evaluator that would happily report committed pixels if the
 * capture port ever supplied them.
 */
const evaluator = vi.fn(
  async (_request: unknown, capture: { isCurrent: () => boolean; readPixels: () => AgentImageInspectionPixels }) => {
    if (!capture.isCurrent()) return null;
    return inspectionOf(capture.readPixels());
  },
);

function ports(
  overrides: Partial<DisplayedTransientFrameInspectionPortsV1> = {},
): DisplayedTransientFrameInspectionPortsV1 {
  return {
    liveFrame: () => null,
    loadEvaluator: async () => evaluator,
    captureOnFrame: async () => DISPLAYED_PIXELS,
    ...overrides,
  };
}

describe('displayedTransientFrameIsLiveV1', () => {
  it('accepts the same presentation and an exactly matching copy', () => {
    const live = frame();
    expect(displayedTransientFrameIsLiveV1(live, live)).toBe(true);
    expect(displayedTransientFrameIsLiveV1({ ...live }, live)).toBe(true);
  });

  it('refuses an ABA presentation carrying the same tokens under a new lease', () => {
    const live = frame();
    const aba = frame({ lease: Object.freeze({}) });
    expect(displayedTransientFrameIsLiveV1(aba, live)).toBe(false);
  });

  it('refuses a newer sequence, a different document, or a moved revision', () => {
    const live = frame();
    expect(displayedTransientFrameIsLiveV1({ ...live, frameSequence: 4 }, live)).toBe(false);
    expect(displayedTransientFrameIsLiveV1({ ...live, documentId: 'doc-2' }, live)).toBe(false);
    expect(displayedTransientFrameIsLiveV1({ ...live, sourceRevision: 8 }, live)).toBe(false);
    expect(displayedTransientFrameIsLiveV1({ ...live, transientRenderRevision: -13 }, live)).toBe(false);
    expect(displayedTransientFrameIsLiveV1(null, live)).toBe(false);
    expect(displayedTransientFrameIsLiveV1(live, null)).toBe(false);
  });
});

describe('inspectDisplayedTransientFrameV1', () => {
  it('reports the displayed frame, not the committed document', async () => {
    const live = frame();
    const captureOnFrame = vi.fn(async () => DISPLAYED_PIXELS);
    const result = await inspectDisplayedTransientFrameV1(
      live,
      REQUEST,
      ports({ liveFrame: () => live, captureOnFrame }),
    );
    expect(captureOnFrame).toHaveBeenCalledTimes(1);
    expect(captureOnFrame).toHaveBeenCalledWith(live);
    // 170, not 100: the metric is a function of the captured sample only.
    expect(result?.metrics).toEqual(inspectionOf(DISPLAYED_PIXELS).metrics);
    expect(result?.metrics).not.toEqual(inspectionOf(COMMITTED_PIXELS).metrics);
  });

  it('loads the evaluator before it queues the repaint', async () => {
    const order: string[] = [];
    const live = frame();
    await inspectDisplayedTransientFrameV1(
      live,
      REQUEST,
      ports({
        liveFrame: () => live,
        loadEvaluator: async () => {
          order.push('load');
          return evaluator;
        },
        captureOnFrame: async () => {
          order.push('capture');
          return DISPLAYED_PIXELS;
        },
      }),
    );
    expect(order).toEqual(['load', 'capture']);
  });

  it('returns null and captures nothing when the slot was replaced before the request', async () => {
    // The canvas is back on the committed document. A fallback here would
    // return committed-100% metrics under a label that says "the displayed
    // 170% frame" — the exact lie this module exists to make impossible.
    const captureOnFrame = vi.fn(async () => COMMITTED_PIXELS);
    const result = await inspectDisplayedTransientFrameV1(
      frame(),
      REQUEST,
      ports({ liveFrame: () => frame({ lease: Object.freeze({}) }), captureOnFrame }),
    );
    expect(result).toBeNull();
    expect(result?.metrics).not.toEqual(inspectionOf(COMMITTED_PIXELS).metrics);
    expect(captureOnFrame).not.toHaveBeenCalled();
  });

  it('returns null when the frame is replaced while the evaluator module loads', async () => {
    const live = frame();
    let current: DisplayedTransientFrameV1 | null = live;
    const captureOnFrame = vi.fn(async () => DISPLAYED_PIXELS);
    const result = await inspectDisplayedTransientFrameV1(live, REQUEST, ports({
      liveFrame: () => current,
      loadEvaluator: async () => {
        current = null;
        return evaluator;
      },
      captureOnFrame,
    }));
    expect(result).toBeNull();
    expect(captureOnFrame).not.toHaveBeenCalled();
  });

  it('returns null when the frame is replaced between the capture and the result', async () => {
    const live = frame();
    let current: DisplayedTransientFrameV1 | null = live;
    const result = await inspectDisplayedTransientFrameV1(live, REQUEST, ports({
      liveFrame: () => current,
      captureOnFrame: async () => {
        current = frame({ frameSequence: 4 });
        return DISPLAYED_PIXELS;
      },
    }));
    expect(result).toBeNull();
  });

  it('returns null when the one-shot repaint misses its tick', async () => {
    const live = frame();
    const result = await inspectDisplayedTransientFrameV1(
      live,
      REQUEST,
      ports({ liveFrame: () => live, captureOnFrame: async () => null }),
    );
    expect(result).toBeNull();
  });

  it('returns null when the bounded inspection module is unavailable', async () => {
    const live = frame();
    const result = await inspectDisplayedTransientFrameV1(
      live,
      REQUEST,
      ports({ liveFrame: () => live, loadEvaluator: async () => null }),
    );
    expect(result).toBeNull();
  });

  it('refuses the active-layer and selection scopes, which are not the displayed composite', async () => {
    const live = frame();
    const captureOnFrame = vi.fn(async () => DISPLAYED_PIXELS);
    for (const scope of ['active-layer', 'selection'] as const) {
      const result = await inspectDisplayedTransientFrameV1(
        live,
        { scope, metrics: ['channel-means'] } as unknown as DisplayedTransientFrameInspectionRequestV1,
        ports({ liveFrame: () => live, captureOnFrame }),
      );
      expect(result).toBeNull();
    }
    expect(captureOnFrame).not.toHaveBeenCalled();
  });

  it('refuses a rect scope with no rect, and an empty metric list', async () => {
    const live = frame();
    expect(
      await inspectDisplayedTransientFrameV1(
        live,
        { scope: 'rect', metrics: ['channel-means'] },
        ports({ liveFrame: () => live }),
      ),
    ).toBeNull();
    expect(
      await inspectDisplayedTransientFrameV1(
        live,
        { scope: 'document', metrics: [] },
        ports({ liveFrame: () => live }),
      ),
    ).toBeNull();
  });

  it('accepts a rect scope and forwards the exact rect', async () => {
    const live = frame();
    const seen: unknown[] = [];
    const result = await inspectDisplayedTransientFrameV1(
      live,
      { scope: 'rect', metrics: ['channel-means'], rect: { x: 1, y: 2, width: 3, height: 4 } },
      ports({
        liveFrame: () => live,
        loadEvaluator: async () => async (request, capture) => {
          seen.push(request);
          return capture.isCurrent() ? inspectionOf(capture.readPixels()) : null;
        },
      }),
    );
    expect(seen).toEqual([
      { scope: 'rect', metrics: ['channel-means'], rect: { x: 1, y: 2, width: 3, height: 4 } },
    ]);
    expect(result).not.toBeNull();
  });

  it('refuses a malformed frame token outright', async () => {
    const captureOnFrame = vi.fn(async () => DISPLAYED_PIXELS);
    const live = frame();
    for (const bad of [
      null,
      {},
      { ...live, lease: 'not-an-object' },
      { ...live, leaseToken: '' },
      { ...live, frameSequence: 1.5 },
      { ...live, sourceRevision: Number.NaN },
    ]) {
      expect(
        await inspectDisplayedTransientFrameV1(
          bad as unknown as DisplayedTransientFrameV1,
          REQUEST,
          ports({ liveFrame: () => live, captureOnFrame }),
        ),
      ).toBeNull();
    }
    expect(captureOnFrame).not.toHaveBeenCalled();
  });

  it('surfaces no result when a port throws', async () => {
    const live = frame();
    expect(
      await inspectDisplayedTransientFrameV1(live, REQUEST, ports({
        liveFrame: () => live,
        captureOnFrame: async () => { throw new Error('context lost'); },
      })),
    ).toBeNull();
    expect(
      await inspectDisplayedTransientFrameV1(live, REQUEST, ports({
        liveFrame: () => live,
        loadEvaluator: async () => { throw new Error('module unavailable'); },
      })),
    ).toBeNull();
  });
});
