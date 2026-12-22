import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createHistoryState } from '@/state/history';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createCreativePartnerCanvasSessionV1, type CreativePartnerCanvasDependenciesV1, type CreativePartnerCanvasSessionWithProgressiveV1 } from './creativePartnerCanvasHost';

const mocked = vi.hoisted(() => ({ prepareWorking: vi.fn(async () => null) }));
vi.mock('@/ui/canvas/agent/creativePartnerCandidateAdapter', () => ({ createCreativePartnerCandidateAdapterV1: () => new Promise(() => undefined) }));
vi.mock('@/ui/canvas/agent/partner/creativePartnerSubjectBackground', () => ({ createCreativePartnerSubjectBackground: () => ({
  prepare: async () => 'ready' as const, peekWorking: () => null, prepareWorking: mocked.prepareWorking,
  invalidate: () => undefined, dispose: () => undefined, getFailure: () => null, clearFailure: () => undefined,
}) }));
const sessions: CreativePartnerCanvasSessionWithProgressiveV1[] = [];
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { for (const session of sessions.splice(0)) session.dispose(); vi.clearAllMocks(); vi.useRealTimers(); });

/** A photo of `size` pixels a side: a grey product in the middle of `backdrop`. */
function open(backdrop: number) {
  const document = createBlankDocument(64, 64);
  const renderer = { invalidate: vi.fn(), captureCompositeSample: vi.fn((_document: unknown, edge: number) => {
    const side = Math.max(1, Math.min(64, edge)), data = new Uint8Array(side * side * 4);
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const inside = x > side / 4 && x < side * 3 / 4 && y > side / 4 && y < side * 3 / 4, v = inside ? 120 : backdrop;
      data.set([v, v, v, 255], (y * side + x) * 4);
    }
    return { width: side, height: side, data };
  }) } as unknown as Compositor;
  const environment = { document, history: createHistoryState(), bridge: {} as LayerResourceBridge, renderer, documentEpoch: 0, contextGeneration: 1 };
  useEditorStore.setState({ document, viewport: { zoom: 0.5, panX: 10, panY: 20 }, canvasSize: { width: 800, height: 600, dpr: 2 } });
  const ports: CreativePartnerCanvasDependenciesV1 = { deferPreparation: true, readEnvironment: () => environment,
    previewTransientDocument: vi.fn(() => ({ code: 'stale' as const })), previewTransientResources: vi.fn(() => ({ code: 'unavailable' as const })), awaitDisplayedTransientFrame: vi.fn(async () => null),
    liveFrame: () => null, markDirty: vi.fn(), requestRegion: vi.fn(async () => null), previewRegion: vi.fn(), subscribeRuntimeInvalidation: () => () => undefined };
  const session = createCreativePartnerCanvasSessionV1(ports); sessions.push(session);
  return session;
}

describe('the product cutout on a light backdrop', () => {
  it('starts as soon as the photo is prepared, before any request, so a look need not wait long for it', async () => {
    const session = open(255);
    session.prepareSource?.();
    await vi.advanceTimersByTimeAsync(50);
    expect(mocked.prepareWorking).toHaveBeenCalled();
    expect(session.subjectBackground?.findingProduct?.get()).toBe(false);
  });

  it('is not started for a photo on a dark backdrop', async () => {
    const session = open(30);
    session.prepareSource?.();
    await vi.advanceTimersByTimeAsync(50);
    expect(mocked.prepareWorking).not.toHaveBeenCalled();
  });
});
