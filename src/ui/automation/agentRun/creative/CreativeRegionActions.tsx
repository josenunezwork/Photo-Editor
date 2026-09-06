import { useId } from 'react';
import type { CreativeActionIdV1, CreativeSessionViewV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CREATIVE_CONTROL_CLASS, CREATIVE_PRESERVATION_COPY, CREATIVE_REFUSAL_COPY, CREATIVE_SESSION_COPY as COPY } from './creativeSessionCopy';

export interface CreativeRegionActionsProps {
  readonly view: CreativeSessionViewV1;
  readonly disabled: boolean;
  readonly showAction?: boolean;
  readonly onAction: (action: Extract<CreativeActionIdV1, 'request-region' | 'accept-region' | 'remove-region'>) => void;
}

/** Region acceptance is an explicit gesture; a visible outline supplies no authority. */
export function CreativeRegionActions({ view, disabled, onAction, showAction = true }: CreativeRegionActionsProps) {
  const id = useId();
  if (!view.displayedBinding) return null;
  const description = {
    none: COPY.regionNone,
    candidate: COPY.regionCandidate,
    accepted: COPY.regionAccepted,
    stale: COPY.regionStale,
  }[view.regionStatus];
  const preservation = CREATIVE_PRESERVATION_COPY[view.preservationStatus];
  const action = view.regionStatus === 'candidate' ? 'accept-region' : view.regionStatus === 'accepted' ? 'remove-region' : 'request-region';
  const label = action === 'accept-region' ? COPY.acceptRegion : action === 'remove-region' ? COPY.removeRegion : COPY.requestRegion;
  const reason = view.actions[action].reason;
  return (
    <section aria-labelledby={id} className="grid gap-2 rounded border border-border bg-panel p-3">
      <h3 id={id} className="text-[12px] font-medium text-primary">{COPY.regionHeading}</h3>
      <p className="text-[12px] leading-5 text-secondary">{description}</p>
      {preservation ? <p data-preservation={view.preservationStatus} className="text-[12px] leading-5 text-secondary">{preservation}</p> : null}
      {showAction || view.regionStatus === 'accepted' ? <button type="button" className={CREATIVE_CONTROL_CLASS} aria-describedby={reason ? `${id}-reason` : undefined} disabled={disabled || !view.actions[action].enabled} onClick={() => onAction(action)}>{label}</button> : null}
      {reason ? <p id={`${id}-reason`} className="text-[12px] leading-5 text-secondary">{CREATIVE_REFUSAL_COPY[reason]}</p> : null}
    </section>
  );
}
