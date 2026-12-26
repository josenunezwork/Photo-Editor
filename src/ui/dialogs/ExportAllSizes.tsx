import { Suspense, type ComponentProps } from 'react';

import { retryableLazy } from '@/lib/platform/retryableLazy';
import { useSizeNews } from '@/lib/shell/anotherSizeState';

import { rememberExportRun } from './lastExportFiles';

const Button = retryableLazy(async () => ({ default: (await import('@/ui/canvas/another-size-lazy/ExportAllSizesButton')).ExportAllSizesButton }));

/** The seat beside Export. The button came with the list of the open sizes, so nobody waits for it. */
export function ExportAllSizes(props: Omit<ComponentProps<typeof Button>, 'remember'>) {
  return useSizeNews((state) => state.open.length > 1) ? <Suspense fallback={null}><Button {...props} remember={rememberExportRun} /></Suspense> : null;
}
