import { create } from 'zustand';

interface PaintByNumbersDialogState { readonly asked: boolean; readonly open: boolean }

export const usePaintByNumbersDialog = create<PaintByNumbersDialogState>(() => ({ asked: false, open: false }));
export const openPaintByNumbers = () => usePaintByNumbersDialog.setState({ asked: true, open: true });
export const closePaintByNumbers = () => usePaintByNumbersDialog.setState({ open: false });
