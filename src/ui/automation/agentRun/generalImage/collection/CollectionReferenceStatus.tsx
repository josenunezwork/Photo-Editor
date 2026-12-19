import { useEffect, useState, type ChangeEvent } from 'react';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import type { GeneralImageCollectionReferenceIdentity } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { CollectionBlobImage } from './CollectionBlobImage';
import { sameCollectionUiContext } from './collectionCurrentness';
import { COLLECTION_REFERENCE_COPY as COPY } from './collectionReferenceCopy';

/** History previews come only from checked retained bytes, never from registration metadata. */
export function CollectionReferenceStatus({ snapshot, store, forceRefresh, disabled, canRestore, onFile, onAvailabilityChange }: Readonly<{
  snapshot: GeneralImageCollectionSnapshot; store: GeneralImageCollectionStorePort; forceRefresh: boolean;
  disabled: boolean; canRestore: boolean; onFile: (event: ChangeEvent<HTMLInputElement>) => void;
  onAvailabilityChange: (available: boolean) => void;
}>) {
  const [loaded, setLoaded] = useState<Readonly<{ snapshot: GeneralImageCollectionSnapshot; revision: number; forceRefresh: boolean; identity: GeneralImageCollectionReferenceIdentity; thumbnail: Blob }> | null>(null);
  const [failed, setFailed] = useState(false);
  const policy = snapshot.manifest.sharedReference;
  const valid = loaded && sameCollectionUiContext(loaded.snapshot, snapshot) && loaded.revision === snapshot.reference?.revision && loaded.forceRefresh === forceRefresh && snapshot.reference?.state === 'ready' ? loaded : null;
  useEffect(() => {
    let cancelled = false;
    if (!policy) { setLoaded(null); setFailed(false); onAvailabilityChange(true); return; }
    const reference = snapshot.reference;
    if (!reference || reference.state !== 'ready') { setLoaded(null); setFailed(true); onAvailabilityChange(false); return; }
    if (loaded && sameCollectionUiContext(loaded.snapshot, snapshot) && loaded.revision === reference.revision && loaded.forceRefresh === forceRefresh) { onAvailabilityChange(true); return; }
    setFailed(false); onAvailabilityChange(false);
    void (async () => {
      const checked = await store.readReference({ fence: snapshot.fence, expectedRevision: reference.revision });
      if (!checked || !await store.isReferenceCurrent(checked)) throw new Error('stale');
      if (!cancelled) { setLoaded({ snapshot, revision: reference.revision, forceRefresh, identity: checked.identity, thumbnail: checked.thumbnail }); onAvailabilityChange(true); }
    })().catch(() => { if (!cancelled) { setFailed(true); onAvailabilityChange(false); } });
    return () => { cancelled = true; };
  }, [snapshot, policy, loaded, forceRefresh, store, onAvailabilityChange]);
  if (!policy) return null;
  return <section aria-label={COPY.title} className="grid gap-2 rounded bg-panel-raised p-3"><h4 className="font-medium">{COPY.title}</h4>
    {valid && !failed ? <><CollectionBlobImage blob={valid.thumbnail} alt={COPY.preview} /><p className="text-secondary">{COPY.dimensions(valid.identity.source.width, valid.identity.source.height)}</p><p className="text-secondary">{COPY.bindings(policy.bindings.map(binding => binding.name))}</p><details><summary className="focus-ring min-h-11 cursor-pointer rounded px-2 py-2 transition-colors duration-150 ease-pro hover:bg-button-fill">{COPY.digest}</summary><p className="break-all text-secondary">{valid.identity.canonicalPngDigest}</p></details></> : <p role="status">{failed ? COPY.missing : COPY.loading}</p>}
    {failed && canRestore ? <><p className="text-secondary">{COPY.restoreMeaning}</p><label className="grid gap-1">{COPY.restore}<input type="file" accept="image/png" disabled={disabled} onChange={onFile} /></label></> : null}
    {snapshot.manifest.method.definition.schema === 'general-image-method-v4' ? <p className="text-secondary">{COPY.sourcePreparation}</p> : null}<p className="text-secondary">{COPY.immutable}</p>
  </section>;
}
