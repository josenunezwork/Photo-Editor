import { create } from 'zustand';

interface ColoringPageDialogState {
  readonly asked: boolean;
  readonly open: boolean;
}

export const useColoringPageDialog = create<ColoringPageDialogState>(() => ({
  asked: false,
  open: false,
}));

export function openColoringPage(): void {
  useColoringPageDialog.setState({ asked: true, open: true });
}

export function closeColoringPage(): void {
  useColoringPageDialog.setState({ open: false });
}
