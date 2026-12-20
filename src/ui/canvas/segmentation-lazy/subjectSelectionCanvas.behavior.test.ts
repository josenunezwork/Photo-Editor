// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { selectionValueAt } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { createCanvasSubjectSelection } from './subjectSelectionCanvas';

type CutoutOutcome =
  | { alpha: Uint8Array; method: 'portrait' }
  | null;

type CutoutHandler = (
  input: { width: number; height: number },
  signal: AbortSignal,
) => Promise<CutoutOutcome>;

let cutoutHandler: CutoutHandler;

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async (
    input: { width: number; height: number },
    signal: AbortSignal,
  ) => cutoutHandler(input, signal),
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
  cutoutHandler = async ({ width, height }) => ({
    alpha: makeSinglePartAlpha(width, height),
    method: 'portrait',
  });
});

afterEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().clearHistory();
});

describe('Select Subject concurrency guard', () => {
  it('refuses a concurrent second select() as busy without aborting the first', async () => {
    let resolveFirst: ((v: CutoutOutcome) => void) | null = null;
    cutoutHandler = (_input, signal) =>
      new Promise<CutoutOutcome>((resolve) => {
        if (signal.aborted) {
          resolve(null);
          return;
        }
        signal.addEventListener('abort', () => resolve(null), { once: true });
        resolveFirst = resolve;
      });

    const { service, notify } = makeService();
    const first = service.select('subject', 'replace');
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

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.selection).toBeNull();
    service.dispose();
  });
});
