import { arrowText, countNoun } from '@/lib/shell/copyFormat';

import type { InteractiveRunCheckpointJournalRow, InteractiveRunCheckpointReviewSnapshot } from './interactiveRunCheckpointReview';

export const INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY = Object.freeze({
  title: 'Recovery Checkpoint',
  review: 'Review Recovery Checkpoint',
  description: 'Review the recorded journal and recovery prerequisites before opening Agent Run. These local checkpoint facts do not confirm the document’s current state or replay any operation.',
  loading: 'Reading Recovery Checkpoint…',
  refreshing: 'Refreshing Recovery Checkpoint…',
  refresh: 'Refresh Checkpoint',
  capturedEarlier: 'These are the earlier captured facts while Refresh reads local storage.',
  stale: 'This job changed after capture, or is absent from the current Jobs list. Refresh to verify its stored recovery checkpoint.',
  unavailable: 'This recovery checkpoint is missing or corrupt. Its recorded operations cannot be reviewed.',
  readFailed: 'Could not read the local recovery checkpoint. Refresh Checkpoint to try again.',
  changed: 'The checkpoint changed after review. Refresh Checkpoint before opening recovery.',
  blocked: 'This checkpoint is no longer an eligible parked run. Refresh Checkpoint to review its current recovery prerequisites.',
  verifyFailed: 'Could not verify this recovery checkpoint. Refresh Checkpoint before trying to open recovery.',
  handoffUnconfirmed: 'The recovery handoff could not be confirmed. Check Agent Run before opening this checkpoint again.',
  openRecovery: 'Open Recovery in Agent Run',
  opening: 'Verifying Recovery…',
  delete: 'Delete Recovery Checkpoint…',
  deleteSection: 'Delete Recovery Checkpoint',
  confirmDelete: 'Delete This Checkpoint',
  cancelDelete: 'Cancel Deletion',
  deleteDescription: 'Delete this exact saved recovery checkpoint and its job history from this device. Document edits and native Undo history stay unchanged. This cannot be undone.',
  deleting: 'Deleting the reviewed recovery checkpoint…',
  deleted: 'The reviewed recovery checkpoint and its job history were deleted. Document edits were preserved.',
  deleteMissing: 'The recovery checkpoint was already absent. This attempt did not delete a record.',
  deleteConflict: 'The checkpoint changed after capture. Nothing was deleted by this attempt. Refresh Checkpoint and review the new facts before confirming deletion again.',
  deleteCorrupt: 'The stored job and checkpoint could not be validated. This attempt did not delete them. Refresh Checkpoint to inspect availability.',
  deleteUnconfirmed: 'Deletion could not be confirmed. Refresh Checkpoint to read current availability before considering another deletion.',
  checkedMissing: 'The explicit refresh found no saved job or checkpoint. This shows current absence; it does not prove that the earlier deletion attempt succeeded.',
  checkedLoaded: 'The explicit refresh found a saved checkpoint. Review the refreshed facts before confirming another deletion.',
  checkedCorrupt: 'The explicit refresh could not validate the stored job and checkpoint.',
  checkedFailed: 'The explicit refresh failed. Current checkpoint availability remains unknown.',
  prerequisites: 'Recorded Recovery Prerequisites',
  sourceReopen: 'Reopen the source in Agent Run, bind the current role, and review an exact fresh preview before any edit.',
  roleRebind: 'Bind the current role in Agent Run and review an exact fresh preview before any edit.',
  previewReview: 'Review an exact fresh preview in Agent Run before any edit.',
  recoveryRequired: 'A recorded outcome needs manual recovery. Inspect the document and its history before starting a fresh Agent Run.',
  receiptNotice: 'Proven mutation receipts count recorded settlement evidence, including reversals. They do not count edits kept in the current document.',
  noAuthority: 'Opening recovery grants no execution authority. Source, role, preview and consent checks remain in Agent Run.',
  quarantine: 'This captured checkpoint contains uncertain operation evidence. Recovery from that evidence requires manual review.',
  journal: 'Recorded Journal',
  all: 'All',
  needsReview: 'Needs Review',
  filterLabel: 'Recovery journal filter',
  filterHelp: 'Needs Review includes rejected, failed, skipped or uncertain records and uncertain mutation settlement.',
  noJournal: 'No journal records were retained in this checkpoint.',
  noReview: 'No retained journal records need review.',
  details: 'Recorded Evidence',
  operationCode: 'Operation code',
  summaryCode: 'Summary code',
  errorCode: 'Error code',
  none: 'None recorded',
  revision: 'Recorded revision',
  settlement: 'Recorded settlement',
  kind: 'Record kind',
  parkedOnly: 'Only an eligible paused checkpoint can open recovery in Agent Run.',
  turn: 'Turn',
  close: 'Close',
});

export function interactiveRunCheckpointDeleteSummary(updatedAt: number): string {
  return `Delete the recovery checkpoint with stored job update ${new Date(updatedAt).toLocaleString()}?`;
}

const OPERATION_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'gimpshop.get_status': 'Read Editor Status',
  'gimpshop.inspect_image': 'Inspect Image',
  'gimpshop.inspect_rect': 'Inspect Region',
  'gimpshop.validate_recipe': 'Validate Recipe',
  'gimpshop.apply_recipe': 'Apply Recipe',
  'gimpshop.set_layer_properties': 'Set Layer Properties',
  'gimpshop.add_adjustment': 'Add Adjustment',
  'gimpshop.revert_last_agent_change': 'Revert Agent Change',
  'gimpshop.request_export': 'Request Export',
  'gimpshop.export': 'Export',
  'visual-review': 'Visual Review',
  'local-region-review': 'Local Region Review',
  checkpoint: 'Save Checkpoint',
  none: 'Recorded Checkpoint Event',
});

export function interactiveRunCheckpointOperationLabel(code: string): string {
  return OPERATION_LABELS[code] ?? 'Recorded Operation';
}

export function interactiveRunCheckpointOutcomeLabel(row: InteractiveRunCheckpointJournalRow): string {
  const labels = { ok: 'Recorded OK', rejected: 'Rejected', failed: 'Failed', skipped: 'Skipped', uncertain: 'Uncertain' };
  return row.settlement === 'outcome-uncertain' ? 'Uncertain Settlement' : labels[row.outcome];
}

export function interactiveRunCheckpointPrerequisites(snapshot: InteractiveRunCheckpointReviewSnapshot): string {
  const copy = INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY;
  if (snapshot.uncertainQuarantine || snapshot.reloadPhase === 'recovery-required') return copy.recoveryRequired;
  return snapshot.reloadPhase === 'needs-source-reopen' ? copy.sourceReopen
    : snapshot.reloadPhase === 'needs-role-rebind' ? copy.roleRebind : copy.previewReview;
}

export function interactiveRunCheckpointCaptureSummary(snapshot: InteractiveRunCheckpointReviewSnapshot): string {
  return `Captured ${new Date(snapshot.capturedAt).toLocaleString()} · Stored job update ${new Date(snapshot.updatedAt).toLocaleString()}`;
}

export function interactiveRunCheckpointCounterSummary(snapshot: InteractiveRunCheckpointReviewSnapshot): readonly string[] {
  return [
    `${countNoun(snapshot.turns, 'turn')} recorded`,
    `${countNoun(snapshot.mutationAuthorityConsumed, 'mutation authority unit')} recorded as consumed`,
    `${countNoun(snapshot.provenMutationReceipts, 'proven mutation receipt')}`,
    `${countNoun(snapshot.visualObservations, 'visual observation')} recorded`,
  ];
}

export function interactiveRunCheckpointJournalSummary(visible: number, total: number): string {
  return `${countNoun(visible, 'record')} shown of ${countNoun(total, 'retained record')}`;
}

export function interactiveRunCheckpointJournalPosition(row: InteractiveRunCheckpointJournalRow): string {
  return `Record ${(row.sequence + 1).toLocaleString()} · Turn ${row.turn.toLocaleString()}`;
}

export function interactiveRunCheckpointRevisionText(row: InteractiveRunCheckpointJournalRow): string {
  return arrowText(row.revisionBefore.toLocaleString(), row.revisionAfter.toLocaleString());
}

export function interactiveRunCheckpointSettlementLabel(row: InteractiveRunCheckpointJournalRow): string {
  return row.settlement === 'proven-settled' ? 'Proven settlement receipt'
    : row.settlement === 'outcome-uncertain' ? 'Uncertain outcome' : 'No mutation settlement applies';
}

export function interactiveRunCheckpointKindLabel(row: InteractiveRunCheckpointJournalRow): string {
  const labels = { observation: 'Observation', proposal: 'Proposal', execution: 'Execution', validation: 'Validation', checkpoint: 'Checkpoint' };
  return labels[row.kind];
}
