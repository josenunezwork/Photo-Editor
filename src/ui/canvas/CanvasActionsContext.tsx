import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

import type { ExportFormat } from '@/lib/export/encode';
import type { EffectSoloTarget } from '@/lib/effectSoloPreview';
import type { BlendMode } from '@/model/types';
import type { LookPresetPreviewRequest } from '@/lib/lookPresetPreview';
import type { DocumentTabSummary } from '@/lib/documentTabs';
import type { Document } from '@/model/Document';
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
  scope?: ExportScope;
}

export type ExportScope = 'active-layer' | 'document' | 'selection';

export interface CompositeSnapshotRequest {
  background?: 'transparent' | 'white' | 'black';
  maxEdge?: number;
  scope?: ExportScope;
}

export interface CompositeSnapshot {
  blob: Blob;
  dataUrl: string;
  height: number;
  sourceHeight: number;
  sourceWidth: number;
  width: number;
}

export interface SizeRequest {
  width: number;
  height: number;
  anchor?: CanvasAnchor;
}

export interface CanvasActionOutcome {
  documentRevisionAfter: number | null;
  documentRevisionBefore: number | null;
  historyLabel?: string;
  reason?: string;
  sideEffect: 'document' | 'workspace';
  status: 'applied' | 'no-op';
}

export interface OpenImageFileOptions {
  confirmDiscard?: boolean;
}

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface CanvasActions {
  /** Actual render-target precision negotiated with this browser's WebGL2 context. */
  renderPrecision: 'float16' | 'uint8' | null;
  documentTabs: DocumentTabSummary[];
  activeDocumentTabId: string;
  documentTabsBusy: boolean;
  canAddDocumentTab: boolean;
  documentTabsMemoryLabel: string;
  switchDocumentTab: (tabId: string) => Promise<void>;
  closeDocumentTab: (tabId: string) => Promise<void>;
  openFilePicker: () => Promise<void>;
  placeFilePicker: () => void;
  openImageFile: (file: File, mode?: 'open' | 'place', options?: OpenImageFileOptions) => Promise<void>;
  /** Route any dropped/picked file (image, .gimpshop, .ora, .psd/.psb) to the correct opener, placing images as layers in 'place' mode. */
  openFileByMode: (file: File, mode: 'open' | 'place') => Promise<void>;
  /** Open every supported file in the list into its own document tab, stopping at the residency cap. */
  openFileList: (files: File[]) => Promise<void>;
  /** Import a folder of supported images (File System Access), falling back to the multi-file picker. */
  openFolderPicker: () => Promise<void>;
  /** Hydrate an already-constructed document (resources uploaded by the caller) into a new tab. */
  openDocumentInTab: (document: Document, title: string) => Promise<void>;
  openProjectFile: (file: File) => Promise<void>;
  openOpenRasterFile: (file: File) => Promise<void>;
  openPhotoshopFile: (file: File) => Promise<void>;
  createNewDocument: (request: NewDocumentRequest) => Promise<void>;
  createSample: () => Promise<boolean>;
  saveProject: (fileName?: string) => Promise<void>;
  exportOpenRaster: (fileName?: string) => Promise<void>;
  exportFlattenedOpenRaster: (fileName?: string) => Promise<void>;
  exportPhotoshop: (fileName?: string) => Promise<void>;
  exportComposite: (request: ExportRequest) => Promise<void>;
  snapshotComposite: (request?: CompositeSnapshotRequest) => Promise<CompositeSnapshot | null>;
  quickExportPng: () => Promise<void>;
  copyCompositeToClipboard: () => Promise<void>;
  cutPixelsToClipboard: () => Promise<void>;
  pasteImageFromClipboard: () => Promise<void>;
  resizeCanvas: (request: SizeRequest) => void;
  scaleImage: (request: SizeRequest) => void;
  contentAwareScale: (request: SizeRequest) => void;
  contentAwareFill: () => Promise<CanvasActionOutcome>;
  smoothFill: () => Promise<CanvasActionOutcome>;
  adaptiveEqualize: () => Promise<CanvasActionOutcome>;
  dehazeImage: () => Promise<CanvasActionOutcome>;
  surfaceBlur: () => Promise<CanvasActionOutcome>;
  pixelSortImage: () => Promise<CanvasActionOutcome>;
  quantizeColors: () => Promise<CanvasActionOutcome>;
  ditherImage: () => Promise<CanvasActionOutcome>;
  superpixelMosaic: () => Promise<CanvasActionOutcome>;
  lowPolyImage: () => Promise<CanvasActionOutcome>;
  inkSketch: () => Promise<CanvasActionOutcome>;
  denoiseImage: () => Promise<CanvasActionOutcome>;
  retinexImage: () => Promise<CanvasActionOutcome>;
  anisotropicSmooth: () => Promise<CanvasActionOutcome>;
  stippleImage: () => Promise<CanvasActionOutcome>;
  oilPaintImage: () => Promise<CanvasActionOutcome>;
  halftoneImage: () => Promise<CanvasActionOutcome>;
  cannyEdges: () => Promise<CanvasActionOutcome>;
  generateNormalMap: () => Promise<CanvasActionOutcome>;
  tvDenoise: () => Promise<CanvasActionOutcome>;
  crosshatchImage: () => Promise<CanvasActionOutcome>;
  medianDenoise: () => Promise<CanvasActionOutcome>;
  pixelArtImage: () => Promise<CanvasActionOutcome>;
  equalizeImage: () => Promise<CanvasActionOutcome>;
  matchColorToBelow: () => Promise<CanvasActionOutcome>;
  extractImagePalette: () => Promise<CanvasActionOutcome>;
  previewLayerBlendMode: (layerId: string, blendMode: BlendMode | null) => void;
  previewLookPreset: (request: LookPresetPreviewRequest) => boolean;
  previewEffectSolo: (target: EffectSoloTarget | null) => boolean;
  cropToSelection: () => void;
  stampVisible: () => void;
  flattenImage: () => void;
  mergeDown: () => void;
  showToast: (message: string, tone?: ToastTone, action?: ToastAction) => void;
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
