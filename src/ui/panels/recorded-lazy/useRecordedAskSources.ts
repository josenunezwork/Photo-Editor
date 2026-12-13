import { useEffect, useState } from 'react';

import type { DesktopCliSourceV1 } from '@/lib/automation/provider/desktopCliProviderTurn';
import { desktopCliProviderSourcesV1 } from '@/lib/automation/provider/desktopCliProviderTurn';
import type { RecordedAskAiV1 } from '@/lib/automation/recorded/recordedModelCompile';
import { getPlatformHost } from '@/lib/platform/host/platformHost';

/**
 * Who an Ask card can send to. On the desktop: the person's command-line tools and local models. On the web: the
 * providers they stored their own key for, through the existing browser send path (loaded only here, on demand).
 * Listing sends nothing; a turn is only sent after the card's Send mints its grant.
 */
export function useRecordedAskSourcesV1(): Readonly<{ sources: readonly DesktopCliSourceV1[] | null; ai: RecordedAskAiV1 | null }> {
  const hostAi = getPlatformHost().ai;
  const [state, setState] = useState<Readonly<{ sources: readonly DesktopCliSourceV1[] | null; ai: RecordedAskAiV1 | null }>>(
    () => ({ sources: null, ai: hostAi }),
  );
  useEffect(() => {
    let live = true;
    void (async () => {
      const desktop = await desktopCliProviderSourcesV1(hostAi);
      if (desktop.length > 0 || hostAi !== null) {
        if (live) setState({ sources: desktop, ai: hostAi });
        return;
      }
      try {
        const web = await import('@/lib/automation/provider/recordedBrowserProviderTurn');
        const sources = await web.recordedWebSourcesV1();
        if (live) setState({ sources, ai: sources.length > 0 ? web.recordedWebAiV1() : null });
      } catch {
        if (live) setState({ sources: [], ai: null });
      }
    })();
    return () => { live = false; };
  }, [hostAi]);
  return state;
}
