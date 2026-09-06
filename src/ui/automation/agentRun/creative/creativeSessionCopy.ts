import type {
  CreativeRefusalCodeV1,
  CreativeSessionPhaseV1,
  CreativeSessionViewV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';

export const CREATIVE_SESSION_COPY = Object.freeze({
  title: 'Creative Session',
  initialLabel: 'What would you change?',
  initialPlaceholder: 'Make this feel like a summer evening',
  correctionLabel: 'What would you change next?',
  correctionPlaceholder: 'Less warmth here, keep the background',
  submitInitial: 'Show Me',
  submitCorrection: 'Show Correction',
  shortcut: '⌘/Ctrl + Enter to preview',
  keep: 'Keep',
  keepDetail: 'Keep applies the displayed edit to this photo.',
  less: 'Less Warmth',
  more: 'More Warmth',
  compare: 'Original Reference',
  returnToPreview: 'Return to Preview',
  cancel: 'Cancel',
  stop: 'Stop',
  pending: 'Waiting for the result…',
  staleDraft: 'This correction belongs to an earlier view. Your words are still here; return to that view or clear the field to start a new correction.',
  clearDraft: 'Clear Draft',
  regionHeading: 'Edit One Region',
  requestRegion: 'Mark a Region…',
  acceptRegion: 'Use This Region',
  removeRegion: 'Remove Region',
  regionNone: 'Mark an area when you want to adjust it separately.',
  regionCandidate: 'Review the marked area on the photo, then use it for your correction.',
  regionDrawing: 'Mark the area on the photo. Your correction will still be here when you finish.',
  regionAccepted: 'Corrections apply inside the accepted region.',
  regionAcceptedBoth: 'The accepted region and its background have separate treatments.',
  regionStale: 'This region no longer matches the photo. Mark it again before making a regional correction.',
});

export const CREATIVE_PHASE_COPY: Readonly<Record<CreativeSessionPhaseV1, string>> = Object.freeze({
  draft: 'Ask for a warm evening preview. Your photo stays unchanged until Keep.',
  computing: 'Preparing your preview…',
  'preview-ready': 'This is a preview. Tell me what to change, or keep it.',
  accepting: 'Keeping the displayed edit…',
  kept: 'Your edit was kept. You can undo it in History.',
  stale: 'The photo changed. Prepare a fresh preview before continuing.',
  stopped: 'Work stopped. Check the photo and History for any edit already kept.',
  'recovery-required': 'The edit could not be confirmed. Check the photo and History before continuing.',
});

export const CREATIVE_PRESERVATION_COPY: Readonly<Record<CreativeSessionViewV1['preservationStatus'], string | null>> = Object.freeze({
  'not-requested': null,
  pending: 'Checking the background against your chosen view…',
  proven: 'Background preservation checked against your chosen view. Soft edges blend the two treatments.',
  unverifiable: 'Background preservation could not be checked. This correction is not ready to keep.',
  failed: 'The background did not match the preservation check. This correction is not ready to keep.',
});

export const CREATIVE_WHOLE_PHOTO_CHECK_COPY: Readonly<Record<CreativeSessionViewV1['preservationStatus'], string | null>> = Object.freeze({
  'not-requested': null,
  pending: 'Checking the whole-photo preview…',
  proven: 'Whole-photo preview checked against the proposed edit.',
  unverifiable: 'The whole-photo preview could not be checked. It is not ready to keep.',
  failed: 'The whole-photo preview did not match the proposed edit. It is not ready to keep.',
});

export const CREATIVE_REGION_BLEND_CHECK_COPY: Readonly<Record<CreativeSessionViewV1['preservationStatus'], string | null>> = Object.freeze({
  'not-requested': null,
  pending: 'Checking both region treatments and their blend…',
  proven: 'Both region treatments and their blend were checked. Either region may change.',
  unverifiable: 'The two-region blend could not be checked. It is not ready to keep.',
  failed: 'The two-region blend did not match the proposed treatments. It is not ready to keep.',
});

export function creativeSessionProofCopy(view: Pick<CreativeSessionViewV1, 'proofKind' | 'preservationStatus'>): string | null {
  switch (view.proofKind) {
    case 'whole-photo-exact': return CREATIVE_WHOLE_PHOTO_CHECK_COPY[view.preservationStatus];
    case 'preserve-complement': return CREATIVE_PRESERVATION_COPY[view.preservationStatus];
    case 'two-region-composition': return CREATIVE_REGION_BLEND_CHECK_COPY[view.preservationStatus];
    case null: return null;
  }
}

export const CREATIVE_REFUSAL_COPY: Readonly<Record<CreativeRefusalCodeV1, string>> = Object.freeze({
  'invalid-input': 'That request could not be read. Your words are still here to revise.',
  'unsupported-intent': 'Try a warm evening preview, or less or more warmth in an accepted region. Use Agent Run for other requests.',
  'unsupported-target': 'This photo cannot use this preview. Continue in Agent Run or the editor.',
  'stale-document': 'The photo changed. Prepare a fresh preview.',
  'stale-reference': 'The chosen reference view is no longer available. Prepare a fresh preview.',
  'stale-region': 'The region no longer matches this photo. Mark it again.',
  'stale-candidate': 'That preview is no longer current. Prepare a fresh preview.',
  'ownership-changed': 'An edit changed outside this session. Prepare a fresh preview.',
  'preservation-failed': 'This preview did not pass its checks. Nothing further can be kept from it.',
  'preservation-unverifiable': 'This preview could not be checked. Prepare another preview.',
  'preview-mismatch': 'The displayed image no longer matches this edit. Prepare a fresh preview.',
  'capacity-refused': 'There is not enough room to prepare this preview. Try again after closing another document.',
  'photo-too-large': 'Creative Session supports photos up to 3 megapixels. Continue with this photo in Agent Run or the editor.',
  'atomic-commit-unavailable': 'This edit cannot be kept as one undoable change. Continue in the editor.',
  cancelled: 'Preview cancelled.',
  'already-consumed': 'This preview has already been handled. Check the current photo before continuing.',
  'commit-uncertain': 'The edit could not be confirmed. Check the photo and History before continuing.',
});

export const CREATIVE_CONTROL_CLASS = 'focus-ring min-h-11 min-w-11 rounded border border-border px-3 py-2 text-[12px] font-medium text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45';
export const CREATIVE_PRIMARY_CLASS = 'focus-ring min-h-11 min-w-11 rounded border border-action-border bg-action px-3 py-2 text-[12px] font-medium text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45';
