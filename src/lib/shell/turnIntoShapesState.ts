import { create } from 'zustand';

interface TurnIntoShapesDialogState {
  readonly asked: boolean;
  readonly open: boolean;
}

/**
 * Tiny eager state bridge between Layer ▸ Turn into Shapes… and its lazy dialog.
 * Kept separate from the tracing worker and UI so cold boot carries only these few lines.
 */
export const useTurnIntoShapesDialog = create<TurnIntoShapesDialogState>(() => ({
  asked: false,
  open: false,
}));

export function openTurnIntoShapes(): void {
  useTurnIntoShapesDialog.setState({ asked: true, open: true });
}

export function closeTurnIntoShapes(): void {
  useTurnIntoShapesDialog.setState({ open: false });
}
