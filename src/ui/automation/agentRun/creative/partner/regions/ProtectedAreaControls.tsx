import { useId, useState, useSyncExternalStore } from 'react';
import type { CreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerProtectionControlsV1, CreativePartnerProtectionUnavailableV1, CreativePartnerProtectionViewV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { PROTECTED_AREA_COPY as COPY } from './protectionCopy';

const CONTROL = 'btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium leading-4 text-primary hover:bg-button-fill-hover';
const PRIMARY = 'btn btn-solid focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-action-border bg-action px-3 text-[12px] font-medium leading-4 text-on-action hover:bg-action-hover';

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

export type ProtectionAnnouncementV1 = 'released' | 'updated' | null;

/** What the block has to keep between views to tell a transition from a redraw. */
export interface ProtectionAnnouncementStateV1 {
  /** The appearance last actually held, or null when no protection was in force. */
  readonly held: string | null;
  readonly announcement: ProtectionAnnouncementV1;
}

/**
 * The identity of the appearance a protection names. A protection that points at a
 * different kept photo is a different reference, which is exactly the advance CP1 §9
 * will not let happen without the person's own decision — so it is also exactly what
 * the block has to announce once it has happened.
 */
function protectedAppearanceKeyV1(view: CreativePartnerProtectionViewV1): string | null {
  const held = view.held;
  return held === null ? null
    : [held.regionId, held.branchId, held.graphDigest, held.referenceFrameId ?? ''].join('|');
}

/**
 * The transition the next view represents, given the appearance that was last held.
 *
 * The canvas host ends a protection in two ways and neither of them is a separate
 * event: `release()` after **Release Protection**, and `dropProtection()` from the
 * host's own `invalidate()` when native Undo or a changed source removes the
 * appearance the protection named (root finding R84; ledger decision 4 of 2026-09-07
 * keeps that behaviour and requires the release to stay announced). Both reach this
 * block as one notification on `controls.subscribe` with nothing held, so both are
 * announced by the same rule rather than by guessing at a cause.
 *
 * Two states with nothing held are NOT releases. Accepting a newer appearance frees
 * the old reference before freezing the new one, so the freeze in between is reported
 * with `working` set; and a freeze that is refused restores the previous reference
 * and reports its own `failure`. Announcing either as "protection released" would be
 * the block telling the person their constraint is gone while it is still in force.
 */
export function protectionAnnouncementV1(state: ProtectionAnnouncementStateV1,
  view: CreativePartnerProtectionViewV1): ProtectionAnnouncementStateV1 {
  const key = protectedAppearanceKeyV1(view);
  if (key !== null) {
    // A protection newly held clears whatever the last transition said; the reference
    // moving under a protection already held is the accepted update.
    if (state.held === null) return { held: key, announcement: null };
    return state.held === key ? { held: key, announcement: state.announcement } : { held: key, announcement: 'updated' };
  }
  if (state.held === null || view.working || view.failure !== null) return state;
  return { held: null, announcement: 'released' };
}

function protectionAnnouncementCopyV1(announcement: ProtectionAnnouncementV1): string {
  return announcement === 'released' ? COPY.released : announcement === 'updated' ? COPY.updated : '';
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
  // Transitions are derived from the views this block is given, during the render that
  // receives them: an effect would announce a frame late, and a ref would not survive
  // the double render React runs in development.
  const [seen, setSeen] = useState(view);
  const [state, setState] = useState<ProtectionAnnouncementStateV1>(
    () => protectionAnnouncementV1({ held: null, announcement: null }, view));
  if (seen !== view) {
    setSeen(view);
    setState(protectionAnnouncementV1(state, view));
  }
  // A release that also took the reviewed area with it is still a release. The block
  // goes quiet for an assignment that never had an area, never for one that just lost
  // the constraint it was holding.
  if (!view.held && view.unavailable === 'no-area' && state.announcement === null) return null;
  const blocked = view.unavailable !== null && !view.held;
  return <section aria-labelledby={`${id}-title`} data-ask-protected-area="true" aria-busy={view.working}
    className="grid gap-2 rounded bg-panel-raised p-3">
    <h3 id={`${id}-title`} className="text-[13px] font-medium text-primary">{COPY.title}</h3>
    {/* One live region, always present, so a transition is a change of text rather than
        an inserted region a screen reader may never speak. It states what happened and
        moves nothing: focus stays exactly where the person left it. */}
    <p role="status" data-ask-protection-announcement="true"
      className="text-[12px] leading-5 text-primary empty:hidden">{protectionAnnouncementCopyV1(state.announcement)}</p>
    {view.held ? <>
      <p className="text-[12px] leading-5 text-primary" data-ask-protection-caption="true">{COPY.caption}</p>
      <img src={view.held.thumbnailUrl} alt={COPY.referenceAlt} data-ask-protection-reference="true"
        width={view.held.thumbnailWidth} height={view.held.thumbnailHeight}
        className="max-h-32 w-fit rounded-[6px] bg-input object-contain" />
      <p role="status" className="text-[12px] leading-5 text-secondary">{COPY.frozen}</p>
      <p className="text-[11px] leading-4 text-secondary">{COPY.supportUnknown}</p>
    </> : <p className="text-[12px] leading-5 text-secondary">{COPY.protectMeaning}</p>}
    {view.pending ? <div className="grid gap-2 rounded-[6px] bg-panel p-2.5">
      <p className="text-[12px] leading-5 text-primary">{COPY.updatePrompt}</p>
      <img src={view.pending.thumbnailUrl} alt={COPY.updateAlt} data-ask-protection-proposed="true"
        width={view.pending.thumbnailWidth} height={view.pending.thumbnailHeight}
        className="max-h-32 w-fit rounded-[6px] bg-input object-contain" />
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
