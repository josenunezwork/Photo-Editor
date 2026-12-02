import { countNoun } from '@/lib/shell/copyFormat';
import type { Doubt } from './layerProgramTypes';

/** User-facing plain-language copy for the LayerProgram flow and Ask intent/doubt panel. */
export const GENERAL_IMAGE_LAYER_PROGRAM_COPY = /*#__PURE__*/ Object.freeze({
  studioShadowBaseUnavailable: 'I couldn’t find a clear product base and a light backdrop for the shadow.',
  planTitle: 'What Ask is doing',
  verdictClean: 'Ready to keep',
  verdictLook: 'Have a look before keeping',
  protectedContentUnresolved: 'I couldn’t separate what you want to keep from the area to edit.',
  lookExplanation: 'An advisory check flagged something worth inspecting. Keep this draft as it is or choose a fix below.',
  repairDoubtAction: 'Try fixing this',
  /** A fix that puts in the next-best version this device already made and checked; each label says what differs. */
  alternativeFix: Object.freeze({
    texture: 'Try the version that copies nearby texture',
    smoothFill: 'Try the smooth-fill version',
    colourEdges: 'Try different edges for the new colour',
    shadow: 'Try the other shadow',
    other: 'Try the next-best version',
    description: 'Shows the next-best version already made and checked on this computer for this part of the photo.',
  }),
  verdictPartial: 'Best draft so far',
  verdictNoDraft: 'Couldn’t finish',
  verdictChecking: 'Checking the draft…',
  verdictDrafting: 'Making a draft…',
  doubtsHeading: 'Worth checking',
  intentDone: 'Done',
  intentChecking: 'Checking',
  intentDrafting: 'In progress',
  intentNeedsLook: 'Check',
  intentPending: 'Queued',
  intentCannotMeet: 'Couldn’t finish',
  groundingHeading: 'Which part did you mean?',
  groundingPrompt: (noun: string) => `More than one match was found for “${noun}”. Pick the one you meant.`,
  groundingPointPrompt: (noun: string) => `Point to the “${noun}” you meant in the photo.`,
  groundingPointReceived: 'Received the point you marked.',
  groundingMultipleMatches: (noun: string) => `I found several matches for “${noun}”.`,
  groundingPickOption: (pick: number, label: string) => `${pick}. ${label}`,
  groundingMissing: (noun: string) => `Couldn’t find “${noun}” in this photo, so that step was skipped.`,
  groundingColourMismatch: (colour: string) => `The measured surface colour differs from the requested ${colour}.`,
  groundingOutsideGrid: (rows: number, cols: number) => `The requested position or count is outside the measured ${rows} × ${cols} grid.`,
  groundingUnresolved: (noun: string) => `I couldn’t confirm which part matches “${noun}”. This edit was skipped.`,
  groundingCaptionLocation: 'Point to the caption so I can tell which text to remove.',
  planningStatus: 'Planning the edits…',
  rememberedEdit: 'Remembered edit',
  rememberedStepsSummary: 'These steps are grounded on the current photo.',
  rememberedStep: (step: number) => `Reuse edit step ${step} where it serves the current request.`,
  rememberedEditsCount: (count: number, standalone = false) =>
    `${countNoun(count, 'remembered edit')} ${standalone ? 'on this device' : 'for this project'}`,
  clearRememberedEdits: 'Clear remembered edits',
  groundingStatus: 'Finding the parts to edit…',
  groundingDraftLook: 'Check the newly selected area before keeping this draft.',
  renderingStatus: 'Rendering the draft…',
  cropCannotFit: 'The selected area and its margins won’t fit this aspect ratio. Allow padding with the backdrop or choose another crop.',
  cropTooLarge: 'The requested crop exceeds the supported canvas size.',
  reviewingStatus: 'Checking the draft…',
  repairingStatus: 'Refining the draft…',
  railCrossSectionUnavailable: 'I couldn’t match the moulding on both sides of the mark.',
  unresolvedRemovalDefect: 'The draft still shows a mark or seam that could not be removed safely.',
  markRemovalRepairRegressed: 'The repair left more of the removed mark visible than the current draft.',
  groundedMarkUnedited: 'A requested mark is unchanged.',
  backgroundAlpha: 'An opaque patch remains where the background should be transparent.',
  backgroundFlatFill: 'A solid rectangle covers part of the transparent background.',
  backgroundResidue: 'Some of the original background is still visible here.',
  partialDraftDetail: 'Some of the original detail may look different in this draft.',
  partialDraftResidue: 'You may still see a faint outline or an uneven patch where I made the edit.',
  partialDraftUnconfirmedArea: 'I couldn’t confirm where to make part of the edit.',
  partialDraftUnfinished: 'I couldn’t complete every part of the edit.',
  partialDraftRetained: 'This is the best draft I could make.',
  deadlineDraftRetained: 'The task time limit was reached. The selected draft is ready to keep.',
  stoppedDraftRetained: 'The task stopped. The previous draft is ready to keep.',
  cannotMeetSummary: (reason: string) => `Couldn’t complete part of the request: ${reason}`,
  draftReadyOnArrival: 'Draft ready to keep while the final check finishes.',
  keepPatchLayer: 'Image patch',
  keepPatchEraseLayer: 'Clear replaced pixels',
  referenceProductTone: 'Match product lighting',
  referenceBackdropTone: 'Match studio backdrop',
  referenceStudioLighting: 'Match studio lighting',
  referenceToneUnavailable: 'I couldn’t find a measurable lighting or backdrop adjustment between these photos.',
  referencePhotoRequired: 'Attach one studio photo to match its lighting and backdrop.',
  steeredStaleIgnored: 'Ignored an older check after your latest change.',
  doubtLocationCue: (index: number) => `Area ${index}`,
  steerHeading: 'Fine-tune',
  steerClearDoubtFocus: 'Hide area highlight',
});

export function layerProgramPartialDraftNote(
  doubts: readonly Doubt[],
  stop?: 'cannot-meet' | 'unconfirmed-area',
): string {
  const copy = GENERAL_IMAGE_LAYER_PROGRAM_COPY;
  const detail = doubts.some(doubt => doubt.primitive === 'protected-detail');
  const residue = doubts.some(doubt =>
    doubt.primitive === 'surface' || doubt.primitive === 'seam' || doubt.primitive === 'edit-effect',
  );
  const findings = [
    stop === 'unconfirmed-area' ? copy.partialDraftUnconfirmedArea : null,
    detail ? copy.partialDraftDetail : null,
    residue ? copy.partialDraftResidue : null,
  ].filter(Boolean);
  if (findings.length) return findings.join(' ');
  return stop === 'cannot-meet' || doubts.length ? copy.partialDraftUnfinished : copy.partialDraftRetained;
}
