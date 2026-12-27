import { describe, expect, it, vi } from 'vitest';

const recentAssetsMock = vi.hoisted(() => vi.fn(async () => true));
const clearStoredRecentFilesMock = vi.hoisted(() => vi.fn(() => true));

vi.mock('@/lib/library/libraryDb', () => ({ clearRecentAssets: recentAssetsMock }));
vi.mock('@/lib/recent/recentFiles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/recent/recentFiles')>()),
  clearRecentFiles: clearStoredRecentFilesMock,
}));

import { createBlankDocument } from '@/model/Document';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { createLayerStyle, createTextContent } from '@/model/Layer';

import { createWorkspaceSlice, type WorkspaceSliceState } from './workspaceSlice';
import { createLayerStylePresetSlice, createOperationPresetSlice, createTextStylePresetSlice, type PresetSliceState } from './presetSlices';
import { createColorSamplerSlice, type ColorSamplerSliceState } from './colorSamplerSlice';
import { createRecentFilesSlice, type RecentFilesSliceState } from './recentFilesSlice';
import { createGuideSlice, type GuideSliceState } from './guideSlice';
import { createViewportSlice, fitToWindowViewport, fitViewport, hasMeasuredCanvas, type ViewportSliceState } from './viewportSlice';
import { createLayerThumbnailSlice, type LayerThumbnailSliceState } from './layerThumbnailSlice';
import type { PickedColorReadout } from '@/model/EditorValueTypes';

function workspaceHarness() {
  let state = { document: null, selectedEffectId: null } as WorkspaceSliceState;
  const set = (partial: Partial<WorkspaceSliceState> | ((current: WorkspaceSliceState) => Partial<WorkspaceSliceState>)) => {
    state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
  };
  const slice = createWorkspaceSlice({ set, get: () => state, assertWorkspaceMutationAllowed: () => undefined });
  state = { ...state, ...slice };
  return { get: () => state, slice };
}

function presetHarness() {
  const document = createBlankDocument(16, 16, 'Preset test');
  document.layers[0]!.effects = [createAdjustmentNode('brightness-contrast')];
  let state = { document, customPresets: [], customLayerStylePresets: [], customTextStylePresets: [] } as PresetSliceState;
  const set = (partial: Partial<PresetSliceState> | ((current: PresetSliceState) => Partial<PresetSliceState>)) => {
    state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
  };
  return { get: () => state, set, state: () => state };
}

describe('workspace slice', () => {
  it('initializes, mutates only workspace state, and resets presentation flags', () => {
    const { get, slice } = workspaceHarness();
    expect(get().activeTool).toBe('move');
    slice.setActiveTool('brush');
    slice.setForegroundColor('#123456');
    slice.togglePixelGrid();
    slice.setZenMode(true);
    expect(get()).toMatchObject({ activeTool: 'brush', foregroundColor: '#123456', showPixelGrid: true, zenMode: true });
    slice.resetWorkspace();
    expect(get()).toMatchObject({ showPixelGrid: false, zenMode: false, showRulers: false, showPanels: true });
  });

  it('ships the clone source disarmed, and round-trips the arming flag', () => {
    const { get, slice } = workspaceHarness();
    // Disarmed at boot: an armed default would turn the first Clone drag of
    // every session into a source pick instead of a stroke.
    expect(get().toolOptions.cloneSourceArmed).toBe(false);

    slice.updateToolOptions({ cloneSourceArmed: true });
    expect(get().toolOptions.cloneSourceArmed).toBe(true);
    // And it is an ordinary tool option: arming it disturbs no neighbour.
    expect(get().toolOptions.cloneSampleMerged).toBe(false);

    slice.updateToolOptions({ cloneSourceArmed: false });
    expect(get().toolOptions.cloneSourceArmed).toBe(false);
  });
});

describe('workspace panel dock focus requests', () => {
  it('keeps focus handoffs transient and rejects stale acknowledgements', () => {
    const { get, slice } = workspaceHarness();
    const storedLayout = localStorage.getItem('gimpshop:panelDockLayout');

    slice.requestPanelDockFocus('history');
    const first = get().panelDockFocusRequest;
    expect(first).toEqual({ generation: 1, panel: 'history' });
    expect(get().panelDockFocusGeneration).toBe(1);

    slice.requestPanelDockFocus('color');
    const second = get().panelDockFocusRequest;
    expect(second).toEqual({ generation: 2, panel: 'color' });
    slice.acknowledgePanelDockFocus(first!.generation);
    expect(get().panelDockFocusRequest).toBe(second);

    slice.acknowledgePanelDockFocus(second!.generation);
    expect(get().panelDockFocusRequest).toBeNull();
    expect(localStorage.getItem('gimpshop:panelDockLayout')).toBe(storedLayout);
  });
});

function colorSamplerHarness() {
  let state = { document: null } as ColorSamplerSliceState;
  const set = (partial: Partial<ColorSamplerSliceState> | ((current: ColorSamplerSliceState) => Partial<ColorSamplerSliceState>)) => {
    state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
  };
  const assertWorkspaceMutationAllowed = vi.fn();
  const colorSamplerContext = vi.fn(() => ({ documentId: null, documentName: null, documentRevision: null, layerId: null, layerName: null }));
  const slice = createColorSamplerSlice({ set, get: () => state, assertWorkspaceMutationAllowed, colorSamplerContext });
  state = { ...state, ...slice };
  return { get: () => state, slice, assertWorkspaceMutationAllowed, colorSamplerContext };
}

describe('color sampler slice', () => {
  it('records, pins, renames, refreshes, deletes, and clears through injected ports', () => {
    const { get, slice, assertWorkspaceMutationAllowed, colorSamplerContext } = colorSamplerHarness();
    expect(get().lastPickedColor).toBeNull();
    expect(get().pinnedColorSamplers).toEqual([]);

    const readout: PickedColorReadout = { hex: '#AbCdEf', target: 'foreground', source: 'merged', sampleSize: 1, x: 4, y: 5 };
    slice.recordPickedColor(readout);
    expect(assertWorkspaceMutationAllowed).toHaveBeenCalledOnce();
    expect(colorSamplerContext).toHaveBeenCalledOnce();
    expect(get().lastPickedColor?.hex).toBe('#abcdef');
    expect(get().lastPickedColorContext).toEqual({ documentId: null, documentName: null, documentRevision: null, layerId: null, layerName: null });

    const pinnedId = slice.pinLastPickedColor();
    expect(pinnedId).not.toBeNull();
    expect(get().pinnedColorSamplers).toHaveLength(1);
    expect(get().pinnedColorSamplers[0]!.name).toBe('Saved pick 1');

    slice.renamePinnedColorSampler(pinnedId!, '  Sky tone  ');
    expect(get().pinnedColorSamplers[0]!.name).toBe('Sky tone');
    slice.renamePinnedColorSampler(pinnedId!, '   ');
    expect(get().pinnedColorSamplers[0]!.name).toBe('Sky tone');

    slice.recordPickedColor({ ...readout, hex: '#001122' });
    expect(slice.refreshPinnedColorSampler(pinnedId!)).toBe(true);
    expect(get().pinnedColorSamplers[0]!.hex).toBe('#001122');
    expect(slice.refreshPinnedColorSampler('missing')).toBe(false);

    slice.deletePinnedColorSampler(pinnedId!);
    expect(get().pinnedColorSamplers).toEqual([]);
    expect(slice.pinLastPickedColor('Named pin')).not.toBeNull();
    slice.clearPinnedColorSamplers();
    expect(get().pinnedColorSamplers).toEqual([]);
  });

  it('ignores unparseable readouts and pinning without a readout', () => {
    const { get, slice } = colorSamplerHarness();
    slice.recordPickedColor({ hex: 'not-a-color', target: 'foreground', source: 'merged', sampleSize: 1, x: 0, y: 0 });
    expect(get().lastPickedColor).toBeNull();
    expect(slice.pinLastPickedColor()).toBeNull();
    expect(get().pinnedColorSamplers).toEqual([]);
  });
});

describe('recent files slice', () => {
  it('remembers the newest entry at the head and clears both stored halves', async () => {
    let state = {} as RecentFilesSliceState;
    const set = (partial: Partial<RecentFilesSliceState>) => { state = { ...state, ...partial }; };
    const slice = createRecentFilesSlice({ set });
    state = { ...state, ...slice };
    expect(state.recentFiles).toEqual([]);

    slice.rememberRecentFile('portrait.gimpshop', 'project');
    expect(state.recentFiles[0]).toMatchObject({ name: 'portrait.gimpshop', kind: 'project' });

    await expect(slice.clearRecentFiles()).resolves.toBe(true);
    expect(recentAssetsMock).toHaveBeenCalledTimes(1);
    expect(state.recentFiles).toEqual([]);
  });

  it('retains the visible MRU when its durable thumbnail and handle erase fails', async () => {
    let state = {} as RecentFilesSliceState;
    const set = (partial: Partial<RecentFilesSliceState>) => { state = { ...state, ...partial }; };
    const slice = createRecentFilesSlice({ set });
    state = { ...state, ...slice };
    slice.rememberRecentFile('retain-on-failure.png', 'image');
    const beforeClear = state.recentFiles;
    recentAssetsMock.mockResolvedValueOnce(false);

    await expect(slice.clearRecentFiles()).resolves.toBe(false);
    expect(state.recentFiles).toBe(beforeClear);
  });

  it('retains the visible MRU when localStorage rejects removal after durable assets clear', async () => {
    let state = {} as RecentFilesSliceState;
    const set = (partial: Partial<RecentFilesSliceState>) => { state = { ...state, ...partial }; };
    const slice = createRecentFilesSlice({ set });
    state = { ...state, ...slice };
    slice.rememberRecentFile('storage-refused.png', 'image');
    const beforeClear = state.recentFiles;
    clearStoredRecentFilesMock.mockReturnValueOnce(false);

    await expect(slice.clearRecentFiles()).resolves.toBe(false);
    expect(state.recentFiles).toBe(beforeClear);
  });
});

describe('guide slice', () => {
  it('adds, dedupes, moves, deletes, and clears guides through the commit port', () => {
    let state: GuideSliceState = { document: createBlankDocument(100, 80, 'Guides') };
    const labels: string[] = [];
    const slice = createGuideSlice({
      get: () => state,
      commitDocumentChange: (label, buildNext) => {
        labels.push(label);
        state = { ...state, document: buildNext(state.document!) };
      },
    });

    const guideId = slice.addGuide('horizontal', 40.0000001);
    expect(guideId).not.toBeNull();
    expect(state.document!.guides).toHaveLength(1);
    expect(labels).toEqual(['Add horizontal guide']);
    expect(slice.addGuide('horizontal', 40)).toBe(guideId);
    expect(state.document!.guides).toHaveLength(1);

    slice.moveGuide(guideId!, 12);
    expect(state.document!.guides[0]!.position).toBe(12);
    slice.moveGuide('missing', 50);
    expect(state.document!.guides[0]!.position).toBe(12);

    slice.addGuide('vertical', 30);
    slice.deleteGuide(guideId!);
    expect(state.document!.guides.map((guide) => guide.orientation)).toEqual(['vertical']);
    slice.clearGuides();
    expect(state.document!.guides).toEqual([]);
  });

  it('refuses to add a guide without a document or with a non-finite position', () => {
    let state: GuideSliceState = { document: null };
    const commitDocumentChange = vi.fn();
    const slice = createGuideSlice({ get: () => state, commitDocumentChange });
    expect(slice.addGuide('horizontal', 10)).toBeNull();

    state = { document: createBlankDocument(100, 80, 'Guides') };
    expect(slice.addGuide('horizontal', Number.NaN)).toBeNull();
    expect(commitDocumentChange).not.toHaveBeenCalled();
  });
});

function viewportHarness(
  document: ViewportSliceState['document'] = null,
  overrides: Partial<ViewportSliceState> = {},
) {
  let state = { document } as ViewportSliceState;
  const set = (partial: Partial<ViewportSliceState> | ((current: ViewportSliceState) => Partial<ViewportSliceState>)) => {
    state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
  };
  const assertWorkspaceMutationAllowed = vi.fn();
  const slice = createViewportSlice({ set, assertWorkspaceMutationAllowed });
  state = { ...state, ...slice, ...overrides };
  return { get: () => state, slice, assertWorkspaceMutationAllowed };
}

/** The image point currently under the centre of the canvas box. */
function imagePointUnderBoxCentre(state: ViewportSliceState) {
  return {
    x: (state.canvasSize.width / 2 - state.viewport.panX) / state.viewport.zoom,
    y: (state.canvasSize.height / 2 - state.viewport.panY) / state.viewport.zoom,
  };
}

describe('viewport slice', () => {
  it('clamps zoom, pans around a fixed point, and clears the pending fit flag', () => {
    const { get, slice, assertWorkspaceMutationAllowed } = viewportHarness();
    expect(get().viewport).toEqual({ zoom: 1, panX: 0, panY: 0 });
    expect(get().canvasSize).toEqual({ width: 1, height: 1, dpr: 1 });

    slice.setViewport({ panX: 10, zoom: 1000 });
    expect(get().viewport).toMatchObject({ panX: 10, zoom: 64 });
    slice.zoomTo(0.001);
    expect(get().viewport.zoom).toBe(0.02);

    slice.zoomTo(1);
    slice.setViewport({ panX: 0, panY: 0 });
    slice.zoomAtPoint(50, 40, 2);
    expect(get().viewport).toEqual({ zoom: 2, panX: -50, panY: -40 });
    expect(get().pendingInitialFit).toBe(false);
    expect(assertWorkspaceMutationAllowed).toHaveBeenCalled();
  });

  it('actual size on a photo larger than the box keeps the inspected detail at the box centre', () => {
    const document = createBlankDocument(4000, 3000, 'Large');
    const { get, slice } = viewportHarness(document);
    slice.setCanvasSize({ width: 1000, height: 800, dpr: 1 });
    // Zoom 2 with photo point (600, 400) at the box centre (500, 400).
    slice.setViewport({ zoom: 2, panX: -700, panY: -400 });
    slice.actualSize();
    expect(get().viewport).toEqual({ zoom: 1, panX: -100, panY: 0 });
    expect(get().viewportFollowsCanvas).toBe(false);
    const actual = get().viewport;
    slice.actualSize();
    expect(get().viewport).toBe(actual);

    // A detail near the corner is clamped so no pasteboard slides into the box.
    slice.setViewport({ zoom: 4, panX: 500 - 100 * 4, panY: 400 - 50 * 4 });
    slice.actualSize();
    expect(get().viewport).toEqual({ zoom: 1, panX: 0, panY: 0 });

    // An untouched Fit view still centres the photo.
    slice.fitToWindow();
    expect(get().viewportFollowsCanvas).toBe(true);
    slice.actualSize();
    expect(get().viewport).toEqual({ zoom: 1, panX: -1500, panY: -1100 });
  });

  it('actual size keeps the photo point under the pointer where it is, from a Fit view too', () => {
    const document = createBlankDocument(4000, 600, 'Large');
    const { get, slice } = viewportHarness(document);
    slice.setCanvasSize({ width: 1000, height: 800, dpr: 1 });
    slice.fitToWindow();
    const { panX, zoom } = get().viewport;
    const pointer = { x: panX + 1500 * zoom, y: 400 };
    slice.actualSize(pointer.x, pointer.y);
    expect(get().viewport.zoom).toBe(1);
    expect(Math.abs(get().viewport.panX + 1500 - pointer.x)).toBeLessThanOrEqual(1);
    expect(get().viewport.panY).toBe(100);
    const actual = get().viewport;
    slice.actualSize(pointer.x, pointer.y);
    expect(get().viewport).toBe(actual);

    // Near the photo's edge no pasteboard slides in.
    slice.setViewport({ zoom: 4, panX: 0, panY: 0 });
    slice.actualSize(900, 10);
    expect(get().viewport.panX).toBe(0);
  });

  it('actual size centres an axis where the photo fits the box and anchors the other', () => {
    const document = createBlankDocument(4000, 600, 'Wide');
    const { get, slice } = viewportHarness(document);
    slice.setCanvasSize({ width: 1000, height: 800, dpr: 1 });
    slice.setViewport({ zoom: 0.5, panX: 500 - 2500 * 0.5, panY: 0 });
    slice.actualSize();
    expect(get().viewport).toEqual({ zoom: 1, panX: -2000, panY: 100 });
  });

  it('fits to window through the shared fitViewport helper and honors pending fits on measure', () => {
    const document = createBlankDocument(200, 100, 'Viewport');
    const { get, slice } = viewportHarness(document);

    slice.setCanvasSize({ width: 640, height: 480, dpr: 1 });
    expect(get().canvasSize).toEqual({ width: 640, height: 480, dpr: 1 });

    slice.fitToWindow();
    expect(get().viewport).toEqual(fitViewport(document, get().canvasSize));

    slice.actualSize();
    expect(get().viewport).toEqual({ zoom: 1, panX: 220, panY: 190 });

    expect(hasMeasuredCanvas({ width: 8, height: 8, dpr: 1 })).toBe(false);
    slice.zoomTo(3);
    const before = get().viewport;
    slice.setCanvasSize({ width: 8, height: 8, dpr: 1 });
    expect(get().viewport).toBe(before);
  });

  // Pan is an absolute offset in canvas-box pixels, so a box change without a
  // re-anchor leaves the pan describing the old box and walks the image off the
  // edge. Half the delta is exactly what keeps the centred image point centred —
  // once the user has taken hold of the view. Until then the view is the fit the
  // editor chose, and a box change keeps it a fit (below).
  it('re-anchors the pan by half the delta when a measured canvas box changes under a hand-held view', () => {
    const document = createBlankDocument(200, 100, 'Viewport');
    const { get, slice } = viewportHarness(document);

    slice.setCanvasSize({ width: 640, height: 480, dpr: 1 });
    slice.fitToWindow();
    const fitted = get().viewport;
    // Taking hold of the view at exactly its fitted values: the values do not
    // change, the ownership does.
    slice.setViewport({ ...fitted });
    expect(get().viewportFollowsCanvas).toBe(false);
    const centredOn = imagePointUnderBoxCentre(get());

    slice.setCanvasSize({ width: 375, height: 812, dpr: 1 });

    expect(get().viewport.zoom).toBe(fitted.zoom);
    expect(get().viewport.panX).toBe(Math.round(fitted.panX + (375 - 640) / 2));
    expect(get().viewport.panY).toBe(Math.round(fitted.panY + (812 - 480) / 2));
    // Sub-pixel only: the pan is rounded to whole box pixels, as every other
    // viewport writer in this slice already rounds it.
    expect(imagePointUnderBoxCentre(get()).x).toBeCloseTo(centredOn.x, 0);
    expect(imagePointUnderBoxCentre(get()).y).toBeCloseTo(centredOn.y, 0);
  });

  // The initial fit is consumed against whatever box is measured first — on the
  // PM-first shell that is the hub's full-bleed box, before the lazy toolbar and
  // dock mount around it — so a fit that only translated afterwards would leave
  // the picture wider than the editor box it ends up in. A fit the user has not
  // touched therefore keeps fitting the box it is given.
  it('keeps an untouched fit fitting the box it is given, through the chrome mounting and a resize', () => {
    const document = createBlankDocument(1600, 1000, 'Viewport');
    const { get, slice } = viewportHarness(document, { pendingInitialFit: true });

    slice.setCanvasSize({ width: 1280, height: 680, dpr: 1 });
    expect(get().pendingInitialFit).toBe(false);
    expect(get().viewportFollowsCanvas).toBe(true);
    expect(get().viewport).toEqual(fitViewport(document, { width: 1280, height: 680, dpr: 1 }));

    slice.setCanvasSize({ width: 936, height: 580, dpr: 1 });
    expect(get().viewport).toEqual(fitViewport(document, { width: 936, height: 580, dpr: 1 }));
    expect(1600 * get().viewport.zoom).toBeLessThanOrEqual(936);

    slice.setCanvasSize({ width: 323, height: 672, dpr: 1 });
    expect(get().viewport).toEqual(fitViewport(document, { width: 323, height: 672, dpr: 1 }));
    expect(get().viewport.panX).toBeGreaterThanOrEqual(0);
    expect(1600 * get().viewport.zoom).toBeLessThanOrEqual(323);

    // Fit to Window hands the view back to the editor after a hand-held zoom.
    slice.zoomTo(2);
    expect(get().viewportFollowsCanvas).toBe(false);
    slice.fitToWindow();
    expect(get().viewportFollowsCanvas).toBe(true);
    slice.setCanvasSize({ width: 900, height: 700, dpr: 1 });
    expect(get().viewport).toEqual(fitViewport(document, { width: 900, height: 700, dpr: 1 }));
  });

  it('translates against the last measured box when a collapsed box was published in between', () => {
    const document = createBlankDocument(200, 100, 'Viewport');
    const { get, slice } = viewportHarness(document);

    slice.setCanvasSize({ width: 936, height: 580, dpr: 1 });
    slice.zoomTo(0.5);
    slice.setViewport({ panX: 15, panY: 7 });

    // The layout collapses the box for a frame while the dock becomes a sheet.
    slice.setCanvasSize({ width: 0, height: 580, dpr: 1 });
    expect(get().viewport).toEqual({ zoom: 0.5, panX: 15, panY: 7 });
    expect(get().measuredCanvasSize).toEqual({ width: 936, height: 580, dpr: 1 });

    slice.setCanvasSize({ width: 323, height: 672, dpr: 1 });
    expect(get().viewport).toEqual({
      zoom: 0.5,
      panX: Math.round(15 + (323 - 936) / 2),
      panY: Math.round(7 + (672 - 580) / 2),
    });
  });

  it('keeps a hand-panned view framed the same way across a shrink, without rescaling it', () => {
    const document = createBlankDocument(200, 100, 'Viewport');
    const { get, slice } = viewportHarness(document);

    slice.setCanvasSize({ width: 900, height: 700, dpr: 1 });
    slice.zoomTo(2);
    slice.setViewport({ panX: 120, panY: -40 });
    const centredOn = imagePointUnderBoxCentre(get());

    slice.setCanvasSize({ width: 500, height: 300, dpr: 1 });

    expect(get().viewport.zoom).toBe(2);
    expect(get().viewport).toEqual({ zoom: 2, panX: -80, panY: -240 });
    expect(imagePointUnderBoxCentre(get())).toEqual(centredOn);
  });

  it.each([1, -1, 0.4])('keeps a held view centred while a panel edge is dragged %s px at a time', (step) => {
    const { get, slice } = viewportHarness(createBlankDocument(2000, 1500, 'Viewport'));
    slice.setCanvasSize({ width: 900, height: 700, dpr: 1 });
    slice.setViewport({ zoom: 1, panX: -550, panY: -400 });
    const centredOn = imagePointUnderBoxCentre(get());

    for (let i = 1; i <= 100; i += 1) slice.setCanvasSize({ width: 900 + step * i, height: 700, dpr: 1 });

    expect(Math.abs(imagePointUnderBoxCentre(get()).x - centredOn.x)).toBeLessThanOrEqual(1);
    expect(imagePointUnderBoxCentre(get()).y).toBe(centredOn.y);
  });

  it('leaves the view alone, still following Fit, when a zoom step cannot change the zoom', () => {
    const { get, slice } = viewportHarness(createBlankDocument(4, 4, 'Icon'));
    slice.setCanvasSize({ width: 900, height: 700, dpr: 1 });
    slice.fitToWindow();
    const fitted = get().viewport;
    expect(fitted.zoom).toBe(64);

    slice.zoomAtPoint(333.3, 77.7, 80);
    slice.zoomAtPoint(333.3, 77.7, Number.NaN);

    expect(get().viewport).toBe(fitted);
    expect(get().viewportFollowsCanvas).toBe(true);
  });

  it('leaves the viewport object untouched when there is nothing to re-anchor', () => {
    const document = createBlankDocument(200, 100, 'Viewport');
    const { get, slice } = viewportHarness(document);

    slice.setCanvasSize({ width: 640, height: 480, dpr: 1 });
    slice.fitToWindow();

    const sameSize = get().viewport;
    slice.setCanvasSize({ width: 640, height: 480, dpr: 2 });
    expect(get().viewport).toBe(sameSize);
    expect(get().canvasSize.dpr).toBe(2);

    // The observer publishes fractional boxes; a fraction that rounds to the
    // pan the view already has must not mint a new viewport object.
    slice.setCanvasSize({ width: 640.4, height: 480.4, dpr: 2 });
    expect(get().viewport).toBe(sameSize);

    const documentless = viewportHarness();
    documentless.slice.setCanvasSize({ width: 640, height: 480, dpr: 1 });
    const emptyViewport = documentless.get().viewport;
    documentless.slice.setCanvasSize({ width: 375, height: 812, dpr: 1 });
    expect(documentless.get().viewport).toBe(emptyViewport);
  });

  it('still lets the pending initial fit win over the re-anchor', () => {
    const document = createBlankDocument(200, 100, 'Viewport');
    const { get, slice } = viewportHarness(document, {
      canvasSize: { width: 640, height: 480, dpr: 1 },
      pendingInitialFit: true,
    });

    slice.setCanvasSize({ width: 375, height: 812, dpr: 1 });

    expect(get().viewport).toEqual(fitViewport(document, { width: 375, height: 812, dpr: 1 }));
    expect(get().pendingInitialFit).toBe(false);
  });

  it('narrows only the side margin on narrow stages, keeps left clearance for rulers, and honors an explicit padding', () => {
    const wide = { width: 6000, height: 4000 };
    const tall = { width: 1024, height: 1536 };

    for (const [stageWidth, expectedMargin] of [[400, 32], [560, 32], [680, 44], [800, 56], [972, 56]] as const) {
      const fitted = fitViewport(wide, { width: stageWidth, height: 800, dpr: 1 });
      const expectedZoom = (stageWidth - expectedMargin * 2) / wide.width;
      expect(fitted.zoom).toBeCloseTo(expectedZoom, 10);
      expect(fitted.panX).toBe(expectedMargin);
    }

    // With rulers visible (fitInsets.left = 28), a narrow stage keeps 56 px on the left so
    // Free Transform rotate handles stay clear of the 28 px vertical ruler, while wide stages stay identical.
    const narrowWithRulers = fitViewport(wide, { width: 572, height: 582, dpr: 1, fitInsets: { top: 0, bottom: 0, left: 28 } });
    expect(narrowWithRulers.zoom).toBeCloseTo((572 - 56 - 33) / wide.width, 10);
    expect(narrowWithRulers.panX).toBe(56);
    expect(fitToWindowViewport({ document: wide, canvasSize: { width: 572, height: 582, dpr: 1, fitInsets: { top: 0, bottom: 0, left: 28 } } })).toEqual(narrowWithRulers);

    const wideWithRulers = fitViewport(wide, { width: 812, height: 582, dpr: 1, fitInsets: { top: 0, bottom: 0, left: 28 } });
    expect(wideWithRulers).toEqual(fitViewport(wide, { width: 812, height: 582, dpr: 1 }));

    // Toggling rulers refits a following view and leaves a hand-zoomed view alone.
    const doc = createBlankDocument(6000, 4000, 'Rulers');
    const { get, slice } = viewportHarness(doc);
    slice.setCanvasSize({ width: 572, height: 582, dpr: 1, fitInsets: { top: 0, bottom: 0 } });
    slice.fitToWindow();
    expect(get().viewport.panX).toBe(33);
    slice.setCanvasSize({ width: 572, height: 582, dpr: 1, fitInsets: { top: 0, bottom: 0, left: 28 } });
    expect(get().viewport.panX).toBe(56);
    slice.zoomTo(0.25);
    const held = get().viewport;
    slice.setCanvasSize({ width: 572, height: 582, dpr: 1, fitInsets: { top: 0, bottom: 0 } });
    expect(get().viewport).toBe(held);

    // Tall photos stay bounded by the 56 px vertical margin even on a narrow stage.
    const tallFit = fitViewport(tall, { width: 560, height: 582, dpr: 1 });
    expect(tallFit.zoom).toBeCloseTo((582 - 112) / tall.height, 10);
    expect(tallFit.panY).toBe(56);

    // A caller that passes its own margin keeps that margin on all sides at any width.
    const compact = fitViewport(wide, { width: 560, height: 582, dpr: 1 }, 16);
    expect(compact.zoom).toBeCloseTo((560 - 32) / wide.width, 10);
    expect(compact.panX).toBe(16);

    const explicitDefault = fitViewport(wide, { width: 560, height: 582, dpr: 1 }, 56);
    expect(explicitDefault.zoom).toBeCloseTo((560 - 112) / wide.width, 10);
    expect(explicitDefault.panX).toBe(56);
  });
});

describe('layer thumbnail slice', () => {
  it('replaces the thumbnail map behind the workspace guard', () => {
    let state = {} as LayerThumbnailSliceState;
    const set = (partial: Partial<LayerThumbnailSliceState> | ((current: LayerThumbnailSliceState) => Partial<LayerThumbnailSliceState>)) => { state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) }; };
    const assertWorkspaceMutationAllowed = vi.fn();
    const slice = createLayerThumbnailSlice({ set, assertWorkspaceMutationAllowed });
    state = { ...state, ...slice };
    expect(state.layerThumbnails).toEqual({});

    slice.setLayerThumbnails({ 'layer-1': { layer: 'data:image/png;base64,thumb' } });
    expect(assertWorkspaceMutationAllowed).toHaveBeenCalledOnce();
    expect(state.layerThumbnails['layer-1']).toEqual({ layer: 'data:image/png;base64,thumb' });

    slice.setLayerThumbnails({});
    expect(state.layerThumbnails).toEqual({});
  });
});

describe('preset slices', () => {
  it('loads built-ins through injected apply ports and keeps preset families isolated', () => {
    const harness = presetHarness();
    const applyOperation = vi.fn();
    const applyStyle = vi.fn();
    const applyText = vi.fn();
    const label = (requested: string | undefined, existing: readonly { label: string }[]) => requested ?? `Custom ${existing.length + 1}`;
    const operations = createOperationPresetSlice({ set: harness.set, get: harness.get, createId: (prefix) => `${prefix}-one`, customPresetLabel: label, applyPreset: applyOperation });
    const styles = createLayerStylePresetSlice({ set: harness.set, get: harness.get, createId: (prefix) => `${prefix}-one`, customPresetLabel: label, applyLayerStylePreset: applyStyle });
    const text = createTextStylePresetSlice({ set: harness.set, get: harness.get, createId: (prefix) => `${prefix}-one`, customPresetLabel: label, applyTextStylePreset: applyText });
    harness.set({ ...operations, ...styles, ...text });

    operations.applyPreset('vivid');
    styles.applyLayerStylePreset('soft-shadow');
    text.applyTextStylePreset('text-hero');
    expect(applyOperation).toHaveBeenCalledOnce();
    expect(applyStyle).toHaveBeenCalledOnce();
    expect(applyText).toHaveBeenCalledOnce();

    operations.saveCurrentLayerAsPreset('My operation');
    expect(harness.state().customPresets).toHaveLength(1);
    expect(harness.state().customLayerStylePresets).toHaveLength(0);
    expect(harness.state().customTextStylePresets).toHaveLength(0);
    operations.deleteCustomPreset('preset-one');
    expect(harness.state().customPresets).toEqual([]);

    harness.state().document!.layers[0]!.styles = [createLayerStyle('drop-shadow')];
    styles.saveCurrentLayerStylesAsPreset('My style');
    expect(harness.state().customLayerStylePresets).toHaveLength(1);
    expect(harness.state().customPresets).toEqual([]);
    styles.deleteCustomLayerStylePreset('stylepreset-one');
    expect(harness.state().customLayerStylePresets).toEqual([]);

    harness.state().document!.layers[0]!.text = createTextContent(16, 16);
    text.saveCurrentTextStyleAsPreset('My text');
    expect(harness.state().customTextStylePresets).toHaveLength(1);
    expect(harness.state().customPresets).toEqual([]);
    expect(harness.state().customLayerStylePresets).toEqual([]);
    text.deleteCustomTextStylePreset('textstyle-one');
    expect(harness.state().customTextStylePresets).toEqual([]);
  });
});
