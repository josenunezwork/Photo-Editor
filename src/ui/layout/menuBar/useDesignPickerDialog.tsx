import { useCallback, useState } from 'react';
import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';
import { DesignPickerDialog } from './lazyMenuBarDialogs';

/** Menu-bar owner for File ▸ New from a Design…: loads the design picker only on first open. */
export function useDesignPickerDialog() {
  const [dialog, setDialog] = useState({ mounted: false, open: false });
  const openNewFromDesign = useCallback(() => setDialog({ mounted: true, open: true }), []);
  const designPickerDialog = dialog.mounted ? <SeparateSuspense><DesignPickerDialog onOpenChange={(open) => setDialog((shown) => ({ ...shown, open }))} open={dialog.open} /></SeparateSuspense> : null;
  return { designPickerDialog, openNewFromDesign };
}
