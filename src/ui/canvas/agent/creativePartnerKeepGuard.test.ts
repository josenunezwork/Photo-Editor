import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { commitDestructiveKeepV1, commitFullSizeDenoiseKeepV1, createCreativePartnerKeepGuardV1 } from './creativePartnerKeepCommits';

afterEach(() => { useEditorStore.getState().setDocument(null); useEditorStore.setState({ resourceBridge: null }); });

function setup() {
  const bridge = {} as LayerResourceBridge;
  useEditorStore.setState({ resourceBridge: bridge });
  useEditorStore.getState().setDocument(createDocument({ name: 'Photo', width: 8, height: 6, layers: [createRasterLayer({ id: 'base', name: 'Photo', width: 8, height: 6 })] }));
  const { document, history } = useEditorStore.getState();
  const gone = { context: false, stored: false };
  const renderer = { isContextLost: () => gone.context } as unknown as Compositor;
  const guard = createCreativePartnerKeepGuardV1({ document: document!, history, bridge, renderer, sourceCurrent: () => !gone.stored });
  return { document: document!, history, bridge, renderer, guard, gone };
}

describe('the check every destructive Ask Keep writes through', () => {
  it.each(['opacity', 'bridge', 'context'] as const)('never publishes over a changed %s', change => {
    const t = setup();
    expect(t.guard.current()).toBe(true);
    if (change === 'opacity') useEditorStore.getState().setLayerOpacity('base', 0.5);
    else if (change === 'bridge') useEditorStore.setState({ resourceBridge: {} as LayerResourceBridge });
    else t.gone.context = true;
    const commit = vi.fn();
    expect(t.guard.current()).toBe(false);
    expect(() => t.guard.publish(commit)).toThrow();
    expect(commit).not.toHaveBeenCalled();
  });

  it('sees stored pixels change before the write, and still publishes once the Keep has written its own', () => {
    const t = setup();
    t.gone.stored = true;
    expect(t.guard.current()).toBe(false);
    expect(t.guard.publish(state => state.document)).toBe(t.document);
  });

  it('refuses a crop that would need a new mask before it changes anything', async () => {
    const t = setup(), commitDocumentGeometry = vi.fn();
    const crop = { kind: 'crop', aspectWidth: 1, aspectHeight: 1, leftPixels: 1, rightPixels: 1, topPixels: 0, bottomPixels: 0 } as const;
    expect(await commitDestructiveKeepV1({
      split: { crop, straighten: null, denoise: null, frameSubject: null, floorShadow: null, layerFromArea: null, markRemoval: null, backdropRgb: null, transparentBackdrop: false,
        changesDocumentPixelsOrGeometry: true, mappedGraph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null, operations: [] } },
      graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null, operations: [] },
      resourcePlan: [{ kind: 'mask-only', targetLayerId: 'look', regionId: 'product' }],
      anchorDocument: t.document, anchorHistory: t.history, builtDocument: t.document, bridge: t.bridge, renderer: t.renderer,
      commitDocumentGeometry, masks: [], globalEffectIds: [], frameEffectLayerId: null, subjectFrameContext: null, markRepair: null,
      storage: 'rgba8', allowTranslucent: false, signal: new AbortController().signal, runDenoise: vi.fn(), keepCurrent: () => true, onRecovery: vi.fn(),
    } as unknown as Parameters<typeof commitDestructiveKeepV1>[0])).toEqual({ code: 'refused', reason: 'unsupported' });
    expect(commitDocumentGeometry).not.toHaveBeenCalled();
  });

  it.each([
    ['Escape', 'cancelled'], ['an edit or Undo', 'stale-source'], ['another photo', 'stale-source'], ['a closed tab', 'stale-source'], ['a lost graphics card', 'stale-source'],
  ])('keeps nothing and lets its copies go when %s comes while the result is being checked', async (what, reason) => {
    const t = setup(), stop = new AbortController(), store = useEditorStore.getState(), data = new Uint8Array(8 * 6 * 4).fill(255), exchangeLayerPixels = vi.fn(), disposed: string[] = [];
    const happen = () => {
      if (what === 'Escape') stop.abort();
      else if (what === 'an edit or Undo') store.setLayerOpacity('base', 0.5);
      else if (what === 'another photo') store.setDocument(createDocument({ name: 'Other', width: 8, height: 6, layers: [createRasterLayer({ name: 'Other', width: 8, height: 6 })] }));
      else if (what === 'a closed tab') store.setDocument(null);
      else t.gone.context = true;
    };
    Object.assign(t.renderer, {
      readLayerPixelsSrgbAsync: async () => ({ width: 8, height: 6, data }), exchangeLayerPixels, disposeBackupResource: (id: string) => { disposed.push(id); },
      prepareLayerExchangeAsync: async () => { happen(); return () => true; },
    });
    Object.assign(t.bridge, { copyLayerChecked: vi.fn(), restoreLayerChecked: vi.fn(), disposeBackup: vi.fn() });
    expect(await commitFullSizeDenoiseKeepV1({
      beforeDocument: t.document, afterModelDocument: t.document, guard: t.guard, renderer: t.renderer, bridge: t.bridge, denoisePermille: 500,
      hasModelAdjustments: false, label: 'Denoise', lookMasks: null, signal: stop.signal, runDenoise: async pixels => pixels,
    })).toEqual({ code: 'refused', reason });
    expect(exchangeLayerPixels).not.toHaveBeenCalled();
    expect(disposed).toHaveLength(2);
  });
});
