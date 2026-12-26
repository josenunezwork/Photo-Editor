import { Suspense } from 'react';

import { useInpaintModelAsk } from '@/lib/shell/inpaintModelRequest';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

const InpaintModelAsk = retryableSurface(async () => ({
  default: (await import('./InpaintModelAsk')).InpaintModelAsk,
}), 'Fill model', 'corner', false);

/** Shows the fill model's one-time download question over the canvas. Nothing loads before the first question. */
export function InpaintModelSeat() {
  const ask = useInpaintModelAsk();
  return ask ? <Suspense fallback={null}><InpaintModelAsk ask={ask} /></Suspense> : null;
}
