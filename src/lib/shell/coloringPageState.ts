import { create } from 'zustand';

interface ColoringPageDialogState { readonly asked: boolean; readonly open: boolean }

export const useColoringPageDialog = create<ColoringPageDialogState>(() => ({ asked: false, open: false }));
export const openColoringPage = () => useColoringPageDialog.setState({ asked: true, open: true });
export const closeColoringPage = () => useColoringPageDialog.setState({ open: false });
