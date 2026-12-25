import { useEffect, useState } from 'react';

import { ArrowRight } from 'lucide-react';

import { useHasUnseenNews, useWhatsNewStore } from '@/ui/layout/menuBar/whatsNewStore';
import { BUTTON_GHOST } from '@/ui/primitives/buttonStyles';

/** One line on Start after an update, gone once What's New was opened. Only then are the entries loaded for it. */
export function WhatsNewLine() {
  const hasNews = useHasUnseenNews();
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    if (!hasNews) return;
    let isHere = true;
    void import('./whatsNewTable')
      .then(({ whatsNewLine }) => { if (isHere) setLine(whatsNewLine(useWhatsNewStore.getState().seenDay)); })
      .catch(() => undefined);
    return () => { isHere = false; };
  }, [hasNews]);
  return hasNews && line ? (
    <button className={`${BUTTON_GHOST} mo-reveal`} data-whats-new-line="true" onClick={() => useWhatsNewStore.getState().setOpen(true)} type="button">
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />{line}<ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
    </button>
  ) : null;
}
