import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { GeneralImageCollectionItemSnapshot, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import type { CollectionSourceRegistry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import type { CollectionIndividualSourceRequest, OpenCollectionIndividualSourceResult } from '@/lib/automation/generalImage/collection/collectionIndividualEditTypes';
import { issueCollectionIndividualSourceRequest, releaseCollectionIndividualSourceRequest } from '@/lib/automation/generalImage/collection/collectionIndividualEditSource';
import { sameCollectionUiContext } from './collectionCurrentness';
import { COLLECTION_INDIVIDUAL_COPY as COPY } from './collectionIndividualCopy';
export type CollectionIndividualReady = Extract<OpenCollectionIndividualSourceResult, { status: 'ready' }>;

/** The selected saved row supplies context; private source issuance supplies the original pixels. */
export function useCollectionIndividual(input: Readonly<{
  snapshot: GeneralImageCollectionSnapshot | null; store: GeneralImageCollectionStorePort; registry: CollectionSourceRegistry;
  inactive: boolean; unavailable: boolean; historyRefreshToken: number; actions?: CanvasActions | null;
  pairingAddress: string; onEditIndividually?: (seed: CollectionIndividualReady, address: string) => void; onNotice: (text: string) => void;
}>) {
  const latest = useRef(input); latest.current = input;
  const mounted = useRef(true); const generation = useRef(0); const signal = useRef<AbortController | null>(null);
  const request = useRef<CollectionIndividualSourceRequest | null>(null); const settled = useRef(false);
  const [selected, setSelected] = useState<Readonly<{ snapshot: GeneralImageCollectionSnapshot; item: GeneralImageCollectionItemSnapshot }> | null>(null);
  const selection = useRef(selected); selection.current = selected;
  const contextKey = input.snapshot ? [input.snapshot.manifestDigest, ...Object.values(input.snapshot.fence)].join(':') : '';
  const [opening, setOpening] = useState(false); const [sourceRequired, setSourceRequired] = useState(false);
  function invalidate() {
    generation.current += 1; signal.current?.abort(); signal.current = null;
    if (request.current) releaseCollectionIndividualSourceRequest(request.current);
    request.current = null; settled.current = false; setOpening(false); setSourceRequired(false); setSelected(null); selection.current = null;
  }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current += 1; signal.current?.abort(); if (request.current) releaseCollectionIndividualSourceRequest(request.current); }; }, []);
  useEffect(() => { generation.current += 1; signal.current?.abort(); if (request.current) releaseCollectionIndividualSourceRequest(request.current); request.current = null; settled.current = false; setSelected(null); selection.current = null; setOpening(false); setSourceRequired(false); }, [input.historyRefreshToken, contextKey]);
  useEffect(() => { if ((input.inactive && !settled.current) || input.unavailable) { signal.current?.abort(); if (request.current) releaseCollectionIndividualSourceRequest(request.current); request.current = null; setOpening(false); } }, [input.inactive, input.unavailable]);
  async function open(item: GeneralImageCollectionItemSnapshot, original?: File) {
    const host = latest.current; const snapshot = host.snapshot;
    if (!snapshot || host.inactive || host.unavailable || opening || !['needs-repair', 'unresolved'].includes(item.executionState) || !host.actions?.openGeneralImageCollectionIndividualSource || !host.onEditIndividually) return;
    invalidate(); const chosen = { snapshot, item }; selection.current = chosen; setSelected(chosen);
    const revision = generation.current; const abort = new AbortController(); signal.current = abort; setOpening(true);
    const isCurrent = () => mounted.current && !abort.signal.aborted && generation.current === revision && selection.current === chosen && !latest.current.unavailable && (!latest.current.inactive || settled.current) && sameCollectionUiContext(latest.current.snapshot, snapshot);
    try {
      const issued = await issueCollectionIndividualSourceRequest({ store: host.store, snapshot, item, registry: host.registry, original, signal: abort.signal, isCurrent });
      if (!isCurrent()) { if (issued.status === 'ready') releaseCollectionIndividualSourceRequest(issued.request); return; }
      if (issued.status === 'ready') request.current = issued.request;
      if (issued.status === 'source-required') { setSourceRequired(true); return; }
      if (issued.status !== 'ready') { if (original) setSourceRequired(true); throw new Error('source-unavailable'); }
      const result = await host.actions.openGeneralImageCollectionIndividualSource(issued.request, abort.signal);
      if (!isCurrent()) return;
      if (result.status === 'ready') { settled.current = true; host.onEditIndividually(result, host.pairingAddress); }
      else { releaseCollectionIndividualSourceRequest(issued.request); request.current = null; host.onNotice(result.status === 'opened-without-capture' ? COPY.opened : COPY.failed); }
    } catch { if (isCurrent()) { if (request.current) releaseCollectionIndividualSourceRequest(request.current); request.current = null; if (original) setSourceRequired(true); host.onNotice(COPY.failed); } }
    finally { if (mounted.current && generation.current === revision) setOpening(false); }
  }
  function chooseOriginal(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
    if (!file || !selection.current || latest.current.inactive || latest.current.unavailable) return;
    void open(selection.current.item, file);
  }
  return { selected, opening, sourceRequired, open, chooseOriginal, invalidate, cancel: () => { if (latest.current.inactive) return; invalidate(); input.onNotice(COPY.cancelled); } };
}
