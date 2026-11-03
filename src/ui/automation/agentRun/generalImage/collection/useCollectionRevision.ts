import { useEffect, useRef, useState } from 'react';
import type { CollectionEdition, CollectionEditionSlot, CollectionEditionSubsetLink, CollectionEditionTaskLink } from '@/lib/automation/generalImage/collection/collectionEditionTypes';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { createCollectionEditionStore } from '@/lib/automation/generalImage/collection/collectionEditionPersistence';
import { bootstrapCollectionEdition } from '@/lib/automation/generalImage/collection/collectionEditionBootstrap';
import { sealCollectionEdition } from '@/lib/automation/generalImage/collection/collectionEditionProtocol';
import { createCollectionEditionDeliveryActions, type CollectionEditionDeliverySummary } from '@/lib/automation/generalImage/collection/collectionEditionDeliveryActions';
import { acquireCollectionRevisionArtifact, issueCollectionRevisionSourceRequest, releaseCollectionRevisionSourceRequest } from '@/lib/automation/generalImage/collection/collectionRevisionSource';
import type { CollectionRevisionSourceRequest } from '@/lib/automation/generalImage/collection/collectionRevisionSourceTypes';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { GeneralImageCollectionRevisionHandoffCallback } from '../generalImageCollectionHandoff';
import { createCollectionFilesystem } from '@/lib/automation/generalImage/collection/collectionFilesystem';
import { sameCollectionUiContext } from './collectionCurrentness';
import { COLLECTION_EDITION_COPY as COPY } from './collectionEditionCopy';

/** Reading inert editions does not grant repair or delivery; every action captures its own current selection. */
export function useCollectionRevision(input: Readonly<{
  snapshot: GeneralImageCollectionSnapshot | null; collections: GeneralImageCollectionStorePort;
  inactive: boolean; unavailable: boolean; historyRefreshToken: number;
  actions?: CanvasActions | null; pairingAddress: string; onReviseVersion?: GeneralImageCollectionRevisionHandoffCallback; onNotice: (text: string) => void;
}>) {
  const latest = useRef(input); latest.current = input;
  const attachment = useRef<{ digest: string; memberId: string; file: File } | null>(null);
  const attached = (edition: CollectionEdition, memberId: string) => attachment.current?.digest === edition.contentDigest && attachment.current.memberId === memberId ? attachment.current.file : undefined;
  const [store] = useState(() => createCollectionEditionStore());
  const [delivery] = useState(() => createCollectionEditionDeliveryActions({ filesystem: createCollectionFilesystem(typeof window === 'undefined' ? undefined : window), store, resolveArtifact: async (edition, slot, control) => { const lease = await acquireCollectionRevisionArtifact({ editionStore: store, collectionStore: latest.current.collections, edition, memberId: slot.memberId, reattached: attached(edition, slot.memberId), ...control }); return lease ? { png: lease.pngBlob, isCurrent: () => lease.validateCurrent(), release: () => lease.release() } : null; } }));
  const [editions, setEditions] = useState<readonly CollectionEdition[]>([]);
  const [edition, setEdition] = useState<CollectionEdition | null>(null);
  const chosen = useRef(edition); chosen.current = edition;
  const [taskLinks, setTaskLinks] = useState<readonly CollectionEditionTaskLink[]>([]);
  const [subsetLinks, setSubsetLinks] = useState<readonly CollectionEditionSubsetLink[]>([]);
  const [sourceRequired, setSourceRequired] = useState<CollectionEditionSlot | null>(null);
  const sourceRequest = useRef<CollectionRevisionSourceRequest | null>(null); const parked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<CollectionEditionDeliverySummary | null>(null);
  const [destinationAccess, setDestinationAccess] = useState<'unsupported' | 'missing' | PermissionState | null>(null);
  const [destinationReady, setDestinationReady] = useState(false);
  const mounted = useRef(true), generation = useRef(0), pending = useRef<AbortController | null>(null);
  const contextKey = input.snapshot ? [input.snapshot.manifestDigest, ...Object.values(input.snapshot.fence)].join(':') : '';
  function invalidate() { parked.current = false; if (sourceRequest.current) releaseCollectionRevisionSourceRequest(sourceRequest.current); sourceRequest.current = null; setSourceRequired(null); generation.current += 1; pending.current?.abort(); pending.current = null; delivery.revoke(); setDestinationReady(false); setBusy(false); }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current += 1; pending.current?.abort(); if (sourceRequest.current) releaseCollectionRevisionSourceRequest(sourceRequest.current); attachment.current = null; delivery.revoke(); }; }, [delivery]);
  useEffect(() => {
    attachment.current = null; invalidate(); chosen.current = null; setEdition(null); setEditions([]); setOutcome(null); setTaskLinks([]); setSubsetLinks([]);
    let cancelled = false; const snapshot = latest.current.snapshot;
    if (snapshot) void store.list(snapshot.fence).then(rows => { if (!cancelled) { setEditions(rows); const last = rows.at(-1) ?? null; chosen.current = last; setEdition(last); } }, () => { if (!cancelled) latest.current.onNotice(COPY.failed); });
    return () => { cancelled = true; };
  }, [contextKey, store]);
  useEffect(() => { if (input.inactive && !parked.current || input.unavailable) invalidate(); }, [input.inactive, input.unavailable]);
  useEffect(() => {
    let cancelled = false; setDestinationAccess(null); setDestinationReady(false); delivery.revoke(); setTaskLinks([]); setSubsetLinks([]);
    if (edition) {
      void Promise.all([store.readTaskLinks(edition), store.readSubsetLinks(edition)]).then(([tasks, subsets]) => { if (!cancelled) { setTaskLinks(tasks); setSubsetLinks(subsets); } }, () => { if (!cancelled) latest.current.onNotice(COPY.failed); });
      if (edition.state === 'frozen' && !input.inactive) void delivery.inspectDestination(edition).then(access => { if (!cancelled) setDestinationAccess(access); }, () => { if (!cancelled) latest.current.onNotice(COPY.failed); });
    }
    return () => { cancelled = true; };
  }, [edition, input.inactive, input.historyRefreshToken, store, delivery]);
  function select(value: CollectionEdition) {
    if (latest.current.inactive || latest.current.unavailable || pending.current) return;
    attachment.current = null; invalidate(); chosen.current = value; setEdition(value); setOutcome(null);
  }
  async function refresh(value: CollectionEdition, isCurrent: () => boolean) {
    const rows = await store.list(value.fence);
    if (!isCurrent()) return;
    setEditions(rows); chosen.current = value; setEdition(value);
  }
  function begin() {
    if (!mounted.current || latest.current.inactive || latest.current.unavailable || pending.current || !latest.current.snapshot) return null;
    const snapshot = latest.current.snapshot, selected = chosen.current;
    const abort = new AbortController(), epoch = ++generation.current; pending.current = abort; setBusy(true);
    const isCurrent = () => mounted.current && generation.current === epoch && !abort.signal.aborted && (!latest.current.inactive || parked.current) && !latest.current.unavailable && sameCollectionUiContext(latest.current.snapshot, snapshot) && chosen.current === selected;
    return { snapshot, selected, signal: abort.signal, isCurrent, finish: () => { if (pending.current === abort) { pending.current = null; if (mounted.current) setBusy(false); } } };
  }
  async function create() {
    const op = begin(); if (!op) return;
    try { const result = await bootstrapCollectionEdition({ store: latest.current.collections, editions: store, snapshot: op.snapshot, signal: op.signal, isCurrent: op.isCurrent }); if (!op.isCurrent()) return; if (result.kind !== 'created') throw new Error('edition-unavailable'); await refresh(result.edition, op.isCurrent); latest.current.onNotice(COPY.draftCreated); }
    catch { if (op.isCurrent()) latest.current.onNotice(COPY.failed); } finally { op.finish(); }
  }
  async function freeze() {
    const op = begin(); if (!op) return;
    try {
      if (!op.selected || op.selected.state !== 'draft' || !await store.isCurrent(op.selected) || !op.isCurrent()) return;
      const { contentDigest: _digest, ...draft } = op.selected;
      const frozen = await sealCollectionEdition({ ...draft, revision: draft.revision + 1, state: 'frozen' });
      if (!op.isCurrent()) return;
      const saved = await store.commit({ edition: frozen, expected: { revision: op.selected.revision, contentDigest: op.selected.contentDigest }, stillAuthorized: op.isCurrent });
      await refresh(saved, op.isCurrent); latest.current.onNotice(COPY.frozen);
    } catch { if (op.isCurrent()) latest.current.onNotice(COPY.failed); } finally { op.finish(); }
  }
  async function deliver(action: 'chooseDestination' | 'renewDestination' | 'exportEdition' | 'reconcileEdition') {
    const op = begin(); if (!op) return;
    try {
      if (!op.selected || op.selected.state !== 'frozen') return;
      const result = await delivery[action](op.selected, { signal: op.signal, isCurrent: op.isCurrent });
      if (!op.isCurrent()) return;
      if ('status' in result) setOutcome(result);
      else { setDestinationReady(true); setDestinationAccess('granted'); }
    } catch { if (op.isCurrent()) latest.current.onNotice(COPY.failed); } finally { op.finish(); }
  }
  async function repair(slot: CollectionEditionSlot, reattached?: File) {
    const host = latest.current;
    if (!host.actions?.openGeneralImageCollectionRevisionSource || !host.onReviseVersion || !slot.artifact) return;
    const op = begin(); if (!op) return;
    try {
      if (!op.selected || op.selected.state !== 'frozen') return;
      const issued = await issueCollectionRevisionSourceRequest({ editionStore: store, collectionStore: host.collections, edition: op.selected, memberId: slot.memberId, reattached: reattached ?? attached(op.selected, slot.memberId), signal: op.signal, isCurrent: op.isCurrent });
      if (!op.isCurrent()) { if (issued.status === 'ready') releaseCollectionRevisionSourceRequest(issued.request); return; }
      if (issued.status === 'source-required') { setSourceRequired(slot); return; }
      if (issued.status !== 'ready') throw new Error('edition-source-unavailable');
      sourceRequest.current = issued.request;
      const opened = await host.actions.openGeneralImageCollectionRevisionSource(issued.request, op.signal);
      if (!op.isCurrent()) return;
      if (opened.status !== 'ready') { host.onNotice(opened.status === 'opened-without-capture' ? COPY.opened : COPY.failed); return; }
      setSourceRequired(null); parked.current = true;
      host.onReviseVersion(opened, host.pairingAddress, store, result => { if (op.isCurrent()) void refresh(result.edition, op.isCurrent).then(() => { if (mounted.current) host.onNotice(COPY.replacementAdded); }); });
    } catch { if (op.isCurrent()) host.onNotice(COPY.failed); }
    finally { if (!parked.current && sourceRequest.current) { releaseCollectionRevisionSourceRequest(sourceRequest.current); sourceRequest.current = null; } op.finish(); }
  }
  async function acquire(edition: CollectionEdition, memberId: string, control: Readonly<{ signal?: AbortSignal; isCurrent: () => boolean }>) {
    const lease = await acquireCollectionRevisionArtifact({ editionStore: store, collectionStore: latest.current.collections, edition, memberId, reattached: attached(edition, memberId), ...control });
    if (!lease) throw new Error('edition-source-required');
    return lease;
  }
  function attach(slot: CollectionEditionSlot, file: File) { if (latest.current.inactive || latest.current.unavailable || pending.current || !chosen.current) return; attachment.current = { digest: chosen.current.contentDigest, memberId: slot.memberId, file }; latest.current.onNotice(COPY.attachmentPending); }
  function stop() { if (latest.current.inactive) return; invalidate(); latest.current.onNotice(COPY.stopped); }
  return { attach, acquire, repair, sourceRequired, store, editions, edition, taskLinks, subsetLinks, busy, outcome, destinationAccess, destinationReady, select, create, freeze, deliver, stop, invalidate, refresh, begin };
}
