/**
 * Unified "Steps in this look" strip showing engine-written capabilities and approved margin marks
 * across Saved Looks, Set Up the Look, and Apply the Saved Look.
 *
 * Contract: read-only when `readOnly` is true; toggle switches and Remove buttons emit callbacks
 * and never mutate a document or saved look directly. Only type-imports `SavedCapability` so
 * `project-method-capability` stays off the entry and top-level dialog chunks.
 */
import { useId } from 'react';
import type { SavedCapability } from '@/lib/automation/generalImage/capability/capabilityProof';
import {
  isMethodCapabilityBindingEnabled,
  type GeneralImageMethodApprovedMarginMark,
  type GeneralImageMethodCapabilityBinding,
} from '@/lib/automation/generalImage/methodRecipeTypes';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import { PROJECT_METHOD_TEACH_STEP_COPY as TEACH_COPY } from './projectMethodTeachStepCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON, marginMarkPreviewStyle } from './projectMethodsStyles';

export interface ProjectMethodCapabilityStepsProps {
  readonly capabilities?: readonly GeneralImageMethodCapabilityBinding[];
  readonly approvedMarginMarks?: readonly GeneralImageMethodApprovedMarginMark[];
  readonly capabilityProofs?: Readonly<Record<string, SavedCapability>>;
  readonly capabilityUpdatedAt?: Readonly<Record<string, number>>;
  readonly lookVersion?: number;
  readonly proofSampleCount?: number;
  readonly readOnly?: boolean;
  readonly busyKey?: string | null;
  readonly error?: string | null;
  readonly methodId?: string;
  /** Preserves legacy `data-project-method-saved-margin-marks` vs `data-project-method-approved-margin-marks` attributes. */
  readonly marginMarksScope?: 'saved' | 'request' | 'run';
  readonly onToggleCapability?: (capabilityId: string, enabled: boolean) => void;
  readonly onEditCapability?: (capabilityId: string, opener: HTMLButtonElement) => void;
  readonly onRemoveCapability?: (capabilityId: string) => void;
  readonly onRemoveMarginMark?: (sha256: string) => void;
  readonly now?: number;
}

export function ProjectMethodCapabilitySteps({
  capabilities = [],
  approvedMarginMarks = [],
  capabilityProofs,
  capabilityUpdatedAt,
  lookVersion,
  proofSampleCount,
  readOnly = false,
  busyKey = null,
  error = null,
  methodId,
  marginMarksScope = 'saved',
  onToggleCapability,
  onEditCapability,
  onRemoveCapability,
  onRemoveMarginMark,
  now,
}: ProjectMethodCapabilityStepsProps) {
  const versionEffectId = useId();
  if (capabilities.length === 0 && approvedMarginMarks.length === 0) return null;

  const isAnyBusy = Boolean(busyKey);
  const editableSteps = !readOnly && Boolean(onEditCapability || onToggleCapability || onRemoveCapability);

  return (
    <div
      className="grid gap-2 border-t border-border pt-2 text-[11px] text-secondary"
      data-project-method-steps={methodId ?? 'true'}
    >
      {capabilities.length > 0 ? (
        <div className="grid gap-1.5">
          <p className="font-medium text-primary">{COPY.stepsHeading}</p>
          {editableSteps ? <p id={versionEffectId}>{TEACH_COPY.changeStepVersionEffect}</p> : null}
          <ul className="grid gap-1.5">
            {capabilities.map(binding => {
              const enabled = isMethodCapabilityBindingEnabled(binding);
              const savedProof = capabilityProofs?.[binding.capabilityId]?.proof;
              const provenText = savedProof
                ? COPY.stepProvenCounts(savedProof.samples.length, savedProof.distinctHeldOut)
                : proofSampleCount && proofSampleCount > 0
                  ? COPY.stepProvenInProject(proofSampleCount)
                  : null;
              const updatedAt = capabilityUpdatedAt?.[binding.capabilityId];
              const updatedText = typeof updatedAt === 'number' && Number.isFinite(updatedAt)
                ? COPY.stepUpdatedRelative(formatRecentRelativeTime(updatedAt, now))
                : lookVersion !== undefined
                  ? COPY.stepAddedInVersion(lookVersion)
                  : null;
              const metaLine = [provenText, updatedText].filter(Boolean).join(' · ');
              const isToggling = busyKey === `toggle:${binding.capabilityId}`;
              const isRemoving = busyKey === `remove-cap:${binding.capabilityId}`;

              return (
                <li
                  className="grid gap-1 rounded border border-border bg-input px-2.5 py-2"
                  data-project-method-step={binding.capabilityId}
                  data-project-method-step-enabled={enabled ? 'true' : 'false'}
                  key={binding.capabilityId}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[12px] text-primary">
                      <span className="font-medium text-secondary">{COPY.stepKindLabel[binding.outputKind]}</span>
                      <span aria-hidden="true" className="text-muted">·</span>
                      <span className={enabled ? 'font-medium text-primary' : 'text-secondary'}>{binding.name}</span>
                      {!enabled ? (
                        <span
                          className="rounded border border-border bg-panel px-1.5 py-0.5 text-[11px] font-medium text-secondary"
                          data-project-method-step-off="true"
                        >
                          {COPY.stepOffBadge}
                        </span>
                      ) : null}
                      {binding.inputKind === 'photo-and-set-summary' ? (
                        <span className="rounded border border-border bg-panel px-1.5 py-0.5 text-[11px] text-secondary">
                          {COPY.stepUsesSetSummary}
                        </span>
                      ) : null}
                    </div>
                    {editableSteps ? (
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {onEditCapability && binding.outputKind !== 'measurement' ? (
                          <button
                            aria-describedby={versionEffectId}
                            aria-label={TEACH_COPY.editStepLabel(binding.name)}
                            className={BUTTON}
                            data-project-method-step-edit={binding.capabilityId}
                            disabled={isAnyBusy}
                            onClick={event => onEditCapability(binding.capabilityId, event.currentTarget)}
                            type="button"
                          >
                            {TEACH_COPY.editStepAction}
                          </button>
                        ) : null}
                        {onToggleCapability ? (
                          <button
                            aria-checked={enabled}
                            aria-describedby={versionEffectId}
                            aria-label={COPY.stepSwitchLabel(binding.name)}
                            className="focus-ring inline-flex min-h-7 items-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] font-medium text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
                            data-project-method-step-toggle={binding.capabilityId}
                            disabled={isAnyBusy}
                            onClick={() => onToggleCapability(binding.capabilityId, !enabled)}
                            role="switch"
                            type="button"
                          >
                            <span
                              aria-hidden="true"
                              className={`inline-flex h-3.5 w-6 items-center rounded-full p-0.5 transition-colors ${enabled ? 'bg-action' : 'bg-border'}`}
                            >
                              <span
                                className={`block h-2.5 w-2.5 rounded-full bg-white transition-transform ${enabled ? 'translate-x-2.5' : 'translate-x-0'}`}
                              />
                            </span>
                            <span>{isToggling ? COPY.updatingStep : enabled ? COPY.stepOn : COPY.stepOff}</span>
                          </button>
                        ) : null}
                        {onRemoveCapability ? (
                          <button
                            aria-describedby={versionEffectId}
                            aria-label={COPY.removeStepLabel(binding.name)}
                            className={BUTTON}
                            data-project-method-step-remove={binding.capabilityId}
                            disabled={isAnyBusy}
                            onClick={() => onRemoveCapability(binding.capabilityId)}
                            type="button"
                          >
                            {isRemoving ? COPY.updatingStep : COPY.removeStep}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  <p className="text-[12px] text-secondary">{binding.sentence}</p>
                  {metaLine ? (
                    <p className="text-[11px] text-muted tabular-nums" data-project-method-step-meta={binding.capabilityId}>
                      {metaLine}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {approvedMarginMarks.length > 0 ? (
        <div
          className="grid gap-1.5"
          data-project-method-approved-margin-marks={marginMarksScope === 'request' ? 'true' : undefined}
          data-project-method-saved-margin-marks={marginMarksScope === 'saved' ? (methodId ?? 'true') : undefined}
        >
          <p className="font-medium text-primary">{COPY.approvedMarginMarksSummary(approvedMarginMarks.length)}</p>
          <ul className="flex flex-wrap gap-2">
            {approvedMarginMarks.map((mark, index) => {
              const isRemoving = busyKey === `remove-mark:${mark.sha256}`;
              return (
                <li
                  className="flex items-center gap-2 rounded border border-border bg-panel px-2 py-1"
                  data-project-method-approved-margin-mark={mark.sha256}
                  key={mark.sha256}
                >
                  <span className="flex h-12 max-w-52 min-w-12 items-center justify-center overflow-hidden rounded border border-border bg-input p-1">
                    <img
                      alt={COPY.approvedMarginMarkAlt(index, mark.width, mark.height)}
                      className="max-h-full max-w-full object-contain"
                      src={`data:image/png;base64,${mark.pngBase64}`}
                      style={marginMarkPreviewStyle(mark.width, mark.height, 200, 40)}
                    />
                  </span>
                  {!readOnly && onRemoveMarginMark ? (
                    <button
                      aria-label={COPY.removeApprovedMarginMarkLabel(index)}
                      className={BUTTON}
                      disabled={isAnyBusy}
                      onClick={() => onRemoveMarginMark(mark.sha256)}
                      type="button"
                    >
                      {isRemoving ? COPY.removingApprovedMarginMark : COPY.removeApprovedMarginMark}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {error ? (
        <p className="text-[11px] text-secondary" role="status">{error}</p>
      ) : null}
    </div>
  );
}
