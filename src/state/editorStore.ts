import { create } from 'zustand';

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

interface EditorState {
  activeTool: ToolId;
  foregroundColor: string;
  backgroundColor: string;
  collapsedPanels: Record<PanelId, boolean>;
  setActiveTool: (tool: ToolId) => void;
  togglePanel: (panel: PanelId) => void;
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
  setActiveTool: (tool) => set({ activeTool: tool }),
  togglePanel: (panel) =>
    set((state) => ({
      collapsedPanels: {
        ...state.collapsedPanels,
        [panel]: !state.collapsedPanels[panel],
      },
    })),
}));

