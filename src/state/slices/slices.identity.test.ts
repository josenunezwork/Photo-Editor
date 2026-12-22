import { describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { createChannelsSlice, type ChannelsSliceState } from './channelsSlice';
import { createLayerThumbnailSlice, type LayerThumbnailSliceState } from './layerThumbnailSlice';
import { createViewportSlice, type ViewportSliceState } from './viewportSlice';
import { createWorkspaceSlice, type WorkspaceSliceState } from './workspaceSlice';
import { ALL_CHANNELS_TARGETED, ALL_CHANNELS_VISIBLE } from '@/model/EditorValueTypes';

// A write that changes nothing must keep every object identity, so a selector on that
// object does not re-render a subscriber for a change that does not exist.

describe('no-op writes keep object identity', () => {
  it('viewport: repeating the current zoom, pan or actual size keeps the viewport object', () => {
    let state = { document: createBlankDocument(200, 100, 'V'), viewport: { zoom: 1, panX: 5, panY: 7 },
      canvasSize: { width: 400, height: 300, dpr: 1 } } as ViewportSliceState;
    const set = (partial: Partial<ViewportSliceState> | ((s: ViewportSliceState) => Partial<ViewportSliceState>)) => {
      state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
    };
    const slice = createViewportSlice({ set, assertWorkspaceMutationAllowed: vi.fn() });
    const before = state.viewport;
    slice.setViewport({});
    expect(state.viewport).toBe(before);
    slice.setViewport({ panX: 5, zoom: 1 });
    expect(state.viewport).toBe(before);
    slice.zoomTo(1);
    expect(state.viewport).toBe(before);
    slice.zoomAtPoint(40, 40, 1);
    expect(state.viewport).toBe(before);
    slice.actualSize();
    slice.actualSize();
    const actual = state.viewport;
    slice.actualSize();
    expect(state.viewport).toBe(actual);
  });

  it('viewport: measuring the same canvas box again keeps the canvasSize object; a new pixel ratio does not', () => {
    let state = { document: createBlankDocument(200, 100, 'V'), viewport: { zoom: 1, panX: 5, panY: 7 },
      canvasSize: { width: 1, height: 1, dpr: 1 }, measuredCanvasSize: null, pendingInitialFit: false, viewportFollowsCanvas: false } as ViewportSliceState;
    const set = (partial: Partial<ViewportSliceState> | ((s: ViewportSliceState) => Partial<ViewportSliceState>)) => {
      state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
    };
    const slice = createViewportSlice({ set, assertWorkspaceMutationAllowed: vi.fn() });
    slice.setCanvasSize({ width: 400, height: 300, dpr: 1, fitInsets: { top: 10, bottom: 0 } });
    const { canvasSize, viewport } = state;
    slice.setCanvasSize({ width: 400, height: 300, dpr: 1 });
    slice.setCanvasSize({ width: 400, height: 300, dpr: 1, fitInsets: { top: 10, bottom: 0 } });
    expect(state.canvasSize).toBe(canvasSize);
    slice.setCanvasSize({ width: 400, height: 300, dpr: 2 });
    expect(state.canvasSize).toMatchObject({ width: 400, height: 300, dpr: 2, fitInsets: { top: 10, bottom: 0 } });
    expect(state.viewport).toBe(viewport);
    state = { ...state, pendingInitialFit: true };
    slice.setCanvasSize({ width: 400, height: 300, dpr: 2 });
    expect(state.pendingInitialFit).toBe(false);
    expect(state.viewportFollowsCanvas).toBe(true);
  });

  it('channels: re-selecting the current row keeps target and view objects', () => {
    let state: ChannelsSliceState = { channelTarget: ALL_CHANNELS_TARGETED, channelView: ALL_CHANNELS_VISIBLE };
    const slice = createChannelsSlice<ChannelsSliceState>({
      get: () => state,
      set: (partial) => { state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) }; },
    });
    slice.selectChannelRow('green');
    const { channelTarget, channelView } = state;
    slice.selectChannelRow('green');
    expect(state.channelTarget).toBe(channelTarget);
    expect(state.channelView).toBe(channelView);
    slice.selectChannelRow('alpha');
    const inspecting = state.channelView;
    slice.selectChannelRow('alpha');
    expect(state.channelView).toBe(inspecting);
  });

  it('layer thumbnails: republishing equal thumbnails keeps the map', () => {
    let state = {} as LayerThumbnailSliceState;
    const slice = createLayerThumbnailSlice({
      set: (partial) => { state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) }; }, assertWorkspaceMutationAllowed: vi.fn(),
    });
    state = { ...state, ...slice };
    const empty = state.layerThumbnails;
    slice.setLayerThumbnails({});
    expect(state.layerThumbnails).toBe(empty);
    slice.setLayerThumbnails({ a: { layer: 'x', mask: 'm' } });
    const first = state.layerThumbnails;
    slice.setLayerThumbnails({ a: { layer: 'x', mask: 'm' } });
    expect(state.layerThumbnails).toBe(first);
    slice.setLayerThumbnails({ a: { layer: 'y', mask: 'm' } });
    expect(state.layerThumbnails).not.toBe(first);
  });

  it('workspace: unchanged tool options keep the options object', () => {
    let state = { document: null, selectedEffectId: null } as WorkspaceSliceState;
    const set = (partial: Partial<WorkspaceSliceState> | ((s: WorkspaceSliceState) => Partial<WorkspaceSliceState>)) => {
      state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
    };
    const slice = createWorkspaceSlice({ set, get: () => state, assertWorkspaceMutationAllowed: vi.fn() });
    state = { ...state, ...slice };
    const before = state.toolOptions;
    slice.updateToolOptions({ brushSize: before.brushSize });
    slice.updateToolOptions({});
    expect(state.toolOptions).toBe(before);
    slice.updateToolOptions({ brushSize: before.brushSize + 1 });
    expect(state.toolOptions.brushSize).toBe(before.brushSize + 1);
  });
});
