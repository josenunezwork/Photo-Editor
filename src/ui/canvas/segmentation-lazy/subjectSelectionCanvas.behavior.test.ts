// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { rasterizeRectangle, selectionValueAt } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import {
  createCanvasSubjectSelection,
  type SubjectPartsReview,
} from './subjectSelectionCanvas';

type CutoutOutcome =
  | { alpha: Uint8Array; method: 'portrait' }
  | null;

type CutoutHandler = (
  input: { width: number; height: number },
  signal: AbortSignal,
  options?: { onRefusalReason?: (reason: 'more-than-one-product') => void },
) => Promise<CutoutOutcome>;

let cutoutHandler: CutoutHandler;
let cutoutCalls = 0;

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async (
    input: { width: number; height: number },
    signal: AbortSignal,
    _progress?: unknown,
    options?: { onRefusalReason?: (reason: 'more-than-one-product') => void },
  ) => {
    cutoutCalls += 1;
    return cutoutHandler(input, signal, options);
  },
}));

const W = 40;
const H = 30;

function makeSinglePartAlpha(width: number, height: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = 5; y < 15; y += 1) {
    for (let x = 5; x < 15; x += 1) {
      alpha[y * width + x] = 255;
    }
  }
  return alpha;
}

function makeTwoPartAlpha(width: number, height: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  // Large part: [4..16) x [4..16)
  for (let y = 4; y < 16; y += 1) {
    for (let x = 4; x < 16; x += 1) {
      alpha[y * width + x] = 255;
    }
  }
  // Small detached part: [28..34) x [20..26)
  for (let y = 20; y < 26; y += 1) {
    for (let x = 28; x < 34; x += 1) {
      alpha[y * width + x] = 255;
    }
  }
  return alpha;
}

function makeService(rgba = new Uint8Array(W * H * 4).fill(255)) {
  useEditorStore.getState().newDocument(W, H, 'white');
  useEditorStore.getState().clearHistory();
  const notify = vi.fn<(message: string) => void>();
  const markDirty = vi.fn();
  const renderer = {
    getSourceRevision: () => 1,
    resources: { getTexture: () => true, getMaskGeneration: () => 0 },
    captureCompositeSample: () => ({ width: W, height: H, data: rgba }),
  } as unknown as Compositor;
  const service = createCanvasSubjectSelection(() => renderer, () => false, notify, markDirty);
  return { service, notify, markDirty };
}

beforeEach(() => {
  cutoutCalls = 0;
  cutoutHandler = async ({ width, height }) => ({
    alpha: makeSinglePartAlpha(width, height),
    method: 'portrait',
  });
});

afterEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().clearHistory();
});

describe('Select Subject result handling defects', () => {
  it.fails(
    'Select Subject in subtract mode with no active selection should be a no-op instead of pushing History and installing a bounds-less husk',
    async () => {
      const { service } = makeService();
      expect(useEditorStore.getState().document!.selection).toBeNull();

      await service.select('subject', 'subtract');

      expect(useEditorStore.getState().document!.selection).toBeNull();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      service.dispose();
    },
  );

  it.fails(
    'detached-parts Select Subject intersect with a disjoint existing selection should clear to null on Keep instead of installing a bounds-less husk',
    async () => {
      // Use alpha from the two-part cutout and a disjoint existing selection at [0..2) x [0..2).
      const rgba = new Uint8Array(W * H * 4);
      const alpha = makeTwoPartAlpha(W, H);
      for (let i = 0; i < alpha.length; i += 1) {
        rgba[i * 4] = 255;
        rgba[i * 4 + 3] = alpha[i]!;
      }
      const { service } = makeService(rgba);
      useEditorStore.getState().setSelectionDirect(
        rasterizeRectangle({ x: 0, y: 0, w: 2, h: 2 }, { width: W, height: H, antialias: false }),
        'Marquee select',
      );
      const reviews: SubjectPartsReview[] = [];
      const outcome = await service.select('subject', 'intersect', undefined, (r) => reviews.push(r));
      expect(outcome).toEqual({ status: 'review' });
      reviews[0]!.preview('largest');
      expect(reviews[0]!.keep()).toBe(true);

      expect(useEditorStore.getState().document!.selection).toBeNull();
      service.dispose();
    },
  );
});

describe('Select Subject / Background races, cancel recovery, cache reuse, and refusal handling', () => {
  it('refuses a concurrent second select() as busy without aborting the first, and recovers cleanly after AbortSignal cancel', async () => {
    let resolveFirst: ((v: CutoutOutcome) => void) | null = null;
    cutoutHandler = ({ width, height }, signal) =>
      new Promise<CutoutOutcome>((resolve) => {
        if (signal.aborted) {
          resolve(null);
          return;
        }
        signal.addEventListener('abort', () => resolve(null), { once: true });
        resolveFirst = resolve;
        void width;
        void height;
      });

    const { service, notify } = makeService();
    const first = service.select('subject', 'replace');
    // Second call racing while first is in flight is refused as busy.
    const second = await service.select('subject', 'replace');
    expect(second).toEqual({ status: 'no-op', reason: SUBJECT_SELECTION_COPY.busy });
    expect(notify).toHaveBeenCalledWith(SUBJECT_SELECTION_COPY.busy);

    await vi.waitFor(() => {
      expect(resolveFirst).not.toBeNull();
    });
    resolveFirst!({ alpha: makeSinglePartAlpha(W, H), method: 'portrait' });
    expect(await first).toEqual({ status: 'applied' });
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 8, 8)).toBe(1);
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 0, 0)).toBe(0);

    // Undo restores null cleanly.
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.selection).toBeNull();

    // Now test cancel mid-cutout on a fresh document, followed immediately by a second run that succeeds.
    useEditorStore.getState().newDocument(W, H, 'white');
    useEditorStore.getState().clearHistory();
    const abort = new AbortController();
    const cancelled = service.select('subject', 'replace', abort.signal);
    abort.abort();
    expect(await cancelled).toEqual({ status: 'no-op', reason: SUBJECT_SELECTION_COPY.cancelled });
    expect(useEditorStore.getState().document!.selection).toBeNull();

    cutoutHandler = async ({ width, height }) => ({
      alpha: makeSinglePartAlpha(width, height),
      method: 'portrait',
    });
    expect(await service.select('subject', 'replace')).toEqual({ status: 'applied' });
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 8, 8)).toBe(1);
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 0, 0)).toBe(0);
    service.dispose();
  });

  it('reuses the cached subject mask on a subsequent Select Background without re-running cutout and supports Undo', async () => {
    const { service } = makeService();
    expect(await service.select('subject', 'replace')).toEqual({ status: 'applied' });
    expect(cutoutCalls).toBe(1);
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 8, 8)).toBe(1);
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 0, 0)).toBe(0);

    // Second run on the same photo for Background must invert the cached subject without calling cutout again.
    expect(await service.select('background', 'replace')).toEqual({ status: 'applied' });
    expect(cutoutCalls).toBe(1);
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 8, 8)).toBe(0);
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 0, 0)).toBe(1);

    // Undo returns to Subject; second Undo returns to null.
    useEditorStore.getState().undo();
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 8, 8)).toBe(1);
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 0, 0)).toBe(0);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.selection).toBeNull();
    service.dispose();
  });

  it('reports more-than-one-product refusal without touching selection or History and succeeds on a fresh photo', async () => {
    cutoutHandler = async (_input, _signal, options) => {
      options?.onRefusalReason?.('more-than-one-product');
      return null;
    };
    const { service, notify } = makeService();
    const refused = await service.select('subject', 'replace');
    expect(refused).toEqual({ status: 'no-op', reason: SUBJECT_SELECTION_COPY.moreThanOneProduct });
    expect(notify).toHaveBeenCalledWith(SUBJECT_SELECTION_COPY.moreThanOneProduct);
    expect(useEditorStore.getState().document!.selection).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // On a new photo once a single-subject cutout is available, selection succeeds cleanly.
    useEditorStore.getState().newDocument(W, H, 'white');
    useEditorStore.getState().clearHistory();
    cutoutHandler = async ({ width, height }) => ({
      alpha: makeSinglePartAlpha(width, height),
      method: 'portrait',
    });
    expect(await service.select('subject', 'replace')).toEqual({ status: 'applied' });
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 8, 8)).toBe(1);
    expect(selectionValueAt(useEditorStore.getState().document!.selection, 0, 0)).toBe(0);
    service.dispose();
  });
});
