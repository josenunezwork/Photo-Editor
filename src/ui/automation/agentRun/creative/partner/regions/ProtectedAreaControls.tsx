import { useId, useSyncExternalStore } from 'react';
import type { CreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerProtectionControlsV1, CreativePartnerProtectionUnavailableV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { PROTECTED_AREA_COPY as COPY } from './protectionCopy';

const CONTROL = 'focus-ring min-h-11 rounded border border-border bg-panel px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-50';
const PRIMARY = 'focus-ring min-h-11 rounded bg-action px-3 text-[12px] text-white disabled:opacity-50';

/** Each reason is stated in the person's terms; none of them implies work was removed. */
export function protectionUnavailableCopyV1(reason: CreativePartnerProtectionUnavailableV1): string {
  if (reason === 'not-admitted') return COPY.reasonNotAdmitted;
  if (reason === 'no-area') return COPY.reasonNoArea;
  if (reason === 'no-kept-appearance') return COPY.reasonNoKept;
  if (reason === 'busy') return COPY.reasonBusy;
  return COPY.reasonSourceChanged;
}

export function protectionFailureCopyV1(reason: CreativeAssignmentRefusalV1): string {
  return reason === 'capacity' ? COPY.reasonCapacity : COPY.reasonRefused;
}

/**
 * The ongoing protected appearance, on the product path (CP1 §9).
 *
 * The reference thumbnail is part of the caption, not decoration: a protection that
 * did not name the appearance it preserves would be exactly the silent advance the
 * contract forbids. An update therefore shows the proposed appearance beside the
 * current one and changes nothing until the person accepts it.
 */
export function ProtectedAreaControls({ controls }: Readonly<{ controls: CreativePartnerProtectionControlsV1 }>) {
  const view = useSyncExternalStore(controls.subscribe, controls.getView, controls.getView);
  const id = useId();
  if (!view.held && view.unavailable === 'no-area') return null;
  const blocked = view.unavailable !== null && !view.held;
  return <section aria-labelledby={`${id}-title`} data-ask-protected-area="true" aria-busy={view.working}
    className="grid gap-2 rounded border border-border bg-panel p-3">
    <h3 id={`${id}-title`} className="text-[13px] font-medium text-primary">{COPY.title}</h3>
    {view.held ? <>
      <p className="text-[12px] leading-5 text-primary" data-ask-protection-caption="true">{COPY.caption}</p>
      <img src={view.held.thumbnailUrl} alt={COPY.referenceAlt} data-ask-protection-reference="true"
        width={view.held.thumbnailWidth} height={view.held.thumbnailHeight}
        className="max-h-32 w-fit rounded border border-border object-contain" />
      <p role="status" className="text-[12px] leading-5 text-secondary">{COPY.frozen}</p>
      <p className="text-[11px] leading-4 text-secondary">{COPY.supportUnknown}</p>
    </> : <p className="text-[12px] leading-5 text-secondary">{COPY.protectMeaning}</p>}
    {view.pending ? <div className="grid gap-2 rounded border border-border p-2">
      <p className="text-[12px] leading-5 text-primary">{COPY.updatePrompt}</p>
      <img src={view.pending.thumbnailUrl} alt={COPY.updateAlt} data-ask-protection-proposed="true"
        width={view.pending.thumbnailWidth} height={view.pending.thumbnailHeight}
        className="max-h-32 w-fit rounded border border-border object-contain" />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={PRIMARY} onClick={() => { void controls.acceptUpdate(); }}>{COPY.updateAccept}</button>
        <button type="button" className={CONTROL} onClick={() => controls.cancelUpdate()}>{COPY.updateCancel}</button>
      </div>
    </div> : null}
    {blocked ? <div className="grid gap-1" id={`${id}-reason`}>
      <p role="status" className="text-[12px] leading-5 text-primary">{COPY.unavailableTitle}</p>
      <p className="text-[12px] leading-5 text-secondary">{protectionUnavailableCopyV1(view.unavailable!)}</p>
      <p className="text-[12px] leading-5 text-secondary">{COPY.nothingDeleted}</p>
      <p className="text-[12px] leading-5 text-secondary">{COPY.optionsTitle}</p>
      <ul className="grid list-disc gap-1 pl-5 text-[12px] leading-5 text-secondary">
        <li>{COPY.optionRevise}</li><li>{COPY.optionRemove}</li><li>{COPY.optionFinish}</li>
      </ul>
    </div> : null}
    {view.failure ? <div className="grid gap-1">
      <p role="status" className="text-[12px] leading-5 text-primary">{protectionFailureCopyV1(view.failure)}</p>
      <p className="text-[12px] leading-5 text-secondary">{COPY.nothingDeleted}</p>
      <ul className="grid list-disc gap-1 pl-5 text-[12px] leading-5 text-secondary">
        <li>{COPY.optionRevise}</li><li>{COPY.optionRemove}</li><li>{COPY.optionFinish}</li>
      </ul>
    </div> : null}
    {view.working ? <p role="status" className="text-[12px] leading-5 text-secondary">{COPY.working}</p> : null}
    <div className="flex flex-wrap gap-2">
      {view.held ? <>
        {view.canUpdate ? <button type="button" className={CONTROL} disabled={view.working || view.pending !== null}
          onClick={() => { void controls.proposeUpdate(); }}>{COPY.update}</button> : null}
        <button type="button" className={CONTROL} disabled={view.working} onClick={() => controls.release()}>{COPY.chipRemove}</button>
      </> : <button type="button" className={PRIMARY} disabled={view.working || blocked}
        aria-describedby={blocked ? `${id}-reason` : undefined} onClick={() => { void controls.protect(); }}>{COPY.protect}</button>}
    </div>
  </section>;
}
