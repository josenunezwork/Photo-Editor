import { countNoun } from '@/lib/shell/copyFormat';
import type { Doubt } from './layerProgramTypes';

/** User-facing plain-language copy for the LayerProgram flow and Ask intent/doubt panel. */
export const GENERAL_IMAGE_LAYER_PROGRAM_COPY = /*#__PURE__*/ Object.freeze({
  protectNounGuidance: 'Keep protect find nouns short (at most 120 characters), concrete and positive. Name visible objects with no negation or “excluding” clauses. SAM cannot exclude.',
  protectGroundingRepairStatus: 'Looking again for what needs to stay unchanged…',
  protectGroundingRepairNote: (note: string, ids: readonly string[], limit: number, nounLimit: number): string => {
    const instruction = `Rephrase the missing protect find nouns as concrete visible objects (at most ${nounLimit} characters, no “excluding” or negation). Keep layer IDs, sources, where, protect structure, and query count, within and near. Reuse the query ID or supply a fresh ID.`;
    const queries = ` Missing protect IDs: ${ids.join(', ')}.`;
    const suffix = instruction + (instruction.length + queries.length < limit ? queries : '');
    return `${note.slice(0, Math.max(0, limit - suffix.length - 1))} ${suffix}`.trim();
  },
  studioShadowBaseUnavailable: 'I couldn’t find a clear product base on a plain backdrop bright enough to show the shadow.',
  planTitle: 'What Ask is doing',
  planTitleDone: 'What Ask did',
  verdictClean: 'Ready to keep',
  verdictLook: 'Have a look before keeping',
  protectedContentUnresolved: 'I couldn’t separate what you want to keep from the area to edit.',
  localPersonRemovalRefused: 'I can’t remove a person with a local fill because it would leave a flat silhouette.',
  localProductRemovalRefused: 'I can’t fill that area locally because it covers most of the product, which would erase it.',
  /** Names the route a refused cover takes: the `overlay-strokes` query, whose fill rebuilds from the product beside each stroke. */
  overlayStrokesRoute: 'For lettering or a graphic printed over the product, select only its strokes (an overlay-strokes area over it) so the fill rebuilds from the product beside them.',
  lookExplanation: 'An advisory check flagged something worth inspecting. Keep this draft as it is or choose a fix below.',
  repairDoubtAction: 'Try fixing this',
  /** A fix that puts in the next-best version this device already made and checked; each label says what differs. */
  alternativeFix: Object.freeze({
    texture: 'Try the version that copies nearby texture',
    smoothFill: 'Try the smooth-fill version',
    colourEdges: 'Try different edges for the new color',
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
  groundingColourMismatch: (colour: string) => `The measured surface color differs from the requested ${colour}.`,
  groundingOutsideGrid: (rows: number, cols: number) => `The requested position or count is outside the measured ${rows} × ${cols} grid.`,
  groundingUnresolved: (noun: string) => `I couldn’t confirm which part matches “${noun}”. This edit was skipped.`,
  groundingCaptionLocation: 'Point to the caption so I can tell which text to remove.',
  planningStatus: 'Planning the edits…',
  /** Sent to the planner once when its plan leaves out part of the request; never shown. */
  coverageRepairNote: (parts: readonly string[]): string =>
    `Your last plan left out: ${parts.map(part => `"${part}"`).join('; ')}. Return the whole plan again. Give each left-out part its own intent and layer or reframe, or list it in declined with the reason, and account for it in coverage.`,
  coverageRepairJournal: (parts: readonly string[]): string => `The plan left out ${parts.map(part => `“${part}”`).join(', ')}. Asking for it once more.`,
  rememberedEdit: 'Remembered edit',
  rememberedStepsSummary: 'These steps are grounded on the current photo.',
  rememberedStep: (step: number) => `Reuse edit step ${step} where it serves the current request.`,
  rememberedEditsCount: (count: number, standalone = false) =>
    `${countNoun(count, 'remembered edit')} ${standalone ? 'on this device' : 'for this project'}`,
  clearRememberedEdits: 'Clear remembered edits',
  groundingStatus: 'Finding the parts to edit…',
  protectFillsScope: 'The protected details cover the entire edit area. Find those details more precisely, keeping the same scope.',
  emptyEditArea: 'There is no editable area left after applying the selection and protection. Check which parts should change and which should stay unchanged.',
  groundingDraftLook: 'Check the newly selected area before keeping this draft.',
  renderingStatus: 'Rendering the draft…',
  cropCannotFit: 'The selected area and its margins won’t fit this aspect ratio. Allow padding with the backdrop or choose another crop.',
  cropTooLarge: 'The requested crop exceeds the supported canvas size.',
  reviewingStatus: 'Checking the draft…',
  repairingStatus: 'Refining the draft…',
  railCrossSectionUnavailable: 'I couldn’t match the molding on both sides of the mark.',
  unresolvedRemovalDefect: 'The draft still shows a mark or seam that could not be removed safely.',
  markRemovalRepairRegressed: 'The repair left more of the removed mark visible than the current draft.',
  groundedMarkUnedited: 'A requested mark is unchanged.',
  backgroundAlpha: 'An opaque patch remains where the background should be transparent.',
  backgroundFlatFill: 'A solid rectangle covers part of the transparent background.',
  backgroundResidue: 'Some of the original background is still visible here.',
  partialDraftDetail: 'Some of the original detail may look different in this draft.',
  partialDraftResidue: 'You may still see a faint outline or an uneven patch where I made the edit.',
  partialDraftEditEffect: (note: string) => note ? `Part of the change isn’t visible yet: ${note}` : 'Part of the change isn’t visible yet.',
  removalLeftStanding: (noun: string | null) => `The ${noun?.trim().replace(/^(?:the|an?)\s+/iu, '') || 'thing to remove'} is still in the picture.`,
  partialDraftIntent: (note: string) => note ? `The draft doesn’t fully match the request yet: ${note}` : 'The draft doesn’t fully match the request yet.',
  partialDraftUnconfirmedArea: 'I couldn’t confirm where to make part of the edit.',
  partialDraftUnfinished: 'I couldn’t complete every part of the edit.',
  partialDraftRetained: 'This is the best draft I could make.',
  deadlineDraftRetained: 'The task time limit was reached. The selected draft is ready to keep.',
  stoppedDraftRetained: 'The task stopped. The previous draft is ready to keep.',
  cannotMeetSummary: (reason: string) => `Couldn’t complete part of the request: ${reason}`,
  retryKeptEarlierDraft: (reason: string) => `This try couldn’t finish, so the earlier draft is kept. ${reason}`,
  retryUnmetRequest: (request: string) => `Not done yet: ${request.trim()}`,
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
  steerAssetSize: 'Graphic size',
  steerAssetAcross: 'Left to right',
  steerAssetDown: 'Top to bottom',
  steerAssetFinish: 'Finish',
  steerAssetFinishPrint: 'Printed',
  steerAssetFinishDecal: 'Sticker',
  steerAssetRefused: 'The graphic doesn’t fit there. Kept the last placement.',
});

/** Longest excerpt of a doubt's note quoted in a partial-draft line. */
const PARTIAL_NOTE_EXCERPT_LIMIT = 120;

/** First sentence of a doubt note as plain text: no markup, one line, at most 120 characters. */
export function partialDraftNoteExcerpt(note: string): string {
  const plain = note.replace(/<[^>]*>/gu, ' ').replace(/[`*#]+/gu, '');
  const first = plain.split(/\r?\n|(?<=[.!?])\s+/u).map(part => part.replace(/\s+/gu, ' ').trim()).find(Boolean) ?? '';
  if (!first) return '';
  if (first.length <= PARTIAL_NOTE_EXCERPT_LIMIT) return /[.!?…]$/u.test(first) ? first : `${first}.`;
  const cut = first.slice(0, PARTIAL_NOTE_EXCERPT_LIMIT - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > PARTIAL_NOTE_EXCERPT_LIMIT / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/u, '')}…`;
}

export function layerProgramPartialDraftNote(
  doubts: readonly Doubt[],
  stop?: 'cannot-meet' | 'unconfirmed-area',
): string {
  const copy = GENERAL_IMAGE_LAYER_PROGRAM_COPY;
  const detail = doubts.some(doubt => doubt.primitive === 'protected-detail');
  const residue = doubts.some(doubt => doubt.primitive === 'surface' || doubt.primitive === 'seam');
  const effect = doubts.find(doubt => doubt.primitive === 'edit-effect');
  const intent = doubts.find(doubt =>
    doubt.primitive === 'intent' || (doubt.primitive === 'composition' && doubt.about === 'intent'),
  );
  const findings = [
    stop === 'unconfirmed-area' ? copy.partialDraftUnconfirmedArea : null,
    detail ? copy.partialDraftDetail : null,
    residue ? copy.partialDraftResidue : null,
    effect ? copy.partialDraftEditEffect(partialDraftNoteExcerpt(effect.note)) : null,
    intent ? copy.partialDraftIntent(partialDraftNoteExcerpt(intent.note)) : null,
  ].filter(Boolean);
  if (findings.length) return findings.join(' ');
  return stop === 'cannot-meet' || doubts.length ? copy.partialDraftUnfinished : copy.partialDraftRetained;
}

/** Model text as one plain line: no markup, collapsed whitespace, no closing punctuation. */
function declinedPlainText(text: string): string {
  return text.replace(/<[^>]*>/gu, ' ').replace(/[`*#]+/gu, '').replace(/\s+/gu, ' ').trim().replace(/[\s.!?…;:,]+$/u, '');
}

/** "Add the badge" reads as "add the badge" mid-sentence; an acronym ("UL mark") or "I" keeps its case. */
function declinedMidSentence(text: string): string {
  const plain = declinedPlainText(text);
  return /^\p{Lu}\p{Ll}/u.test(plain) ? plain[0]!.toLowerCase() + plain.slice(1) : plain;
}

/** One sentence for a part the planner declined: "I didn't <say>: <reason>." */
export function layerProgramDeclinedLine(part: Readonly<{ say: string; reason: string }>): string {
  return `I didn’t ${declinedMidSentence(part.say)}: ${declinedMidSentence(part.reason)}.`;
}

/** One line for a part of the request the plan neither did nor declined, in the person's own words: "Not done: straighten." */
export function layerProgramNotAddressedLine(part: string): string {
  return `Not done: ${declinedPlainText(part)}.`;
}

/** A finished or partial summary followed by one sentence per part of the request left out; with none, the summary unchanged. */
export function layerProgramSummaryWithLeftOut(summary: string, lines: readonly string[]): string {
  if (!lines.length) return summary;
  const lead = summary.trim();
  const closed = !lead || /[.!?…]$/u.test(lead) ? lead : `${lead}.`;
  return [closed, ...lines].filter(Boolean).join(' ');
}
