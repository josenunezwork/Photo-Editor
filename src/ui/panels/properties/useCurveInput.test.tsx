// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultCurveMap } from '@/engine/ops/registry';
import { createAdjustmentLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge, type ScopeSourceData } from '@/state/editorStore';
import { useCurveInput } from './useCurveInput';

const SAMPLE_A: ScopeSourceData = { width: 2, height: 2, data: new Uint8Array(16).fill(100) };
const SAMPLE_B: ScopeSourceData = { width: 2, height: 2, data: new Uint8Array(16).fill(200) };

function flushFrames(count = 2): Promise<void> {
  return act(async () => {
    for (let index = 0; index < count; index += 1) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
  });
}

function setupCurvesAdjustmentFixture(bridge: Partial<LayerResourceBridge>) {
  const store = useEditorStore.getState();
  store.newDocument(6000, 4000, 'transparent');
  const doc = useEditorStore.getState().document!;
  const photoLayerId = doc.layers[0]!.id;
  const adjustmentLayer = createAdjustmentLayer({ name: 'Curves', width: 6000, height: 4000, effects: [] });
  store.setDocument({
    ...doc,
    layers: [...doc.layers, adjustmentLayer],
    activeLayerId: adjustmentLayer.id,
  });
  store.addEffectToActiveLayer('exposure');
  store.addEffectToActiveLayer('curves');
  store.addEffectToActiveLayer('levels');
  const updated = useEditorStore.getState().document!;
  const adj = updated.layers.find(entry => entry.id === adjustmentLayer.id)!;
  const exposureId = adj.effects[0]!.id;
  const curveId = adj.effects[1]!.id;
  const levelsId = adj.effects[2]!.id;
  store.setResourceBridge(bridge as unknown as LayerResourceBridge);
  return { photoLayerId, adjustmentLayerId: adjustmentLayer.id, exposureId, curveId, levelsId };
}

afterEach(() => {
  cleanup();
  const draft = useEditorStore.getState().effectDraft;
  if (draft) useEditorStore.getState().cancelEffectParamChange(draft.token);
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

describe('useCurveInput upstream stability', () => {
  it('triggers 0 re-captures across 5 consecutive Curves point commits', async () => {
    const captureCurveInput = vi.fn(() => SAMPLE_A);
    const { adjustmentLayerId, curveId } = setupCurvesAdjustmentFixture({ captureCurveInput });

    let latest = null as ReturnType<typeof useCurveInput> | null;
    function Probe() {
      latest = useCurveInput(curveId);
      return null;
    }

    render(<Probe />);
    await waitFor(() => expect(captureCurveInput).toHaveBeenCalledTimes(1));
    expect(latest!.sample).toBe(SAMPLE_A);

    for (let step = 1; step <= 5; step += 1) {
      act(() => {
        const store = useEditorStore.getState();
        const started = store.beginEffectParamChange(adjustmentLayerId, curveId);
        expect(started.status).toBe('started');
        if (started.status !== 'started') return;
        const nextCurves = defaultCurveMap();
        nextCurves.value = [
          { x: 0, y: 0 },
          { x: 0.5, y: 0.5 + step * 0.05 },
          { x: 1, y: 1 },
        ];
        store.previewEffectParam(started.token, 'curves', nextCurves);
        store.commitEffectParamChange(started.token);
      });
      await flushFrames();
    }

    expect(captureCurveInput).toHaveBeenCalledTimes(1);
  });

  it('re-captures when an upstream effect or layer below changes, but ignores downstream effects and layers above', async () => {
    let sourceRev = 1;
    const captureCurveInput = vi.fn(() => SAMPLE_A);
    const getLayerSourceRevision = vi.fn((layerId: string) => (layerId === photoLayerId ? sourceRev : 0));
    const { photoLayerId, adjustmentLayerId, exposureId, curveId, levelsId } = setupCurvesAdjustmentFixture({
      captureCurveInput,
      getLayerSourceRevision,
    });

    function Probe() {
      useCurveInput(curveId);
      return null;
    }

    render(<Probe />);
    await waitFor(() => expect(captureCurveInput).toHaveBeenCalledTimes(1));

    // Downstream effect on the same layer: 0 re-captures.
    act(() => {
      useEditorStore.getState().toggleEffect(adjustmentLayerId, levelsId);
    });
    await flushFrames();
    expect(captureCurveInput).toHaveBeenCalledTimes(1);

    // Layer added above the Curves adjustment layer: 0 re-captures.
    act(() => {
      const store = useEditorStore.getState();
      const doc = store.document!;
      const top = createAdjustmentLayer({ name: 'Top', width: 6000, height: 4000, effects: [] });
      store.setDocument({ ...doc, layers: [...doc.layers, top], revision: doc.revision + 1 });
    });
    await flushFrames();
    expect(captureCurveInput).toHaveBeenCalledTimes(1);

    // Upstream effect (Exposure before Curves): triggers fresh capture.
    act(() => {
      useEditorStore.getState().setEffectParam(adjustmentLayerId, exposureId, 'exposure', 0.8);
    });
    await waitFor(() => expect(captureCurveInput).toHaveBeenCalledTimes(2));

    // Layer below opacity changes: triggers fresh capture.
    act(() => {
      useEditorStore.getState().setLayerOpacity(photoLayerId, 0.5);
    });
    await waitFor(() => expect(captureCurveInput).toHaveBeenCalledTimes(3));

    // Layer below pixel source revision changes (e.g. brush stroke commit): triggers fresh capture.
    sourceRev = 2;
    act(() => {
      const store = useEditorStore.getState();
      const doc = store.document!;
      store.setDocument({ ...doc, revision: doc.revision + 1 });
    });
    await waitFor(() => expect(captureCurveInput).toHaveBeenCalledTimes(4));
  });

  it('prefers captureCurveInputAsync when present and aborts stale requests on upstream change or unmount', async () => {
    const signals: AbortSignal[] = [];
    const resolvers: Array<(value: ScopeSourceData | null) => void> = [];
    const captureCurveInput = vi.fn(() => SAMPLE_A);
    const captureCurveInputAsync = vi.fn((_layerId: string, _nodeId: string, signal?: AbortSignal) => {
      if (signal) signals.push(signal);
      return new Promise<ScopeSourceData | null>((resolve) => {
        resolvers.push(resolve);
      });
    });

    const { adjustmentLayerId, exposureId, curveId } = setupCurvesAdjustmentFixture({
      captureCurveInput,
      captureCurveInputAsync,
    });

    let latest = null as ReturnType<typeof useCurveInput> | null;
    function Probe() {
      latest = useCurveInput(curveId);
      return null;
    }

    const view = render(<Probe />);
    await waitFor(() => expect(captureCurveInputAsync).toHaveBeenCalledTimes(1));
    expect(captureCurveInput).not.toHaveBeenCalled();
    expect(signals[0]?.aborted).toBe(false);

    // Trigger an upstream change before the first async capture resolves.
    act(() => {
      useEditorStore.getState().setEffectParam(adjustmentLayerId, exposureId, 'exposure', 1.1);
    });
    expect(signals[0]?.aborted).toBe(true);
    await waitFor(() => expect(captureCurveInputAsync).toHaveBeenCalledTimes(2));

    // Late resolution of the aborted first request must be ignored.
    await act(async () => {
      resolvers[0]?.(SAMPLE_A);
      await Promise.resolve();
    });
    expect(latest!.sample).toBeNull();

    // Resolution of the active second request updates the sample.
    await act(async () => {
      resolvers[1]?.(SAMPLE_B);
      await Promise.resolve();
    });
    expect(latest!.sample).toBe(SAMPLE_B);

    // Unmount aborts any in-flight request cleanly.
    act(() => {
      useEditorStore.getState().setEffectParam(adjustmentLayerId, exposureId, 'exposure', 1.5);
    });
    await waitFor(() => expect(captureCurveInputAsync).toHaveBeenCalledTimes(3));
    expect(signals[2]?.aborted).toBe(false);
    view.unmount();
    expect(signals[2]?.aborted).toBe(true);
  });

  it('keeps raster-layer curve inputs steady on curve edits and refreshes on upstream effect or pixel revision changes', async () => {
    let sourceRev = 1;
    const captureCurveInput = vi.fn(() => SAMPLE_A);
    const store = useEditorStore.getState();
    store.newDocument(6000, 4000, 'transparent');
    const photoLayerId = useEditorStore.getState().document!.layers[0]!.id;
    store.addEffectToActiveLayer('exposure');
    store.addEffectToActiveLayer('curves');
    const photo = useEditorStore.getState().document!.layers[0]!;
    const exposureId = photo.effects[0]!.id;
    const curveId = photo.effects[1]!.id;
    store.setResourceBridge({
      captureCurveInput,
      getLayerSourceRevision: (layerId: string) => (layerId === photoLayerId ? sourceRev : 0),
    } as unknown as LayerResourceBridge);

    function Probe() {
      useCurveInput(curveId);
      return null;
    }

    render(<Probe />);
    await waitFor(() => expect(captureCurveInput).toHaveBeenCalledTimes(1));

    // Editing the curve node itself: 0 re-captures.
    act(() => {
      const nextCurves = defaultCurveMap();
      nextCurves.value = [{ x: 0, y: 0 }, { x: 0.5, y: 0.65 }, { x: 1, y: 1 }];
      useEditorStore.getState().setEffectParam(photoLayerId, curveId, 'curves', nextCurves);
    });
    await flushFrames();
    expect(captureCurveInput).toHaveBeenCalledTimes(1);

    // Editing a preceding effect on the raster layer: re-captures.
    act(() => {
      useEditorStore.getState().setEffectParam(photoLayerId, exposureId, 'exposure', 0.4);
    });
    await waitFor(() => expect(captureCurveInput).toHaveBeenCalledTimes(2));

    // Painting on the raster layer (source revision bumps): re-captures.
    sourceRev = 2;
    act(() => {
      const doc = useEditorStore.getState().document!;
      useEditorStore.getState().setDocument({ ...doc, revision: doc.revision + 1 });
    });
    await waitFor(() => expect(captureCurveInput).toHaveBeenCalledTimes(3));
  });
  it('never shows a sample taken for older pixels: hides it at once on an upstream change and across documents', async () => {
    const captureCurveInput = vi.fn(() => SAMPLE_A);
    const { adjustmentLayerId, exposureId, curveId } = setupCurvesAdjustmentFixture({ captureCurveInput });
    let latest = null as ReturnType<typeof useCurveInput> | null;
    function Probe() {
      latest = useCurveInput(curveId);
      return null;
    }
    render(<Probe />);
    await waitFor(() => expect(latest!.sample).toBe(SAMPLE_A));

    // The new sample is still a frame away: the old one must already be hidden.
    captureCurveInput.mockImplementation(() => SAMPLE_B);
    act(() => {
      useEditorStore.getState().setEffectParam(adjustmentLayerId, exposureId, 'exposure', 0.9);
    });
    expect(latest!.sample).toBeNull();
    expect(latest!.histogram).toBeNull();
    await waitFor(() => expect(latest!.sample).toBe(SAMPLE_B));

    // A different document: nothing from the previous one remains.
    act(() => {
      useEditorStore.getState().newDocument(300, 200, 'transparent');
    });
    expect(latest!.sample).toBeNull();
  });

  it('captures again when a layer below gains a mask or the pixels move during the capture', async () => {
    let sourceRev = 1;
    const captureCurveInput = vi.fn(() => {
      // Pixels move on the GPU while this capture runs, with no document change.
      if (captureCurveInput.mock.calls.length === 2) sourceRev = 3;
      return SAMPLE_A;
    });
    const { photoLayerId } = setupCurvesAdjustmentFixture({
      captureCurveInput,
      getLayerSourceRevision: (layerId: string) => (layerId === photoLayerId ? sourceRev : 0),
    });
    const curveId = useEditorStore.getState().document!.layers.find(l => l.type === 'adjustment')!.effects[1]!.id;
    function Probe() {
      useCurveInput(curveId);
      return null;
    }
    render(<Probe />);
    await waitFor(() => expect(captureCurveInput).toHaveBeenCalledTimes(1));

    act(() => {
      const store = useEditorStore.getState();
      const doc = store.document!;
      store.setDocument({
        ...doc,
        layers: doc.layers.map(layer => layer.id === photoLayerId ? { ...layer, hasMask: true } : layer),
        revision: doc.revision + 1,
      });
    });
    // The revision moves inside the second capture: a third one follows, then it settles.
    await waitFor(() => expect(captureCurveInput).toHaveBeenCalledTimes(3));
    await flushFrames(3);
    expect(captureCurveInput).toHaveBeenCalledTimes(3);
  });
});
