import { Suspense } from 'react';

import { usePutBehindFinderAsk } from '@/lib/shell/putBehindRequest';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

const PutBehindFinderAsk = retryableSurface(async () => ({
  default: (await import('./PutBehindFinderAsk')).PutBehindFinderAsk,
}), 'Object finder', 'corner', false);

/** Shows the object finder's question where Put Behind found nothing. Nothing of it loads before the first question. */
export function PutBehindFinderSeat() {
  const ask = usePutBehindFinderAsk();
  return ask ? <Suspense fallback={null}><PutBehindFinderAsk ask={ask} /></Suspense> : null;
}
