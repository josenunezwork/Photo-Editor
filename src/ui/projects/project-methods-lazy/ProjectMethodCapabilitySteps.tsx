/**
 * Unified "Steps in this look" strip showing engine-written capabilities and approved margin marks
 * across Saved Looks, Set Up the Look, and Apply the Saved Look.
 *
 * Contract: read-only when `readOnly` is true; toggle switches and Remove buttons emit callbacks
 * and never mutate a document or saved look directly. Only type-imports `SavedCapability` so
 * `project-method-capability` stays off the entry and top-level dialog chunks.
 */
import { useId, type CSSProperties, type ReactElement } from 'react';
import type { SavedCapability } from '@/lib/automation/generalImage/capability/capabilityProof';
import {
  isMethodCapabilityBindingEnabled,
  type GeneralImageMethodApprovedMarginMark,
  type GeneralImageMethodCapabilityBinding,
} from '@/lib/automation/generalImage/methodRecipeTypes';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import { exactTimeTitle } from '@/lib/shell/timeFormat';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { ASK_RING_RADIUS, ASK_TICK_PATH } from '@/ui/primitives/askSpark';
import { PROJECT_METHOD_TEACH_STEP_COPY as TEACH_COPY } from './projectMethodTeachStepCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON, marginMarkPreviewStyle } from './projectMethodsStyles';

export type StepKind = GeneralImageMethodCapabilityBinding['outputKind'];

/** Crisp 1.5px strokes on a 16-unit grid, one idea per kind. Decorative: the kind label carries the meaning. */
const GLYPH_PATHS: Readonly<Record<StepKind, ReactElement>> = {
  'exclusion-mask': (
    <>
      <rect x="2.75" y="2.75" width="10.5" height="10.5" rx="2" />
      <path d="M5.5 10.5l5-5" />
    </>
  ),
  'subject-mask': (
    <>
      <rect x="2.75" y="2.75" width="10.5" height="10.5" rx="2" strokeDasharray="2 2" />
      <circle cx="8" cy="8" r="2.25" />
    </>
  ),
  measurement: (
    <>
      <path d="M2.75 10.5h10.5v2.75H2.75z" />
      <path d="M5.5 10.5V8.5M8 10.5V7M10.5 10.5V8.5" />
    </>
  ),
  verdict: (
    <>
      <circle cx="8" cy="8" r={ASK_RING_RADIUS} />
      <path d={ASK_TICK_PATH} />
    </>
  ),
};

export function StepGlyph({ kind }: { readonly kind: StepKind }) {
  return (
    <svg
      aria-hidden="true"
      className="shrink-0"
      data-project-method-step-glyph={kind}
      fill="none"
      height="16"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="16"
    >
      {GLYPH_PATHS[kind]}
    </svg>
  );
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 1.5px join in the gap above a step, centred on the glyph column and running card edge to card edge, with a
 * chevron node in the middle. Dashed and muted where it passes a switched-off step.
 */
function StepConnector({ bridged }: { readonly bridged: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute -top-4 left-[18px] flex h-4 w-3 -translate-x-1/2 flex-col items-center text-secondary"
      data-project-method-step-connector={bridged ? 'bridged' : 'direct'}
      style={{ opacity: bridged ? 0.55 : 1 }}
    >
      <span
        className="block w-0 flex-1"
        style={{ borderLeft: `1.5px ${bridged ? 'dashed' : 'solid'} currentColor` }}
      />
      <svg
        className="absolute top-1/2 -translate-y-1/2 rounded-full bg-panel"
        fill="none" height="10" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" viewBox="0 0 10 10" width="10"
      >
        <path d="M2.5 3.5L5 6.5l2.5-3" />
      </svg>
    </span>
  );
}

/** 28x16 switch visual; the knob springs like the shared Switch, the track fills with the action hue. */
function SwitchVisual({ enabled }: { readonly enabled: boolean }) {
  const still = prefersReducedMotion();
  const track: CSSProperties = {
    transition: still ? 'none' : 'background-color var(--motion-fast) var(--ease-out)',
  };
  const knob: CSSProperties = {
    transform: `translateX(${enabled ? 12 : 0}px)`,
    transition: still ? 'none' : 'transform var(--motion-base) var(--ease-switch)',
  };
  return (
    <span
      aria-hidden="true"
      className={`inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 ${enabled ? 'bg-action' : 'bg-[var(--control-edge)]'}`}
      data-project-method-switch-track={enabled ? 'on' : 'off'}
      style={track}
    >
      <span className={`block h-3 w-3 rounded-full shadow-sm ${enabled ? 'bg-on-action' : 'bg-white'}`} data-project-method-switch-knob="" style={knob} />
    </span>
  );
}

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
          <ul className="grid gap-4">
            {capabilities.map((binding, index) => {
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
                : lookVersion === 1
                  ? COPY.stepAddedInVersion(lookVersion)
                  : null;
              const metaLine = [provenText, updatedText].filter(Boolean).join(' · ');
              const isToggling = busyKey === `toggle:${binding.capabilityId}`;
              const isRemoving = busyKey === `remove-cap:${binding.capabilityId}`;

              return (
                <li
                  className={`relative grid gap-1 rounded px-2.5 py-2 ${enabled ? 'bg-control-fill' : 'border border-dashed border-hairline bg-panel'}`}
                  data-project-method-step={binding.capabilityId}
                  data-project-method-step-enabled={enabled ? 'true' : 'false'}
                  key={binding.capabilityId}
                >
                  {index > 0 ? (
                    <StepConnector bridged={!enabled || !isMethodCapabilityBindingEnabled(capabilities[index - 1]!)} />
                  ) : null}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className={`flex min-w-0 flex-wrap items-center gap-1.5 text-[12px] text-primary ${enabled ? '' : 'opacity-70'}`}>
                      <span className="inline-flex items-center text-secondary">
                        <StepGlyph kind={binding.outputKind} />
                      </span>
                      <span className="font-medium text-secondary">{COPY.stepKindLabel[binding.outputKind]}</span>
                      <span aria-hidden="true" className="text-muted">·</span>
                      <span className={enabled ? 'font-medium text-primary' : 'text-secondary'}>{binding.name}</span>
                      {!enabled && !(editableSteps && onToggleCapability) ? (
                        <span
                          className="rounded bg-elevated px-1.5 py-0.5 text-[11px] font-medium text-secondary"
                          data-project-method-step-off="true"
                        >
                          {COPY.stepOffBadge}
                        </span>
                      ) : null}
                      {binding.inputKind === 'photo-and-set-summary' ? (
                        <span className="rounded bg-elevated px-1.5 py-0.5 text-[11px] text-secondary">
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
                            className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
                            data-project-method-step-toggle={binding.capabilityId}
                            disabled={isAnyBusy}
                            onClick={() => onToggleCapability(binding.capabilityId, !enabled)}
                            role="switch"
                            type="button"
                          >
                            <SwitchVisual enabled={enabled} />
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
                            <SteadyLabel busy={isRemoving} rest={COPY.removeStep} working={COPY.updatingStep} />
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  <p className="text-[12px] text-secondary">{binding.sentence}</p>
                  {metaLine ? (
                    <p className="text-[11px] text-muted tabular-nums" data-project-method-step-meta={binding.capabilityId} title={exactTimeTitle(updatedAt)}>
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
                  className="flex items-center gap-2 rounded bg-control-fill px-2 py-1"
                  data-project-method-approved-margin-mark={mark.sha256}
                  key={mark.sha256}
                >
                  <span className="flex h-12 max-w-52 min-w-12 items-center justify-center overflow-hidden rounded bg-inset p-1">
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
                      <SteadyLabel busy={isRemoving} rest={COPY.removeApprovedMarginMark} working={COPY.removingApprovedMarginMark} />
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
