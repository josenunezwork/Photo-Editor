import { countNoun, countText } from '@/lib/shell/copyFormat';
import type { ProjectMethodNeedCheckGroupKind } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import type { ProjectHoldGlyphFamily } from '@/ui/projects/projectHoldGlyphs';

/** Canonical hold reason key shared with `AskProjectArrival` and Review's check groups. */
export type NeedYouReasonKind = ProjectMethodNeedCheckGroupKind;

export interface NeedYouReasonCopy {
  /** Plain-English group heading, strictly at most four words. */
  readonly label: string;
  /** Shared 12 px hold glyph family from `projectHoldGlyphs.tsx`. */
  readonly glyph: ProjectHoldGlyphFamily;
}

/**
 * Every held-photo reason as a short plain-English heading (at most four words) paired with its shared hold glyph.
 * Exhaustive over `NeedYouReasonKind`, so every reason `AskProjectArrival` recognises has a matching group header.
 */
export const NEED_YOU_REASON_COPY: Readonly<Record<NeedYouReasonKind, NeedYouReasonCopy>> = {
  'busy-background': { label: 'Busy background', glyph: 'outline' },
  'outline-uncertain': { label: 'Product unclear', glyph: 'outline' },
  'ragged-edge': { label: 'Ragged edge', glyph: 'outline' },
  'no-product-found': { label: 'No product found', glyph: 'outline' },
  'multiple-products': { label: 'Several products', glyph: 'several' },
  'words-and-pictures': { label: 'Words and pictures', glyph: 'text' },
  'overlay-text': { label: 'Text over product', glyph: 'text' },
  'possible-overlay-text': { label: 'Possible text over product', glyph: 'text' },
  'margin-text': { label: 'Text beside product', glyph: 'text' },
  'edge-text-or-marks': { label: 'Text at photo edge', glyph: 'text' },
  'adjacent-text-or-marks': { label: 'Marks beside product', glyph: 'text' },
  'low-contrast': { label: 'Blends in', glyph: 'outline' },
  'person-or-animal': { label: 'Person or animal', glyph: 'person' },
  'would-enlarge': { label: 'Too small', glyph: 'size' },
  'cropped-at-edge': { label: 'Touches the edge', glyph: 'edge' },
  'framing-check': { label: 'Framing is off', glyph: 'edge' },
  'background-check': { label: 'Old background shows', glyph: 'light' },
  'tone-check': { label: 'Detail could clip', glyph: 'light' },
  'output-size-check': { label: 'Wrong size', glyph: 'size' },
  'logo-overlap': { label: 'Logo overlaps product', glyph: 'logo' },
  'logo-check': { label: 'Corner logo unclear', glyph: 'logo' },
  'source-changed': { label: 'Edited since the run', glyph: 'changed' },
  'not-processed': { label: 'Not reached yet', glyph: 'changed' },
  'source-unreadable': { label: 'Couldn’t prepare', glyph: 'changed' },
  uncertain: { label: 'Interrupted', glyph: 'changed' },
  'peer-busy': { label: 'Open in another tab', glyph: 'changed' },
  'storage-full': { label: 'No room left', glyph: 'changed' },
  'capability-held': { label: 'Stopped part-way', glyph: 'changed' },
  'other-check': { label: 'Needs a look', glyph: 'changed' },
};

/** Copy for the project grid's pinned "need you" section and its per-reason group headers. */
export const NEED_YOU_COPY = {
  heading: (count: number) => count === 1 ? '1 needs you' : `${countText(count)} need you`,
  /** The visible title of the panel of held photos, and the line beside it; the counted `heading` stays for screen readers. */
  title: 'Needs you',
  /** Over photos of a look run before the newest one, which keep their reasons and decisions. */
  titleEarlier: 'Still needs you from an earlier run',
  headingEarlier: (count: number) => `${count === 1 ? '1 needs you' : `${countText(count)} need you`} from an earlier run`,
  /** Left out when nothing is ready to keep; while a run holds the decisions, why they wait stands here instead. */
  titleHint: 'Decide these now or after you keep the ready ones.',
  fixWithAsk: 'Fix with Ask',
  /** Review's window of the same name, for photos held because the product was not found on its background. */
  showProduct: 'Show the Product…',
  showProductTitle: (count: number) => count === 1 ? 'Point at the product, and the look is applied to it' : `Point at the product in ${countNoun(count, 'photo')}, one after another`,
  /** A reason with several photos: the button opens only the first of them (the tooltip says how many). */
  fixFirstWithAsk: 'Fix First with Ask',
  fixWithAskTitle: (count: number) => `Opens the first of ${count} in Ask`,
  /** One photo is a decision about that photo, so it names it plainly; a group carries its count. */
  originals: (count: number) => count === 1 ? 'Use the Original' : `Use the Originals (${count})`,
  leaveOut: (count: number) => count === 1 ? 'Leave It Out' : `Leave Out (${count})`,
  fallbackReason: NEED_YOU_REASON_COPY['other-check'].label,
  busyRefusal: 'Wait for the last choice to finish',
  runningDecisionsRefusal: 'Finish or stop the run before deciding these',
  pausedDecisionsRefusal: 'Resume or cancel the paused run before deciding these',
  stoppedDecisionsRefusal: 'Resume or cancel the stopped run before deciding these',
  groupActionsLabel: (reasonLabel: string) => `Actions for ${reasonLabel}`,
  /** One reason's line: its label, then how many photos wait on it. */
  reasonLine: (reasonLabel: string, count: number) => `${reasonLabel} · ${count}`,
  /** The line for ready results the person took out of Keep themselves. */
  setAside: (count: number) => `You set aside · ${count}`,
  /** The set-aside line's name where no count belongs (its chevron, its buttons). */
  setAsideLabel: 'You set aside',
  putBack: 'Put Back',
  moreReasons: (count: number) => count === 1 ? '1 More Reason' : `${count} More Reasons`,
  showFewer: 'Show Fewer',
  /** The 12 px line under the "Couldn’t prepare" label, above its buttons: the cause, that nothing changed, and what to do. */
  sourceUnreadableNote: 'These photos could not be read on this device. They are unchanged. Add them to the project again, then run the look again.',
  showPhotos: (label: string) => `Show photos: ${label}`,
  hidePhotos: (label: string) => `Hide photos: ${label}`,
  moreThumbs: (count: number) => `+${count}`,
} as const;
