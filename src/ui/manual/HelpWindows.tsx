import { useState } from 'react';

import { retryableSurface, SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';
import { useManualStore } from '@/ui/layout/menuBar/manualStore';
import { WhatsNewHost } from '@/ui/whatsNew/WhatsNewHost';

const ManualDialog = retryableSurface(async () => ({ default: (await import('./ManualDialog')).ManualDialog }), 'Manual', 'dialog', { widthClass: 'w-[min(980px,calc(100vw-24px))]', rows: 12 });

/** The windows of the Help menu, each loaded the first time it is opened. */
export function HelpWindows() {
  const { open, setOpen } = useManualStore();
  const [isMounted, setMounted] = useState(open);
  if (open && !isMounted) setMounted(true);
  return <><WhatsNewHost />{isMounted ? <SeparateSuspense><ManualDialog onOpenChange={setOpen} open={open} /></SeparateSuspense> : null}</>;
}
