// The keep rule apart from the action bar: Ask's set review reads it without loading the engine panel's controls.
import type { GeneralImageActionBarProps } from './generalImageWorkspaceTypes';

/** Whether the selected result may be kept: the one rule the action bar and the result layer over the photo share. */
export function canKeepGeneralImageSelection(props: Pick<GeneralImageActionBarProps, 'selected' | 'view'>): boolean {
  const { selected, view } = props;
  if (view?.selectedKeepCheck !== undefined) return false;
  if (!selected || !view || (selected.localVariant && selected.reviewRevision !== view.intentRevision)
    || view.notice?.kind === 'publication-uncertain' || view.steps.some(step => step.taskId === view.taskId && step.candidateId === selected.id) || view.terminalReason === 'source-changed' || view.imageVariantsPending && !view.humanCandidates || selected.hardChecks !== 'passed' || view.pendingDirection !== null
    || ((selected.composition !== undefined || selected.nativeAdjustmentStep !== undefined) && !selected.stagedCompositionId)) return false;
  const changed = selected.measurement.changedPixels;
  const structuralCutout = selected.composition?.kind === 'source-cutout' && !!selected.stagedCompositionId;
  // A bounded resize preview can equal the working capture while the native canvas size changes.
  return changed !== null && (changed > 0 || (changed === 0 && (structuralCutout || selected.resize === true)));
}
