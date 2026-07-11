import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

import type { ExportFormat } from '@/lib/export/encode';
import type { CanvasAnchor, NewDocumentFill } from '@/state/editorStore';

export interface NewDocumentRequest {
  width: number;
  height: number;
  dpi: number;
  fill: NewDocumentFill;
}

export interface ExportRequest {
  fileName?: string;
  format: ExportFormat;
  quality: number;
  scale?: number;
  background?: 'transparent' | 'white' | 'black';
}

export interface CompositeSnapshotRequest {
  background?: 'transparent' | 'white' | 'black';
  maxEdge?: number;
}

export interface CompositeSnapshot {
  blob: Blob;
  dataUrl: string;
  height: number;
  width: number;
}

export interface SizeRequest {
  width: number;
  height: number;
  anchor?: CanvasAnchor;
}

export interface OpenImageFileOptions {
  confirmDiscard?: boolean;
}

export type ToastTone = 'info' | 'success' | 'error';

export interface CanvasActions {
  openFilePicker: () => Promise<void>;
  placeFilePicker: () => void;
  openImageFile: (file: File, mode?: 'open' | 'place', options?: OpenImageFileOptions) => Promise<void>;
  openProjectFile: (file: File) => Promise<void>;
  createNewDocument: (request: NewDocumentRequest) => Promise<void>;
  createSample: () => Promise<boolean>;
  saveProject: (fileName?: string) => Promise<void>;
  exportComposite: (request: ExportRequest) => Promise<void>;
  snapshotComposite: (request?: CompositeSnapshotRequest) => Promise<CompositeSnapshot | null>;
  quickExportPng: () => Promise<void>;
  copyCompositeToClipboard: () => Promise<void>;
  cutPixelsToClipboard: () => Promise<void>;
  pasteImageFromClipboard: () => Promise<void>;
  resizeCanvas: (request: SizeRequest) => void;
  scaleImage: (request: SizeRequest) => void;
  contentAwareScale: (request: SizeRequest) => void;
  contentAwareFill: () => void;
  smoothFill: () => void;
  adaptiveEqualize: () => void;
  dehazeImage: () => void;
  surfaceBlur: () => void;
  pixelSortImage: () => void;
  quantizeColors: () => void;
  ditherImage: () => void;
  superpixelMosaic: () => void;
  lowPolyImage: () => void;
  inkSketch: () => void;
  denoiseImage: () => void;
  retinexImage: () => void;
  anisotropicSmooth: () => void;
  stippleImage: () => void;
  oilPaintImage: () => void;
  halftoneImage: () => void;
  cannyEdges: () => void;
  generateNormalMap: () => void;
  tvDenoise: () => void;
  crosshatchImage: () => void;
  medianDenoise: () => void;
  pixelArtImage: () => void;
  equalizeImage: () => void;
  matchColorToBelow: () => void;
  extractImagePalette: () => void;
  cropToSelection: () => void;
  stampVisible: () => void;
  flattenImage: () => void;
  mergeDown: () => void;
  showToast: (message: string, tone?: ToastTone) => void;
  fitToWindow: () => void;
  actualSize: () => void;
}

interface CanvasActionsRegistry {
  actions: CanvasActions | null;
  setActions: (actions: CanvasActions | null) => void;
}

const CanvasActionsContext = createContext<CanvasActionsRegistry | null>(null);

export function CanvasActionsProvider({ children }: { children: ReactNode }) {
  const [actions, setActions] = useState<CanvasActions | null>(null);
  const value = useMemo(() => ({ actions, setActions }), [actions]);

  return <CanvasActionsContext.Provider value={value}>{children}</CanvasActionsContext.Provider>;
}

export function useCanvasActions(): CanvasActions | null {
  return useCanvasActionsRegistry().actions;
}

export function useCanvasActionsRegistry(): CanvasActionsRegistry {
  const context = useContext(CanvasActionsContext);

  if (!context) {
    throw new Error('CanvasActionsProvider is missing.');
  }

  return context;
}
