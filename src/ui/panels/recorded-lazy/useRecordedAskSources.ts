import { useEffect, useState } from 'react';

import {
  desktopCliProviderSourcesV1,
  RECORDED_WEB_SOURCE_PREFIX_V1,
  type DesktopCliSourceV1,
  type RecordedAskAiV1,
} from '@/lib/automation/recorded/recordedModelCompile';
import { getPlatformHost } from '@/lib/platform/host/platformHost';

/**
 * Dispatches a turn by source id prefix: `RECORDED_WEB_SOURCE_PREFIX_V1` goes only to `web`, and every other id goes
 * only to `desktop`. A missing adapter for the requested prefix fails closed with `unavailable` without touching the
 * other adapter. `cancel` goes only to the adapter running that `runId`.
 */
export function dispatchRecordedAskAiV1(
  desktop: RecordedAskAiV1 | null,
  web: RecordedAskAiV1 | null,
): RecordedAskAiV1 | null {
  if (desktop === null && web === null) return null;
  const inFlight = new Map<string, RecordedAskAiV1>();
  const run: RecordedAskAiV1['run'] = async (request) => {
    const target = request.id.startsWith(RECORDED_WEB_SOURCE_PREFIX_V1) ? web : desktop;
    if (target === null) return { ok: false, code: 'unavailable' };
    inFlight.set(request.runId, target);
    try {
      return await target.run(request);
    } finally {
      if (inFlight.get(request.runId) === target) inFlight.delete(request.runId);
    }
  };
  const cancel: RecordedAskAiV1['cancel'] = async (request) => {
    const target = inFlight.get(request.runId);
    if (!target) return { ok: true, value: null };
    return target.cancel(request);
  };
  return Object.freeze({ run, cancel });
}

/**
 * Who an Ask card can send to. On the desktop: the person's command-line tools and local models when any are set up.
 * On the web, or on desktop when no CLI or local model is available: the providers they stored their own key for,
 * through the existing browser send path (loaded only here, on demand) and dispatched strictly by id prefix. Listing
 * sends nothing; a turn is only sent after the card's Send mints its grant.
 */
export function useRecordedAskSourcesV1(): Readonly<{ sources: readonly DesktopCliSourceV1[] | null; ai: RecordedAskAiV1 | null }> {
  const hostAi = getPlatformHost().ai;
  const [state, setState] = useState<Readonly<{ sources: readonly DesktopCliSourceV1[] | null; ai: RecordedAskAiV1 | null }>>(
    () => ({ sources: null, ai: null }),
  );
  useEffect(() => {
    let live = true;
    setState((current) => (current.sources === null && current.ai === null ? current : { sources: null, ai: null }));
    void (async () => {
      const desktop = await desktopCliProviderSourcesV1(hostAi).catch(() => [] as readonly DesktopCliSourceV1[]);
      if (!live) return;
      if (desktop.length > 0) {
        setState({ sources: desktop, ai: hostAi });
        return;
      }
      try {
        const web = await import('@/lib/automation/provider/recordedBrowserProviderTurn');
        const webSources = Object.freeze((await web.recordedWebSourcesV1()).filter((source) =>
          source.id.startsWith(RECORDED_WEB_SOURCE_PREFIX_V1),
        ));
        if (!live) return;
        if (webSources.length === 0) {
          setState({ sources: [], ai: null });
          return;
        }
        const webAi = web.recordedWebAiV1();
        setState({
          sources: webSources,
          // Keep the browser-only adapter reference unchanged; on desktop wrap with prefix dispatch so non-web ids fail closed.
          ai: hostAi === null ? webAi : dispatchRecordedAskAiV1(null, webAi),
        });
      } catch {
        if (live) setState({ sources: [], ai: null });
      }
    })();
    return () => { live = false; };
  }, [hostAi]);
  return state;
}
