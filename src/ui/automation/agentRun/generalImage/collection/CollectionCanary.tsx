import { useEffect, useState } from 'react';
import type { GeneralImageCollectionCanaryPreviewToken, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { isCollectionSampleSettled } from './collectionSampleUi';
import { CollectionBlobImage } from './CollectionBlobImage';
import { COLLECTION_COPY as COPY } from './collectionCopy';

/** The expert canary remains an explicit taste checkpoint over current checked source and result bytes. */
export function CollectionCanary({ snapshot, store, busy, onContinue }: Readonly<{
  snapshot: GeneralImageCollectionSnapshot; store: GeneralImageCollectionStorePort; busy: boolean;
  onContinue: (preview: GeneralImageCollectionCanaryPreviewToken) => Promise<void>;
}>) {
  const [loaded, setLoaded] = useState<Readonly<{ snapshot: GeneralImageCollectionSnapshot; name: string; preview: GeneralImageCollectionCanaryPreviewToken }> | null>(null);
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  const memberId = snapshot.parentReceipt?.canaryMemberId;
  const member = snapshot.manifest.members.find(item => item.memberId === memberId);
  const preview = loaded?.snapshot === snapshot ? loaded.preview : null;
  const usable = isCollectionSampleSettled(snapshot) && preview && (snapshot.manifest.method.definition.schema !== 'general-image-method-v3' || preview.overlay !== null);
  useEffect(() => {
    let cancelled = false;
    setLoaded(null); setError(false);
    if (!member || !isCollectionSampleSettled(snapshot)) return;
    void (async () => {
      const [item] = await store.readPage({ fence: snapshot.fence, offset: member.index, limit: 1 });
      if (item?.memberId !== member.memberId) throw new Error('stale');
      const next = await store.readCanary({ fence: snapshot.fence, memberId: item.memberId, expectedRevision: item.revision });
      if (!next || !await store.isCanaryCurrent(next)) throw new Error('stale');
      if (!cancelled) setLoaded({ snapshot, name: item.name, preview: next });
    })().catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [member, snapshot, store]);
  async function proceed() {
    if (!usable || !preview || busy || pending || error) return;
    setPending(true);
    try {
      if (!await store.isCanaryCurrent(preview)) { setError(true); return; }
      await onContinue(preview);
    } catch { setError(true); }
    finally { setPending(false); }
  }
  return <section aria-label={COPY.canary} className="grid gap-2 rounded border border-border p-2"><h4 className="font-medium">{COPY.canary}</h4>{loaded?.snapshot === snapshot ? <p className="break-words">{loaded.name}</p> : null}<p className="text-secondary">{COPY.canaryMeaning}</p>
    {error || preview && !usable ? <p role="status">{COPY.previewUnavailable}</p> : preview ? <div className="grid gap-2 sm:grid-cols-2"><figure><figcaption>{COPY.original}</figcaption><CollectionBlobImage blob={preview.source} alt={COPY.original} /></figure>{preview.overlay ? <figure><figcaption>{COPY.support}</figcaption><CollectionBlobImage blob={preview.overlay} alt={COPY.support} /></figure> : null}<figure><figcaption>{COPY.result}</figcaption><CollectionBlobImage blob={preview.result} alt={COPY.result} /></figure></div> : <p role="status">{COPY.loading}</p>}
    <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit aria-disabled:cursor-not-allowed aria-disabled:opacity-50`} disabled={!usable} aria-disabled={busy || pending || error || undefined} onClick={() => void proceed()}>{COPY.continue}</button>
  </section>;
}
