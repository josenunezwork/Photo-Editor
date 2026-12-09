import type { CreativeRetainedDirectionV1, CreativeRetainedDirectionsEventV1, CreativeRetainedDirectionsStateV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CREATIVE_MAX_CANDIDATES_V1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CREATIVE_DIRECTION_LABELS as labels, CREATIVE_RETAINED_DIRECTION_COPY as copy } from './retainedDirectionCopy';

/** Host supplies actual screened directions and owns every resource/lineage event. */
export function RetainedDirectionDeck({ offers, state, previewReadyCandidateId, disabled = false, showingReference = false,
  onAudition, onEvent, onShowReference, onUseAsReference }: {
  readonly offers: readonly CreativeRetainedDirectionV1[];
  readonly state: CreativeRetainedDirectionsStateV1;
  readonly previewReadyCandidateId: string | null;
  readonly disabled?: boolean;
  readonly showingReference?: boolean;
  readonly onAudition: (direction: CreativeRetainedDirectionV1) => void;
  readonly onEvent: (event: CreativeRetainedDirectionsEventV1) => void;
  readonly onShowReference: () => void;
  readonly onUseAsReference: (direction: CreativeRetainedDirectionV1) => void;
}) {
  const admissible = (direction: CreativeRetainedDirectionV1) => direction.referenceCandidateId === state.referenceCandidateId
    && direction.candidateId !== state.referenceCandidateId && Object.prototype.hasOwnProperty.call(labels, direction.directionId);
  const retained = state.items.filter(admissible).slice(0, CREATIVE_MAX_CANDIDATES_V1);
  const eligible = offers.filter(admissible);
  const choices = eligible.filter((direction, index) =>
    eligible.findIndex(other => other.candidateId === direction.candidateId || other.directionId === direction.directionId) === index)
    .slice(0, CREATIVE_MAX_CANDIDATES_V1);
  const ready = [...choices, ...retained].find(direction => direction.candidateId === previewReadyCandidateId) ?? null;
  const button = 'focus-ring min-h-7 [@media(pointer:coarse)]:min-h-11 rounded border border-border px-3 py-1 text-left text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45';
  return <section aria-label={copy.title} className="space-y-3 rounded border border-border bg-panel p-3 text-[12px] text-primary">
    <h3 className="font-medium">{copy.title}</h3>
    <p className="text-secondary">{copy.scope}</p>
    <button type="button" className={button} disabled={disabled} aria-pressed={showingReference} onClick={() => { if (!disabled) onShowReference(); }}>{showingReference ? copy.returnToPreview : copy.reference}</button>
    <div className="flex flex-wrap gap-2">
      {choices.map(direction => <button key={direction.candidateId} type="button" className={button}
        aria-pressed={previewReadyCandidateId === direction.candidateId} disabled={disabled}
        onClick={() => { if (!disabled) onAudition(direction); }}>{labels[direction.directionId]}</button>)}
    </div>
    {choices.length === 0 && <p className="text-secondary">{copy.empty}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={disabled || !ready || retained.length >= CREATIVE_MAX_CANDIDATES_V1 || retained.some(item => item.candidateId === ready.candidateId)}
        onClick={() => { if (!disabled && ready && retained.length < CREATIVE_MAX_CANDIDATES_V1 && !retained.some(item => item.candidateId === ready.candidateId)) onEvent({ type: 'retain', direction: ready }); }}>{copy.retain}</button>
      <button type="button" className={button} disabled={disabled || !ready}
        onClick={() => { if (!disabled && ready) onUseAsReference(ready); }}>{copy.useReference}</button>
    </div>
    <p role="status" className="text-secondary">{retained.length >= CREATIVE_MAX_CANDIDATES_V1 ? copy.capacity : !ready ? copy.waiting : ''}</p>
    {retained.length > 0 && <div className="space-y-2">
      <h4 className="font-medium">{copy.retainedTitle}</h4>
      {retained.map(direction => <div key={direction.candidateId} className="flex flex-wrap gap-2">
        <button type="button" className={button} aria-label={copy.retainedName(labels[direction.directionId])} disabled={disabled}
          onClick={() => { if (!disabled) { onEvent({ type: 'select', candidateId: direction.candidateId }); onAudition(direction); } }}>{labels[direction.directionId]}</button>
        <button type="button" className={button} aria-label={copy.removeName(labels[direction.directionId])} disabled={disabled}
          onClick={() => { if (!disabled) onEvent({ type: 'remove', candidateId: direction.candidateId }); }}>{copy.remove}</button>
      </div>)}
    </div>}
  </section>;
}
