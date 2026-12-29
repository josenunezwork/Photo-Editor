import { CREATIVE_REFERENCE_DECODED_BYTES_V1, CREATIVE_REFERENCE_SOURCE_BYTES_V1 } from '@/lib/automation/agent/creative/referenceAdmission';
import type { ProjectContextForgetCountsV1, ProjectContextForgetScopeV1 } from '@/lib/library/creativeContinuityDb';
import { countNoun } from '@/lib/shell/copyFormat';

function joinList(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function forgetExtraParts(counts: Pick<ProjectContextForgetCountsV1, 'looks' | 'deletedLooks' | 'photoSets'>): string[] {
  const parts: string[] = [];
  if ((counts.looks ?? 0) > 0) parts.push(countNoun(counts.looks!, 'saved look'));
  if ((counts.deletedLooks ?? 0) > 0) parts.push(`${countNoun(counts.deletedLooks!, 'look')} in Recently deleted`);
  if ((counts.photoSets ?? 0) > 0) parts.push(countNoun(counts.photoSets!, 'photo set'));
  return parts;
}

export const CONTEXT_COPY = Object.freeze({
  title: 'Context', saved: 'Saved in This Project', included: 'Included in This Request', consumed: 'Used for This Draft',
  projectSelection: 'Project Context', chooseProject: 'Choose a project…',
  renameDirection: 'Rename Direction…', writeVeto: 'Write a Veto…',
  deleteSavedDirection: 'Delete Saved Direction',
  deleteDirectionMeaning: 'Deleting this saved direction retains its reference image. Inspect the reference to delete its image and every linked choice.',
  deleteOwnedDirectionMeaning: 'Deleting this saved direction also deletes the preview image it saved here. Your photos and separately saved examples are not affected.',
  thisEditUnavailable: 'This can’t be used in the current edit here. Save it in this project, then choose whether to add it to this ask.',
  referenceWithheld: 'This image is for inspection in this session. It is not included in editing instructions or model requests.',
  referenceGuidance: 'Choose PNG, JPEG or WebP, up to ' + (CREATIVE_REFERENCE_SOURCE_BYTES_V1 / (1024 * 1024)).toString()
    + ' MiB encoded and ' + countNoun(CREATIVE_REFERENCE_DECODED_BYTES_V1 / 4, 'pixel') + ' decoded.',
  referencePending: 'Taking a look at your image…',
  referenceReady: 'Ready to inspect in this session. Choose another image to replace it.',
  referenceEmpty: 'No image is ready to inspect. Choose a local reference.',
  localReferenceFailure: {
    'capacity-refused': 'This image could not be admitted within the reference limits. Choose another image within the limits shown here.',
    'invalid-input': 'This image could not be admitted as a supported reference. Choose another PNG, JPEG or WebP image.',
    unavailable: 'This reference could not be made ready. Choose it again or choose another image.',
  },
  askUnavailable: 'Ask is unavailable in this configuration. Saved context remains available to inspect.',
  reviewHandoff: 'Review this project’s saved context, then include it in this ask. Preparing a photo preview requires a current photo and a separate request.',
  includeReviewed: 'Include Reviewed Project Context', handoffPending: 'Another project is already waiting in Ask. Return to it before choosing another.',
  handoffQueued: 'This project is waiting in Ask. What you’re working on now stays as it is.',
  handoffOpened: 'This project is ready in Ask. Nothing has been sent.',
  handoffOpenFailed: 'This project is waiting in Ask. Open Ask to review it.',
  handoffInvalid: 'This saved context changed or could not be read. Refresh it before continuing.',
  returnLoading: 'Getting what this project remembers…',
  returnRefreshing: 'Refreshing… What you see is from before, for a look only.',
  returnReady: 'Ready to look over in Ask.',
  returnEmpty: 'Nothing saved for this project yet.',
  returnReadFailed: 'Saved context could not be read. Refresh Context to try reading it again.',
  returnHistorical: 'Earlier context is shown for inspection only. Refresh successfully before continuing to Ask.',
  handoffReviewTitle: 'Review Project Context',
  handoffChanged: 'The queued selection changed. Review the current content before including it.',
  handoffProjectChanged: 'This project’s saved context changed since it was queued.',
  handoffBriefChanged: 'The selected project brief changed since it was queued.',
  handoffBriefRemoved: 'The selected project brief is no longer available and will be omitted.',
  handoffBriefExcluded: 'The current brief was not selected in this handoff. Include it separately below if you want to use it.',
  handoffCurrentContent: 'Current Content',
  handoffUpdatedReview: 'Review Updated Selection',
  handoffUpdatedInclude: 'Include This Updated Selection',
  handoffUpdatedMeaning: 'Only items from the waiting selection that can still be used are added here. Anything saved since stays a separate choice below.',
  handoffReviewed: 'Look over what’s shown here. Adding it to this ask is a separate step and sends no model request.',
  handoffReviewStale: 'This reviewed selection changed again. Review the updated selection before including it.',
  handoffReviewReading: 'Reading the current selection for review… Earlier content is shown for inspection only.',
  handoffReviewFailed: 'The updated selection could not be made ready to review. Choose Review Updated Selection to read it again. Nothing was added to this ask.',
  handoffSelectionEmpty: 'Nothing in this selection can still be used. Choose items below or choose Start Fresh; nothing has been added.',
  handoffIncludedAction: 'Context Included',
  handoffFreshPending: 'Confirming Start Fresh for this ask…',
  handoffFreshAction: 'Start Fresh Confirmed',
  handoffIncluding: 'Adding this exact selection to this ask…',
  handoffIncludeFailed: 'Couldn’t confirm it was added. Refresh Context, then look over the current selection again.',
  handoffIncluded: 'This reviewed selection is included in this request.',
  handoffNotConsumed: 'Adding context doesn’t mean a draft used it. Each context card shows whether it was used.',
  handoffConsumed: 'Some included context was used for this draft. The individual context cards show which items were used.',
  handoffReplaced: 'This selection is no longer part of this ask. Look over the current context before adding it again.',
  handoffRemovedRecord: (id: string) => `Queued item “${id}” is no longer available and will be omitted.`,
  handoffUnavailableRecord: (id: string) => `Queued item “${id}” cannot be included in its current state and will be omitted.`,
  handoffChangedRecord: (id: string) => `Queued item “${id}” changed. Its current content is shown below.`,
  handoffUnchangedRecord: (id: string) => `Queued item “${id}” is unchanged.`,
  briefObjective: 'Objective', briefKeep: 'Keep', briefAvoid: 'Avoid', briefChecks: 'Success Checks',
  notIncluded: 'Not Included in This Request', notConsumed: 'Not Used for This Draft', historical: 'Earlier Context',
  empty: 'No saved directions or choices in this project yet.', noProject: 'Select a Library project to save project context.',
  local: 'Saving keeps this context on this device. Sharing with a model requires a separate review.',
  inspect: 'Inspect', include: 'Include in This Ask', remove: 'Remove From This Ask', delete: 'Delete',
  deleteMeaning: 'Deleting saved context changes future use. It does not undo edits already kept.',
  fresh: 'Start Fresh for This Ask', freshMeaning: 'Leave saved project context out of this ask. Saved records and kept edits remain.',
  contextBusy: 'A context change is being confirmed. Try again after it finishes.',
  contextRetired: 'Earlier project context was withdrawn in this session.',
  freshConfirmed: 'Start Fresh was confirmed for this ask.',
  freshResetMeaning: 'Choose Start Fresh to leave saved project context out of this ask, or review and include current context again.',
  editBrief: 'Edit Project Brief', return: 'Back to Conversation',
  saveDirection: 'Save Direction', directionName: 'Direction name', properties: 'Properties to Save', temperature: 'Temperature',
  directionMeaning: 'Saved preview and selected treatment properties; the full-resolution source is not duplicated.',
  directionScope: 'Save this direction in this project.',
  invalidDirection: 'Enter a direction name of up to 80 characters and select a current supported reference.',
  invalidChoice: 'Enter a choice of up to 240 characters and review its reference.',
  writtenIntention: 'Written intention', noteMeaning: 'Save this unresolved choice in this project. Up to three choices can be saved.',
  saveVeto: 'Remember This Veto', saveNote: 'Save for Later', note: 'Unresolved choice',
  scope: 'Scope', thisEdit: 'This Edit', thisProject: 'This Project', useForEdit: 'Use for This Edit', save: 'Save', cancel: 'Cancel',
  editMeaning: 'Use this choice in this request only.', projectMeaning: 'Save this choice for this project. Keep alone does not save a preference.',
  writtenMeaning: 'This is a written intention. It is not a measured guarantee or a compared preference.',
  /** Read by the saved-record card: stored compared records outlive the surface that once composed them. */
  comparedMeaning: 'This choice comes from the inspected comparison. Undo can withdraw its supporting evidence.',
  supportedMeaning: 'Only the saved temperature is available to propose. Other qualities require a new judgment.',
  pending: 'Working…', erased: 'Saved examples, choices, directions, saved looks (including those in Recently deleted) and photo sets were erased. The project brief and kept edits remain.',
  savedResult: 'Saved in this project.', unchanged: 'The saved record is unchanged.',
  stale: 'This context changed. Review the current version before continuing.',
  unavailable: 'Saved context is unavailable. Its influence cannot be confirmed.',
  unresolved: 'Needs Interpretation', resolved: 'Resolved',
  previewUnavailable: 'Preview unavailable', preview: 'Preview on This Photo',
  returnTitle: 'Continue This Project', returnMeaning: 'Review saved context, then prepare a fresh preview on the selected photo.',
  returnBusy: 'Another request is active. Return to it or queue this project without replacing its work.',
  returnActive: 'Return to Active Request', queue: 'Queue This Project',
  savedAt: (value: string) => `Saved ${value}`,
  reference: (name: string) => `Reference: “${name}”`,
  record: (name: string) => `Context: “${name}”`,
  saveDirectionOpen: 'Save Direction…', refresh: 'Refresh Context', includeBrief: 'Include Project Brief in This Ask', closeBrief: 'Close Brief Editor',
  independentReference: 'Deleting this context record retains the independently saved example. Delete the reference separately to remove its preview and dependent context.',
  deleteReference: 'Delete Reference and Dependent Context', closeInspection: 'Close Inspection', referenceDeleted: 'The saved reference and its dependent context were deleted.',
  eraseAllTitle: 'Erase Saved Context in All Projects…', eraseAllAction: 'Erase All Saved Context',
  eraseAllMeaning: 'Deletes saved examples, choices, directions, vetoes, saved looks (including those in Recently deleted) and photo sets in every project. Saved project briefs and kept photo edits remain.',
  forgetTitle: 'Forget What This Project Remembers…', forgetAction: 'Forget Saved Context',
  forgetMeaning: 'Deletes this project’s saved directions, choices, vetoes, their preview images, saved looks (including those in Recently deleted) and photo sets. Your photos, saved versions, the project itself and its project brief remain. A small marker with none of this content is kept so earlier drafts can’t be treated as current again.',
  forgetAlsoDeletes: (scope: ProjectContextForgetScopeV1 | null): string | null => {
    if (!scope) return null;
    const parts = forgetExtraParts(scope);
    return parts.length === 0 ? null : `It also deletes ${joinList(parts)}.`;
  },
  forgetConfirm: 'Confirm: Forget Saved Context',
  forgetConfirmMeaning: 'This cannot be undone. Other projects are not affected.',
  forgetCancel: 'Keep This Context',
  forgetOnlyProject: 'Only this project is affected. Other projects keep their saved context.',
  forgotten: (
    records: number,
    previews: number,
    extras?: Pick<ProjectContextForgetCountsV1, 'unreadableRecords' | 'looks' | 'deletedLooks' | 'photoSets'>,
  ) => {
    if (!extras) {
      return `Forgot ${countNoun(records, 'saved record')} and ${countNoun(previews, 'preview image')} in this project, along with its saved looks and photo sets. Photos, saved versions and the project brief remain.`;
    }
    const parts = [
      countNoun(records, 'saved record'),
      ...((extras.unreadableRecords ?? 0) > 0 ? [countNoun(extras.unreadableRecords!, 'unreadable item')] : []),
      countNoun(previews, 'preview image'),
      ...forgetExtraParts(extras),
    ];
    return `Forgot ${joinList(parts)} in this project. Photos, saved versions and the project brief remain.`;
  },
  unreadableRecords: (ids: readonly string[]): string | null => ids.length === 0
    ? null
    : `${countNoun(ids.length, 'saved item')} can’t be read by this version (${ids.join(', ')}). Deleting other items leaves ${ids.length === 1 ? 'it' : 'them'} untouched; Forget Saved Context deletes ${ids.length === 1 ? 'it' : 'them'} too.`,
  forgottenState: 'This project’s saved context was forgotten. Photos, saved versions and the project brief remain.',
  deletedPreview: {
    deleted: 'Deleted from this project, including the preview image this direction saved.',
    'retained-shared': 'Deleted from this project. Its preview image was kept because it is saved or referenced independently.',
    'retained-not-owned': 'Deleted from this project. Its reference image was already saved separately and was kept.',
    none: 'Deleted from this project.',
  },
  useForThisEdit: 'Use for This Edit', markResolved: 'Mark Resolved',
  useAsDraft: 'Use as Draft',
  savedDraftMeaning: 'Copy only these words into an empty Ask composer, then revise and send them separately. References and saved context are not included by this action.',
  savedDraftFormOpen: 'Finish or close the current context review before using these words as a draft.',
  savedDraftChanged: 'This inspected context changed. Refresh Context and inspect it again before using its words as a draft.',
  savedDraftFailed: 'These words could not be staged. Your unsent words are retained.',
  savedDraftRefusal: {
    'unsent-words': 'Send or clear your unsent words before using this saved text as a draft.',
    'checking-source': 'Wait for the current photo check to finish before using this saved text as a draft.',
    'pending-ingress': 'Another request is waiting to enter Ask. Review it before using this saved text as a draft.',
    composing: 'Finish composing your current words before using this saved text as a draft.',
    unavailable: 'The current Ask composer is unavailable for this draft. Your saved text is unchanged.',
  },
  useAsInstruction: 'Use as Project Instruction…',
  instructionTitle: 'Project Brief Change',
  instructionMeaning: 'Review the exact change to this project’s brief. Nothing is saved until you choose Save to Project Brief.',
  instructionList: 'Add to', instructionKeep: 'Keep', instructionAvoid: 'Avoid',
  instructionBefore: 'Current', instructionAfter: 'After This Change', instructionAdded: 'Added line',
  instructionSave: 'Save to Project Brief', instructionSaved: 'The project brief was updated. Saved context is unchanged.',
  instructionUnchanged: 'This line is already in the project brief.',
  instructionTooLong: 'This line is longer than a brief line allows. Shorten it or edit the brief directly.',
  instructionFull: 'This brief list is full. Remove a line in the brief editor first.',
  instructionFailed: 'The project brief save could not be confirmed. Refresh the context and review the brief before trying again.',
  disposition: { usable: 'Available to Propose', unresolved: 'Needs Interpretation', 'missing-reference': 'Reference Unavailable', revoked: 'Withdrawn' },
  storageFailure: {
    invalid: 'Review the context fields before saving.', 'project-missing': 'This project is no longer available.', stale: 'This context changed. Refresh and review it again.',
    quota: 'There is not enough space for this saved context. Your input is retained.', 'corrupt-store': 'Saved context could not be read safely.',
    'context-paused': 'Saved context is paused. Its influence is withheld.', 'reference-unavailable': 'This reference is unavailable or no longer current.',
    'provenance-unavailable': 'The compared evidence is unavailable.', 'record-revoked': 'This saved record was withdrawn.',
    'storage-unavailable': 'The storage operation could not be confirmed. Refresh before continuing.',
    'context-busy': 'Another context change was being confirmed. Try again after it finishes.',
    'fresh-busy': 'Start Fresh could not be confirmed while an edit was being kept. Try again after it finishes.',
    'fresh-publication-uncertain': 'Start Fresh could not be confirmed. Review the last edit’s outcome before trying again.',
    'fresh-superseded': 'The request changed before Start Fresh could be confirmed. Review the current request before trying again.',
    'fresh-unconfirmed': 'Start Fresh could not be confirmed. Review the current request before trying again.',
  },
  kind: { 'project-brief': 'Project Brief', direction: 'Named Direction', preference: 'Saved Compared Choice', veto: 'Veto', 'unresolved-choice': 'Saved Choice' },
});
