import { Suspense, type ComponentProps } from 'react';

import { retryableLazy } from '@/lib/platform/retryableLazy';
import { useEditorStore } from '@/state/editorStore';

import { rememberExportRun } from './lastExportFiles';

/** Export works without it, so a button that did not load is left out. */
const Button = retryableLazy(async () => ({
  default: await import('@/ui/canvas/another-size-lazy/ExportAllSizesButton').then((part) => part.ExportAllSizesButton, () => () => null),
}));

/** The seat beside Export of a picture that has other sizes. */
export function ExportAllSizes(props: Omit<ComponentProps<typeof Button>, 'remember'>) {
  return useEditorStore((state) => state.document?.sizeLink) ? <Suspense fallback={null}><Button {...props} remember={rememberExportRun} /></Suspense> : null;
}
