import { useEffect, useState, type ReactNode } from 'react';
import type { GeneralImageCollectionItemSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { COLLECTION_REVIEW_COPY as COPY } from './collectionReviewCopy';

export interface CollectionReviewDisplay {
  readonly png: Blob;
  readonly width: number;
  readonly height: number;
  readonly before: Readonly<{ x: number; y: number; width: number; height: number }> | null;
  readonly after: Readonly<{ x: number; y: number; width: number; height: number }>;
}
function Tile({ display, mode, name }: Readonly<{ display: CollectionReviewDisplay; mode: 'before' | 'after'; name: string }>) {
  const [resource, setResource] = useState<Readonly<{ blob: Blob; url: string }> | null>(null);
  useEffect(() => {
    const url = URL.createObjectURL(display.png);
    setResource({ blob: display.png, url });
    return () => URL.revokeObjectURL(url);
  }, [display.png]);
  const rect = mode === 'before' ? display.before : display.after;
  return <figure className="grid min-h-24 place-items-center rounded border border-border bg-input p-2">
    {rect && resource?.blob === display.png ? <svg viewBox={`${rect.x} ${rect.y} ${rect.width} ${rect.height}`} role="img" aria-label={COPY.previewLabel(mode, name)} className="h-24 w-full"><image href={resource.url} width={display.width} height={display.height} /></svg> : <p className="text-secondary">{COPY.legacy}</p>}
  </figure>;
}
/** Display descriptors contain only checked small previews and never full-size result authority. */
export function CollectionReviewGrid({ items, previews, mode, renderDetails }: Readonly<{
  items: readonly GeneralImageCollectionItemSnapshot[];
  previews: ReadonlyMap<string, CollectionReviewDisplay>;
  mode: 'before' | 'after';
  renderDetails: (item: GeneralImageCollectionItemSnapshot) => ReactNode;
}>) {
  return <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{items.slice(0, 25).map(item => <li key={item.memberId} className="grid content-start gap-2 rounded border border-border p-2">
    {previews.has(item.memberId) ? <Tile display={previews.get(item.memberId)!} mode={mode} name={item.name} /> : <p className="grid min-h-24 place-items-center rounded border border-border bg-input p-2 text-secondary">{COPY.unavailable}</p>}
    {renderDetails(item)}
  </li>)}</ul>;
}
