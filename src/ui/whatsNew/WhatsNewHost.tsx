import { useState } from 'react';

import { retryableSurface, SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';
import { WHATS_NEW_COPY } from '@/ui/layout/menuBar/whatsNewCopy';
import { useWhatsNewStore } from '@/ui/layout/menuBar/whatsNewStore';

const WhatsNewDialog = retryableSurface(async () => ({ default: (await import('./WhatsNewDialog')).WhatsNewDialog }), WHATS_NEW_COPY.title, 'dialog', { widthClass: 'w-[min(900px,calc(100vw-24px))]', rows: 10 });

/** What's New, loaded the first time it is opened, from Help, Search Commands or Start. */
export function WhatsNewHost() {
  const { open, setOpen } = useWhatsNewStore();
  const [isMounted, setMounted] = useState(open);
  if (open && !isMounted) setMounted(true);
  return isMounted ? <SeparateSuspense><WhatsNewDialog onOpenChange={setOpen} open={open} /></SeparateSuspense> : null;
}
