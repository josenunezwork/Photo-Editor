import { useId } from 'react';
import type { CreativeLocalReferenceV1, CreativeReferenceProvenanceV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { ReferenceProvenance } from './ReferenceProvenance';
import { CREATIVE_REFERENCE_COPY as copy } from './referenceCopy';

/** Controlled selection only. The host owns decoding, preview URLs and Save. */
export function ReferenceTray({ reference, provenance, previewUrl, available = true, busy = false, purpose, guidance, status, onSelect, onRemove, onSave }: {
  readonly reference: CreativeLocalReferenceV1 | null;
  readonly provenance: CreativeReferenceProvenanceV1 | null;
  readonly previewUrl: string | null;
  readonly available?: boolean;
  readonly busy?: boolean;
  readonly purpose?: string;
  readonly guidance?: string;
  readonly status?: string;
  readonly onSelect: (file: File) => void;
  readonly onRemove: () => void;
  readonly onSave?: () => void;
}) {
  const labelId = useId();
  const inputId = useId();
  const descriptionId = useId();
  const purposeId = purpose === undefined ? undefined : descriptionId + '-purpose';
  const guidanceId = guidance === undefined ? undefined : descriptionId + '-guidance';
  const statusId = status === undefined ? undefined : descriptionId + '-status';
  const describedBy = [purposeId, guidanceId, statusId].filter(Boolean).join(' ') || undefined;
  return <section aria-labelledby={labelId} className="space-y-2 rounded border border-border bg-panel p-3">
    <h3 id={labelId} className="text-[13px] font-semibold leading-5 text-primary">{copy.heading}</h3>
    {reference === null ? <p id={purposeId} className="text-[12px] leading-4 text-secondary">{purpose ?? copy.empty}</p> : <>
      {available && previewUrl ? <img src={previewUrl} alt={copy.previewAlt} className="max-h-40 max-w-full rounded object-contain" /> : null}
      <p id={purposeId} className="text-[12px] leading-4 text-secondary">{purpose ?? copy.sessionOnly}</p>
    </>}
    {provenance ? <ReferenceProvenance provenance={provenance} available={available} /> : null}
    {guidance !== undefined ? <p id={guidanceId} className="text-[12px] leading-4 text-secondary">{guidance}</p> : null}
    {status !== undefined ? <p id={statusId} role="status" className="text-[12px] leading-4 text-secondary">{status}</p> : null}
    <label htmlFor={inputId} className="block text-[12px] leading-4 text-secondary">{reference ? copy.replace : copy.choose}</label>
    <input id={inputId} aria-describedby={describedBy} type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
      className="focus-ring min-h-7 [@media(pointer:coarse)]:min-h-11 max-w-full text-[12px] leading-4 text-primary"
      onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) onSelect(file);
      }} />
    {reference ? <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} onClick={onRemove} className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] leading-4 font-medium text-primary hover:bg-button-fill-hover">{copy.remove}</button>
      {onSave ? <button type="button" disabled={busy || !available} onClick={onSave} className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] leading-4 font-medium text-primary hover:bg-button-fill-hover">{copy.save}</button> : null}
    </div> : null}
  </section>;
}
