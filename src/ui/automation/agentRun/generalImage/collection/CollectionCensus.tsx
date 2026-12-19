import { CollectionPage } from './CollectionPage';
import { COLLECTION_COPY as COPY } from './collectionCopy';

export interface CollectionCensusRow {
  readonly itemId: string;
  readonly name: string;
  readonly status: keyof typeof COPY.intake;
  readonly reason: string | null;
}

export function CollectionCensus({ rows, checked, total }: Readonly<{ rows: readonly CollectionCensusRow[]; checked: number; total: number }>) {
  return <section aria-label={COPY.census} className="grid gap-2">
    <h4 className="font-medium">{COPY.census}</h4><p role="status" className="tabular-nums text-secondary">{COPY.progress(checked, total)}</p>
    <CollectionPage items={rows} itemKey={row => row.itemId} label={COPY.census} renderItem={row => <><p className="break-words text-primary">{row.name}</p><p className="text-secondary">{COPY.intake[row.status]}</p>{row.reason ? <p className="whitespace-pre-wrap break-words text-secondary">{row.reason}</p> : null}</>} />
  </section>;
}
