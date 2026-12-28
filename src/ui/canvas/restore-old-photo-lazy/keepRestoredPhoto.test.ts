import { afterEach, describe, expect, it, vi } from 'vitest';

import { RESTORE_NAMES, usualSettings, type OldPhoto } from '@/lib/restoreOldPhoto/restoreTypes';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { keepRestoredPhoto } from './keepRestoredPhoto';
import { RESTORE_OLD_PHOTO_COPY as COPY } from './restoreOldPhotoCopy';

function openPhoto(overrides: Partial<Parameters<typeof createRasterLayer>[0]> = {}) {
  const base = createRasterLayer({ id: 'base', name: 'Old Print', width: 200, height: 150, ...overrides });
  const document = createDocument({ id: 'doc', name: 'Old Print', width: 200, height: 150, layers: [base], activeLayerId: base.id });
  const onCard = new Set<string>();
  const install = vi.fn((layer: { readonly id: string }) => { onCard.add(layer.id); return true; });
  const bridge = {
    installLayerPixelsChecked: install,
    installLayerPixelsCheckedAsync: async (layer: { readonly id: string }) => install(layer),
    disposeLayer: (id: string) => { onCard.delete(id); },
  } as unknown as LayerResourceBridge;
  useEditorStore.getState().setDocument(document);
  useEditorStore.getState().setResourceBridge(bridge);
  return { document: useEditorStore.getState().document!, base, onCard };
}

function makeOldPhoto(options: { readonly withAngle?: boolean } = {}): OldPhoto {
  const empty = { width: 1, height: 1, data: new Uint8Array(4) };
  const withAngle = Boolean(options.withAngle);
  return {
    photo: { width: 200, height: 150 },
    page: withAngle ? { width: 120, height: 90 } : { width: 200, height: 150 },
    corners: withAngle
      ? [{ x: 40, y: 25 }, { x: 165, y: 30 }, { x: 160, y: 120 }, { x: 35, y: 115 }]
      : null,
    straight: withAngle ? new Uint8Array(120 * 90 * 4).fill(200) : null,
    faults: withAngle
      ? [{ id: 'angle', isSure: true }, { id: 'contrast', isSure: true }]
      : [{ id: 'contrast', isSure: true }],
    isDoubtful: false,
    dust: [],
    lines: [],
    faintLines: [], torn: [], stainRims: [],
    stains: [],
    contrast: { lowInput: 0.08, highInput: 0.92, gamma: 1.05 },
    faded: null,
    yellowing: null,
    soft: null,
    small: { photo: empty, angle: null, dust: null, lines: null, faintLines: null, torn: null, stainRims: null },
  };
}

afterEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setResourceBridge(null);
});

describe('keepRestoredPhoto', () => {
  it('keeps the visible unlocked photo layer active when not straightening, and Undo restores the document', async () => {
    const { document, base } = openPhoto();
    const old = makeOldPhoto({ withAngle: false });
    const settings = usualSettings(old.faults);
    const seen = { document, top: base, seen: document };

    expect(await keepRestoredPhoto(seen, old, settings, new AbortController().signal, () => undefined)).toBeNull();
    const after = useEditorStore.getState().document!;
    expect(after.activeLayerId).toBe(base.id);
    expect(useEditorStore.getState().selectedLayerIds).toEqual([base.id]);
    expect(after.layers.some((layer) => layer.type === 'group' && layer.name === COPY.title)).toBe(true);

    useEditorStore.getState().undo();
    const undone = useEditorStore.getState().document!;
    expect(undone.layers).toHaveLength(1);
    expect(undone.activeLayerId).toBe(base.id);
  });

  it('activates the new straightened layer instead of the buried tilted original when Straighten is on', async () => {
    const { document, base, onCard } = openPhoto();
    const old = makeOldPhoto({ withAngle: true });
    const settings = usualSettings(old.faults);
    const seen = { document, top: base, seen: document };

    expect(await keepRestoredPhoto(seen, old, settings, new AbortController().signal, () => undefined)).toBeNull();
    const after = useEditorStore.getState().document!;
    const angleLayer = after.layers.find((layer) => layer.name === RESTORE_NAMES.angle);
    expect(angleLayer).toBeDefined();
    expect(after.activeLayerId).toBe(angleLayer!.id);
    expect(after.activeLayerId).not.toBe(base.id);
    expect(useEditorStore.getState().selectedLayerIds).toEqual([angleLayer!.id]);
    expect([after.width, after.height]).toEqual([120, 90]);
    expect(onCard.has(angleLayer!.id)).toBe(true);
  });

  it('falls back to the restore group when the photo layer is locked or under a hidden ancestor', async () => {
    const hiddenGroup = createGroupLayer({ id: 'hidden-group', name: 'Hidden', width: 200, height: 150, visible: false });
    const child = createRasterLayer({ id: 'child', name: 'Hidden Print', width: 200, height: 150, parentId: hiddenGroup.id });
    const locked = createRasterLayer({ id: 'locked', name: 'Locked Print', width: 200, height: 150, locked: true });
    const document = createDocument({
      id: 'doc-locked',
      name: 'Locked',
      width: 200,
      height: 150,
      layers: [hiddenGroup, child, locked],
      activeLayerId: child.id,
    });
    const bridge = {
      installLayerPixelsChecked: vi.fn(() => true),
      installLayerPixelsCheckedAsync: vi.fn(async () => true),
      disposeLayer: vi.fn(),
    } as unknown as LayerResourceBridge;
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().setResourceBridge(bridge);

    const old = makeOldPhoto({ withAngle: false });
    const settings = usualSettings(old.faults);
    const live = useEditorStore.getState().document!;
    expect(await keepRestoredPhoto({ document: live, top: locked, seen: live }, old, settings, new AbortController().signal, () => undefined)).toBeNull();

    const after = useEditorStore.getState().document!;
    const group = after.layers.find((layer) => layer.type === 'group' && layer.name === COPY.title);
    expect(group).toBeDefined();
    expect(after.activeLayerId).toBe(group!.id);
  });

  it('refuses without inserting an empty group when torn was named but had no fill patches', async () => {
    const { document, base } = openPhoto();
    const old: OldPhoto = { ...makeOldPhoto({ withAngle: false }), faults: [{ id: 'torn', isSure: true, count: 1 }], contrast: null, torn: [] };
    const settings = { ...usualSettings(old.faults), on: { ...usualSettings(old.faults).on, torn: true } };
    expect(await keepRestoredPhoto({ document, top: base, seen: document }, old, settings, new AbortController().signal, () => undefined)).toBe(COPY.failed);
    expect(useEditorStore.getState().document!.layers).toHaveLength(1);
  });
});
