import { useEffect, useRef, useState } from 'react';
import type { CreativeMemoryProjectionV1, CreativeProjectExampleV1, CreativeTypedCandidateV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CREATIVE_REFERENCE_COPY as copy } from './referenceCopy';
import { exactTimeText } from '@/lib/shell/timeFormat';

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
  const [deleted, setDeleted] = useState<Readonly<{ id: string; index: number }> | null>(null);
  const actionRefs = useRef<Readonly<Record<string, HTMLButtonElement | null>>>({});
  useEffect(() => {
    if (deleted === null || local.some(example => example.id === deleted.id) || busy) return;
    const next = local[Math.min(deleted.index, Math.max(local.length - 1, 0))];
    if (next) actionRefs.current[next.id]?.focus();
    else headingRef.current?.focus();
    setDeleted(null);
  }, [busy, deleted, local]);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  return <section aria-label={copy.memoryHeading} className="space-y-2 rounded border border-border bg-panel p-3">
    <h3 ref={headingRef} tabIndex={-1} className="text-[13px] font-semibold leading-5 text-primary">{copy.memoryHeading}</h3>
    {local.length === 0 ? <p className="text-[12px] leading-4 text-secondary">{copy.memoryEmpty}</p> : null}
    {local.map((example, index) => {
      const treatment = recordedTreatment(example.treatment);
      const identity = copy.savedExample(index + 1, exactTimeText(example.createdAt), treatment);
      return <article key={example.id} className="space-y-2 rounded border border-border p-2" aria-label={identity}>
      {previewUrls[example.id] ? <img src={previewUrls[example.id]} alt={identity} className="max-h-32 max-w-full rounded object-contain" /> : <p className="text-[12px] leading-4 text-secondary">{copy.unavailable}</p>}
      <p className="text-[12px] leading-4 text-secondary">{identity}</p>
      <p className="text-[12px] leading-4 text-secondary">{copy.reuseTemperature}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" ref={node => { actionRefs.current = { ...actionRefs.current, [example.id]: node }; }} disabled={busy || !previewUrls[example.id]} onClick={() => onUse(example.id)} className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] leading-4 font-medium text-primary hover:bg-button-fill-hover">{copy.useSavedExample(identity)}</button>
        <button type="button" disabled={busy} onClick={() => { setDeleted({ id: example.id, index }); onDelete(example.id); }} className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] leading-4 font-medium text-primary hover:bg-button-fill-hover">{copy.deleteSavedExample(identity)}</button>
      </div>
    </article>;
    })}
    {projection && projection.exampleIds.every((id) => local.some((example) => example.id === id) && Boolean(previewUrls[id])) ? <div className="text-[12px] leading-4 text-secondary">
      <p>{copy.support(projection.supportingSources)}</p><p>{copy.contradiction(projection.contradictingSources)}</p>
    </div> : null}
  </section>;
}

function recordedTreatment(treatment: CreativeTypedCandidateV1): string {
  switch (treatment.templateId) {
    case 'temperature-v1': return copy.recordedTemperature(treatment.temperaturePermille / 1000);
    case 'exposure-v1': return copy.recordedExposure(treatment.exposureMilliEv / 1000);
    case 'exposure-temperature-v1': return `${copy.recordedExposure(treatment.exposureMilliEv / 1000)} · ${copy.recordedTemperature(treatment.temperaturePermille / 1000)}`;
    case 'light-balance-v1': return copy.recordedLightBalance(treatment.balanceMillistops / 1000, treatment.liftMillistops / 1000);
    case 'warm-color': return copy.recordedWarmColor;
    case 'tonal-contrast': return copy.recordedTonalContrast;
    case 'soft-detail': return copy.recordedSoftDetail;
  }
}
