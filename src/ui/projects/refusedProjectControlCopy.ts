/**
 * Why a project control is refused, written once and read by BOTH its tooltip and its name.
 *
 * These icon buttons — five in the Projects panel, the rest in a project's detail pane —
 * each wrapped a `<button disabled>` in a `<Tooltip>`. A disabled native button dispatches no
 * pointer events and takes no focus, so Radix has no route to open that tooltip: the reason
 * was computed, handed to a surface that can never show it, and thrown away. Rule 12 in
 * `scripts/check-ui-contract.ts` now fails that shape, and this module is the other half.
 *
 * ONE constant per reason, not two. Rule 12's exemption is satisfied when the name's
 * expression reads every identifier the tooltip's `content` expression reads — it compares
 * identifier sets, not prose — so a separate "sentence form" for the tooltip and "clause
 * form" for the name would keep the rule firing, and rightly: two strings drift. Each reason
 * below is phrased to read correctly in both positions, appended to a name after an em dash
 * and standing alone as a tooltip.
 */

/** A project operation is in flight, so its siblings are held until it settles. */
export const PROJECT_BUSY_REFUSAL = 'Unavailable while another action finishes';

/** Said inside an open confirmation when that work began after it opened: nothing was removed, and the dialog stays. */
export const PROJECT_CHANGE_STILL_FINISHING = 'Another change to this project is still finishing. Try again in a moment.';

/** The reference points at a file this device cannot open. */
export const PROJECT_PLACEHOLDER_REFUSAL = 'Unavailable because this file lives on another device';

/** Adding the current document needs a current document. */
export const PROJECT_NO_ACTIVE_DOCUMENT_REFUSAL = 'Unavailable until a document is open';

/** Exporting every document needs at least one. */
export const PROJECT_NO_DOCUMENTS_REFUSAL = 'Unavailable because this project has no documents yet';

/** Exporting goes through the editor's canvas actions, which arrive once the editor has opened. */
export const PROJECT_EDITOR_NOT_READY_REFUSAL = 'Unavailable until the editor finishes opening';

/**
 * The control's accessible name, with the reason appended when it is refused.
 *
 * `null` means the control is live, so an enabled control's name is byte-identical to what it
 * was before this module existed.
 */
export function refusedProjectControlName(name: string, reason: string | null): string {
  return reason === null ? name : name + ' — ' + reason;
}
