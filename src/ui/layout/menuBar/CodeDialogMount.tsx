import { Suspense } from 'react';

import { useCodeDialogStore } from '@/ui/dialogs/codeDialogStore';

import { CodeDialog } from './lazyMenuBarDialogs';

/** One window for the Layer menu and for a double-click on a code; its code loads when it opens. */
export function CodeDialogMount({ hasDocument }: { readonly hasDocument: boolean }) {
  const { close, layerId, open } = useCodeDialogStore();
  return open && hasDocument ? <Suspense fallback={null}><CodeDialog layerId={layerId} onClose={close} /></Suspense> : null;
}
