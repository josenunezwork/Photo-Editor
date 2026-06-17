import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

import type { NewDocumentFill } from '@/state/editorStore';

export interface NewDocumentRequest {
  width: number;
  height: number;
  fill: NewDocumentFill;
}

export interface CanvasActions {
  openFilePicker: () => void;
  openImageFile: (file: File) => Promise<void>;
  createNewDocument: (request: NewDocumentRequest) => void;
  createSample: () => Promise<void>;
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
