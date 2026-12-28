import { useEffect, useRef, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

import { graphicsCaughtUp } from './graphicsCaughtUp';

/** Reuse the bounded paging preview at idle; a retired document never publishes into the next tab. */
export function useDocumentTabPreview(rendererRef: RefObject<Compositor | null>, document: Document | null,
  tabId: string, busy: boolean, editIsActive: () => boolean) {
  const resourceBridge = useEditorStore((state) => state.resourceBridge);
  const seenBridgeRef = useRef(resourceBridge !== null);
  if (resourceBridge !== null) seenBridgeRef.current = true;
  useEffect(() => {
    if (!document || busy || isTransientRenderRevision(document.revision) || (seenBridgeRef.current && !resourceBridge)) return;
    let cancelled = false;
    let idle: number | undefined;
    let timer: number;
    const revision = document.revision;
    const current = () => !cancelled && useEditorStore.getState().document === document
      && document.revision === revision
      && useDocumentTabsStore.getState().activeTabId === tabId
      && !useDocumentTabsStore.getState().busy && !editIsActive();
    const capture = async () => {
      if (!current()) {
        if (!cancelled) timer = window.setTimeout(schedule, 350);
        return;
      }
      try {
        await awaitPendingFullResolutionUpgrade(document.id);
        const { captureDocumentTabPreview } = await import('./documentTabPaging');
        const renderer = rendererRef.current;
        await graphicsCaughtUp(renderer);
        if (!renderer || !current()) {
          if (!cancelled) timer = window.setTimeout(schedule, 350);
          return;
        }
        const preview = await captureDocumentTabPreview(renderer, document, current);
        if (!current()) {
          if (!cancelled) timer = window.setTimeout(schedule, 350);
          return;
        }
        const state = useDocumentTabsStore.getState();
        state.publish(state.tabs.map(tab => tab.id === tabId ? { ...tab, preview, previewRevision: revision } : tab));
      } catch {
        // Display-only encoding cannot interrupt editing or document paging.
      }
    };
    const schedule = () => {
      if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(() => { void capture(); }, { timeout: 1_000 });
      else void capture();
    };
    timer = window.setTimeout(schedule, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, [busy, document, editIsActive, rendererRef, resourceBridge, tabId]);
}
