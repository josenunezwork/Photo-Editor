import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { heldRenderRevision, isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { ScopeSource } from '@/lib/shell/scopes';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

import { afterPhotoDrawn } from './afterPhotoDrawn';

/** A live read costing more than this shows as a stutter; after two in one drag the rest waits for the release. */
const LIVE_READ_LIMIT_MS = 12;
const LIVE_SLOW_READS = 2;
/** Live reads take at most about a fifth of the page's time. */
const LIVE_REST_PER_READ = 4;

export interface CompositeSample {
  source: ScopeSource;
  /** Read in the middle of a drag; the release reads again. */
  live: boolean;
}

/**
 * A small picture of the photo as shown, read again after every edit and, while the photo is cheap to read, during a
 * drag. `undefined` until the first read, `null` when there is nothing to measure.
 */
export function useCompositeSample(maxEdge: number): CompositeSample | null | undefined {
  const bridge = useEditorStore((state) => state.resourceBridge);
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const revision = useEditorStore((state) => (state.document ? heldRenderRevision(state.document.revision) : null));
  // A replacement can keep the id and revision (a reopened document), so the epoch is part of the owner.
  const documentEpoch = useEditorStore((state) => state.documentReplacementEpoch);
  const [sample, setSample] = useState<CompositeSample | null | undefined>(undefined);
  const sampledOwner = useRef<{ bridge: LayerResourceBridge; slowReads: number } | null>(null);

  useLayoutEffect(() => () => {
    sampledOwner.current = null;
    setSample(undefined);
  }, [bridge, documentEpoch, documentId]);

  useEffect(() => {
    if (!bridge || !documentId) return undefined;
    const ownerIsCurrent = () => {
      const current = useEditorStore.getState();
      return current.document?.id === documentId && current.documentReplacementEpoch === documentEpoch
        && current.resourceBridge === bridge;
    };
    const read = (live: boolean) => {
      const started = performance.now();
      const source = bridge.captureCompositeSample(maxEdge);
      const cost = performance.now() - started;
      if (!ownerIsCurrent()) return cost;
      sampledOwner.current = { bridge, slowReads: live ? (sampledOwner.current?.slowReads ?? 0) + (cost > LIVE_READ_LIMIT_MS ? 1 : 0) : 0 };
      setSample(source && source.width > 0 && source.height > 0 ? { source, live } : null);
      return cost;
    };

    if (revision === null || !isTransientRenderRevision(revision) || sampledOwner.current?.bridge !== bridge) {
      const controller = new AbortController();
      const stop = afterPhotoDrawn(bridge, () => {
        if (controller.signal.aborted || !ownerIsCurrent()) return;
        if (bridge.captureCompositeSampleAsync) {
          void bridge.captureCompositeSampleAsync(maxEdge, controller.signal).then((source) => {
            if (controller.signal.aborted || !ownerIsCurrent()) return;
            sampledOwner.current = { bridge, slowReads: 0 };
            setSample(source && source.width > 0 && source.height > 0 ? { source, live: false } : null);
          }, () => {
            if (controller.signal.aborted || !ownerIsCurrent()) return;
            setSample(null);
          });
        } else {
          read(false);
        }
      });
      return () => {
        controller.abort();
        stop();
      };
    }

    // Mid-drag. A document that moved on while the GPU finished would be rendered again just for this read, so the read
    // waits for a frame that is still the one on screen.
    let cancelRead: (() => void) | null = null;
    let rest: number | undefined;
    let sampled: object | null = null;
    const next = () => {
      const shown = useEditorStore.getState().document;
      if (cancelRead || rest !== undefined || (sampledOwner.current?.slowReads ?? 0) >= LIVE_SLOW_READS || !shown || shown === sampled) return;
      cancelRead = afterPhotoDrawn(bridge, () => {
        cancelRead = null;
        if (!ownerIsCurrent()) return;
        if (useEditorStore.getState().document === shown) {
          sampled = shown;
          rest = window.setTimeout(() => { rest = undefined; next(); }, read(true) * LIVE_REST_PER_READ);
        } else next();
      });
    };
    const unsubscribe = useEditorStore.subscribe(next);
    next();
    return () => {
      unsubscribe();
      window.clearTimeout(rest);
      cancelRead?.();
    };
  }, [bridge, documentEpoch, documentId, maxEdge, revision]);

  return sample;
}
