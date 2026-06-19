import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

import type { ExportFormat } from '@/lib/export/encode';
import type { NewDocumentFill } from '@/state/editorStore';

export interface NewDocumentRequest {
  width: number;
  height: number;
  dpi: number;
  fill: NewDocumentFill;
}

export interface ExportRequest {
  format: ExportFormat;
  quality: number;
  scale?: number;
  background?: 'transparent' | 'white' | 'black';
}

export interface SizeRequest {
  width: number;
  height: number;
}

export type ToastTone = 'info' | 'success' | 'error';

export interface CanvasActions {
  openFilePicker: () => Promise<void>;
  placeFilePicker: () => void;
  openImageFile: (file: File, mode?: 'open' | 'place') => Promise<void>;
  openProjectFile: (file: File) => Promise<void>;
  createNewDocument: (request: NewDocumentRequest) => Promise<void>;
  createSample: () => Promise<void>;
  saveProject: () => Promise<void>;
  exportComposite: (request: ExportRequest) => Promise<void>;
  quickExportPng: () => Promise<void>;
  copyCompositeToClipboard: () => Promise<void>;
  resizeCanvas: (request: SizeRequest) => void;
  scaleImage: (request: SizeRequest) => void;
  cropToSelection: () => void;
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
