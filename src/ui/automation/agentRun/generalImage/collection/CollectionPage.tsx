import { useEffect, useState, type ReactNode } from 'react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { COLLECTION_COPY as COPY } from './collectionCopy';

const PAGE_SIZE = 25;

/** Pagination bounds mounted rows while descriptors remain separate from source and result pixels. */
export function CollectionPage<T>({ items, itemKey, renderItem, label }: Readonly<{
  items: readonly T[]; itemKey: (item: T) => string; renderItem: (item: T) => ReactNode; label: string;
}>) {
  const [requestedPage, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const page = Math.min(requestedPage, pages - 1);
  useEffect(() => { setPage(previous => Math.min(previous, pages - 1)); }, [pages]);
  return <section aria-label={label} className="grid gap-2">
    {!items.length ? <p className="p-6 text-center text-secondary">{COPY.empty}</p> : <ul className="grid gap-2">{items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(item => <li key={itemKey(item)} className="grid gap-1 rounded bg-panel-raised p-3">{renderItem(item)}</li>)}</ul>}
    {items.length > PAGE_SIZE ? <nav aria-label={label} className="flex flex-wrap items-center gap-2"><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={page === 0} onClick={() => setPage(page - 1)}>{COPY.previous}</button><span role="status" className="tabular-nums text-secondary">{COPY.page(page + 1, pages)}</span><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>{COPY.next}</button></nav> : null}
  </section>;
}
