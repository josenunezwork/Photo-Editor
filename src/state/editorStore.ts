import { create } from 'zustand';

import { createBlankDocument, setDocumentActiveLayer, type Document } from '@/model/Document';

export type ToolId =
  | 'move'
  | 'marquee'
  | 'lasso'
  | 'wand'
  | 'crop'
  | 'brush'
  | 'pencil'
  | 'eraser'
  | 'bucket'
  | 'gradient'
  | 'clone'
  | 'text'
  | 'picker'
  | 'zoom'
  | 'hand';

export type PanelId = 'layers' | 'properties' | 'history' | 'color';

export interface Viewport {
  zoom: number;
  panX: number;
  panY: number;
}

export interface CanvasSize {
  width: number;
  height: number;
  dpr: number;
}

export interface CursorPosition {
  x: number;
  y: number;
}

export type NewDocumentFill = 'transparent' | 'white';

const MIN_ZOOM = 0.02;
const MAX_ZOOM = 64;

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

function fitViewport(document: Document | null, canvasSize: CanvasSize): Viewport {
  if (!document || canvasSize.width <= 0 || canvasSize.height <= 0) {
    return { zoom: 1, panX: 0, panY: 0 };
  }

  const margin = 56;
  const availableWidth = Math.max(1, canvasSize.width - margin * 2);
  const availableHeight = Math.max(1, canvasSize.height - margin * 2);
  const zoom = clampZoom(Math.min(availableWidth / document.width, availableHeight / document.height));

  return {
    zoom,
    panX: Math.round((canvasSize.width - document.width * zoom) / 2),
    panY: Math.round((canvasSize.height - document.height * zoom) / 2),
  };
}

interface EditorState {
  activeTool: ToolId;
  foregroundColor: string;
  backgroundColor: string;
  collapsedPanels: Record<PanelId, boolean>;
  document: Document | null;
  viewport: Viewport;
  canvasSize: CanvasSize;
  activeLayerId: string | null;
  cursor: CursorPosition | null;
  setActiveTool: (tool: ToolId) => void;
  togglePanel: (panel: PanelId) => void;
  setDocument: (document: Document | null) => void;
  newDocument: (width: number, height: number, fill: NewDocumentFill) => void;
  setViewport: (viewport: Partial<Viewport>) => void;
  zoomTo: (zoom: number) => void;
  zoomAtPoint: (pointX: number, pointY: number, zoom: number) => void;
  fitToWindow: () => void;
  actualSize: () => void;
  setActiveLayer: (layerId: string) => void;
  setCanvasSize: (canvasSize: CanvasSize) => void;
  setCursor: (cursor: CursorPosition | null) => void;
}

export const useEditorStore = create<EditorState>((set) => ({
  activeTool: 'move',
  foregroundColor: '#f2f2f4',
  backgroundColor: '#17171a',
  collapsedPanels: {
    layers: false,
    properties: false,
    history: false,
    color: false,
  },
  document: null,
  viewport: { zoom: 1, panX: 0, panY: 0 },
  canvasSize: { width: 1, height: 1, dpr: 1 },
  activeLayerId: null,
  cursor: null,
  setActiveTool: (tool) => set({ activeTool: tool }),
  togglePanel: (panel) =>
    set((state) => ({
      collapsedPanels: {
        ...state.collapsedPanels,
        [panel]: !state.collapsedPanels[panel],
      },
    })),
  setDocument: (document) =>
    set((state) => ({
      document,
      activeLayerId: document?.activeLayerId ?? null,
      cursor: null,
      viewport: document ? fitViewport(document, state.canvasSize) : state.viewport,
    })),
  newDocument: (width, height) => {
    const document = createBlankDocument(width, height);
    set((state) => ({
      document,
      activeLayerId: document.activeLayerId,
      cursor: null,
      viewport: fitViewport(document, state.canvasSize),
    }));
  },
  setViewport: (viewport) =>
    set((state) => ({
      viewport: {
        ...state.viewport,
        ...viewport,
        zoom: viewport.zoom === undefined ? state.viewport.zoom : clampZoom(viewport.zoom),
      },
    })),
  zoomTo: (zoom) =>
    set((state) => ({
      viewport: {
        ...state.viewport,
        zoom: clampZoom(zoom),
      },
    })),
  zoomAtPoint: (pointX, pointY, zoom) =>
    set((state) => {
      const nextZoom = clampZoom(zoom);
      const imageX = (pointX - state.viewport.panX) / state.viewport.zoom;
      const imageY = (pointY - state.viewport.panY) / state.viewport.zoom;

      return {
        viewport: {
          zoom: nextZoom,
          panX: pointX - imageX * nextZoom,
          panY: pointY - imageY * nextZoom,
        },
      };
    }),
  fitToWindow: () =>
    set((state) => ({
      viewport: fitViewport(state.document, state.canvasSize),
    })),
  actualSize: () =>
    set((state) => {
      if (!state.document) {
        return { viewport: { ...state.viewport, zoom: 1 } };
      }

      return {
        viewport: {
          zoom: 1,
          panX: Math.round((state.canvasSize.width - state.document.width) / 2),
          panY: Math.round((state.canvasSize.height - state.document.height) / 2),
        },
      };
    }),
  setActiveLayer: (layerId) =>
    set((state) => {
      if (!state.document) {
        return { activeLayerId: null };
      }

      const document = setDocumentActiveLayer(state.document, layerId);

      return {
        document,
        activeLayerId: document.activeLayerId,
      };
    }),
  setCanvasSize: (canvasSize) => set({ canvasSize }),
  setCursor: (cursor) => set({ cursor }),
}));
