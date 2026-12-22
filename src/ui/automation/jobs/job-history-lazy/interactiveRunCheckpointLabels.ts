import { arrowText, countNoun } from '@/lib/shell/copyFormat';
import { exactTimeText } from '@/lib/shell/timeFormat';

import type { InteractiveRunCheckpointJournalRow, InteractiveRunCheckpointReviewSnapshot } from '@/ui/automation/jobs/interactiveRunCheckpointReview';
import { INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY } from '@/ui/automation/jobs/interactiveRunCheckpointReviewCopy';

// Journal and evidence labels load with the checkpoint review panel; Jobs keeps only its entry and read-failure copy.
export function interactiveRunCheckpointDeleteSummary(updatedAt: number): string {
  return `Delete the recovery checkpoint with stored run update ${exactTimeText(updatedAt, { seconds: true })}?`;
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
  return `Captured ${exactTimeText(snapshot.capturedAt, { seconds: true })} · Stored run update ${exactTimeText(snapshot.updatedAt, { seconds: true })}`;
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
