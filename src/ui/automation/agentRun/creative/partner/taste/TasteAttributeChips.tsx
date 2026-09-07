import type { TasteAttributeProvenanceV1 } from '@/lib/automation/agent/creativePartner/taste/tasteAttributeBorrow';
import { TASTE_BUTTON, TASTE_COPY as copy } from './tasteCopy';

export function TasteAttributeChips({ attributes, offers = [], disabled = false, onInspect, onRemove, onBorrow }: {
  readonly attributes: readonly Readonly<{ provenance: TasteAttributeProvenanceV1; label: string; available: boolean }>[];
  readonly disabled?: boolean;
  readonly onInspect: (sourceBranchId: string) => void;
  readonly onRemove: (property: TasteAttributeProvenanceV1['property']) => void;
  readonly offers?: readonly Readonly<{ sourceBranchId: string; label: string; properties: readonly TasteAttributeProvenanceV1['property'][] }>[];
  readonly onBorrow?: (sourceBranchId: string, property: TasteAttributeProvenanceV1['property']) => void;
}) {
  return <section className="grid gap-2" aria-label={copy.attributes}>
    <p className="text-[12px] text-secondary">{copy.attributeDetail}</p>
    {onBorrow && <div className="flex flex-wrap gap-2">{offers.map(offer => offer.properties.map(property =>
      <button key={`${offer.sourceBranchId}:${property}`} type="button" className={TASTE_BUTTON} disabled={disabled}
        onClick={() => onBorrow(offer.sourceBranchId, property)}>{copy.borrow(property, offer.label)}</button>))}</div>}
    {attributes.map(({ provenance, label, available }) => <div key={provenance.property} className="flex flex-wrap items-center gap-2 rounded border border-border p-2">
      <span className="text-[12px] text-primary">{copy.attribution(provenance.property, label)}</span>
      <button type="button" className={TASTE_BUTTON} disabled={disabled || !available} aria-label={copy.source(label)} onClick={() => onInspect(provenance.sourceBranchId)}>{copy.inspect}</button>
      <button type="button" className={TASTE_BUTTON} disabled={disabled} aria-label={copy.removeAttribute(copy.attribution(provenance.property, label))} onClick={() => onRemove(provenance.property)}>{copy.remove}</button>
      {!available && <p className="text-[11px] text-secondary">{copy.sourceUnavailable}</p>}
    </div>)}
  </section>;
}
