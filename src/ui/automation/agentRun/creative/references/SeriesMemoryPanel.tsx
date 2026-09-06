import type { CreativeMemoryProjectionV1, CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CREATIVE_REFERENCE_COPY as copy } from './referenceCopy';

/** Project-scoped controlled view. A successful store response supplies saved examples. */
export function SeriesMemoryPanel({ projectId, examples, projection, previewUrls, busy = false, onUse, onDelete }: {
  readonly projectId: string;
  readonly examples: readonly CreativeProjectExampleV1[];
  readonly projection: CreativeMemoryProjectionV1 | null;
  readonly previewUrls: Readonly<Record<string, string>>;
  readonly busy?: boolean;
  readonly onUse: (id: string) => void;
  readonly onDelete: (id: string) => void;
}) {
  const local = examples.filter((example) => example.projectId === projectId);
  return <section aria-label={copy.memoryHeading} className="space-y-2 rounded border border-border bg-panel p-3">
    <h3 className="text-sm text-primary">{copy.memoryHeading}</h3>
    {local.length === 0 ? <p className="text-xs text-secondary">{copy.memoryEmpty}</p> : null}
    {local.map((example, index) => <article key={example.id} className="space-y-2 rounded border border-border p-2" aria-label={copy.example(index + 1)}>
      {previewUrls[example.id] ? <img src={previewUrls[example.id]} alt={copy.example(index + 1)} className="max-h-32 max-w-full rounded object-contain" /> : <p className="text-xs text-secondary">{copy.unavailable}</p>}
      <p className="text-xs text-secondary">{copy.saved}</p>
      <p className="text-xs text-secondary">{copy.reuseTemperature}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !previewUrls[example.id]} onClick={() => onUse(example.id)} className="focus-ring min-h-11 rounded border border-control px-3 text-xs text-primary hover:bg-hover disabled:opacity-50">{copy.useExample}</button>
        <button type="button" disabled={busy} onClick={() => onDelete(example.id)} className="focus-ring min-h-11 rounded border border-control px-3 text-xs text-primary hover:bg-hover disabled:opacity-50">{copy.deleteExample}</button>
      </div>
    </article>)}
    {projection && projection.exampleIds.every((id) => local.some((example) => example.id === id) && Boolean(previewUrls[id])) ? <div className="text-xs text-secondary">
      <p>{copy.support(projection.supportingSources)}</p><p>{copy.contradiction(projection.contradictingSources)}</p>
    </div> : null}
  </section>;
}
