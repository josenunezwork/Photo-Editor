import { create } from 'zustand';

interface BadgePanelState {
  readonly open: boolean;
  /** The text whose words go on the badge, which then takes the text's place; null for a new badge. */
  readonly textLayerId: string | null;
  readonly setOpen: (open: boolean) => void;
  readonly openForText: (layerId: string) => void;
}

/** Whether the Badges sheet is asked for: the menu, Search Commands and the Shape options open it without loading it. */
export const useBadgePanelStore = create<BadgePanelState>((set) => ({
  open: false,
  textLayerId: null,
  setOpen: (open) => set({ open, textLayerId: null }),
  openForText: (textLayerId) => set({ open: true, textLayerId }),
}));
