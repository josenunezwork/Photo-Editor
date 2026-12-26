import { useCallback, useState } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { PrintDialog } from './lazyMenuBarDialogs';

/** Lazy mount host for File ▸ Print… so the print layout and dialog load only when opened. */
export function usePrintDialog(applyTypedWords: () => boolean) {
  const [dialog, setDialog] = useState({ mounted: false, open: false });
  const openPrintDialog = useCallback(() => {
    if (!applyTypedWords()) return;
    if (!useEditorStore.getState().document) return;
    setDialog({ mounted: true, open: true });
  }, [applyTypedWords]);
  const printDialog = dialog.mounted ? (
    <SeparateSuspense>
      <PrintDialog onOpenChange={(open) => setDialog((shown) => ({ ...shown, open }))} open={dialog.open} />
    </SeparateSuspense>
  ) : null;
  return { openPrintDialog, printDialog };
}
