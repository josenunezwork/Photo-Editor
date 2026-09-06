import { useId } from 'react';
import type { CreativeLocalReferenceV1, CreativeReferenceProvenanceV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { ReferenceProvenance } from './ReferenceProvenance';
import { CREATIVE_REFERENCE_COPY as copy } from './referenceCopy';

/** Controlled selection only. The host owns decoding, preview URLs and Save. */
export function ReferenceTray({ reference, provenance, previewUrl, available = true, busy = false, onSelect, onRemove, onSave }: {
  readonly reference: CreativeLocalReferenceV1 | null;
  readonly provenance: CreativeReferenceProvenanceV1 | null;
  readonly previewUrl: string | null;
  readonly available?: boolean;
  readonly busy?: boolean;
  readonly onSelect: (file: File) => void;
  readonly onRemove: () => void;
  readonly onSave?: () => void;
}) {
  const labelId = useId();
  const inputId = useId();
  return <section aria-labelledby={labelId} className="space-y-2 rounded border border-border bg-panel p-3">
    <h3 id={labelId} className="text-sm text-primary">{copy.heading}</h3>
    {reference === null ? <p className="text-xs text-secondary">{copy.empty}</p> : <>
      {available && previewUrl ? <img src={previewUrl} alt={copy.previewAlt} className="max-h-40 max-w-full rounded object-contain" /> : null}
      <p className="text-xs text-secondary">{copy.sessionOnly}</p>
    </>}
    {provenance ? <ReferenceProvenance provenance={provenance} available={available} /> : null}
    <label htmlFor={inputId} className="block text-xs text-secondary">{reference ? copy.replace : copy.choose}</label>
    <input id={inputId} type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
      className="focus-ring min-h-11 max-w-full text-xs text-primary"
      onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) onSelect(file);
      }} />
    {reference ? <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} onClick={onRemove} className="focus-ring min-h-11 rounded border border-control px-3 text-xs text-primary hover:bg-hover disabled:opacity-50">{copy.remove}</button>
      {onSave ? <button type="button" disabled={busy || !available} onClick={onSave} className="focus-ring min-h-11 rounded border border-control px-3 text-xs text-primary hover:bg-hover disabled:opacity-50">{copy.save}</button> : null}
    </div> : null}
  </section>;
}
