import { useEffect, useId, useMemo, useState } from 'react';

import type {
  ActiveLayerOpacityCandidateSession,
  ParameterCandidateApplyResult,
} from '@/automationRuntime/parameterCandidateCoordinator';
import {
  previewImageDataUrl,
  type ProposalStrengthVariantEntryV1,
} from '@/automationRuntime/proposalPreviewCoordinator';
import type { ProposalPlanRelation } from '@/ui/automation/agentRun/workspace/types';
import { countNoun } from '@/lib/shell/copyFormat';

import { candidateOpacityNotAppliedMessage } from './agentCandidateContactSheetCopy';

export interface AgentCandidateContactSheetProps {
  readonly session: ActiveLayerOpacityCandidateSession;
  readonly onApplied?: (result: Extract<ParameterCandidateApplyResult, { readonly code: 'applied' }>) => void;
  readonly onDiscard?: () => void;
}

function opacityLabel(value: unknown): string {
  return typeof value === 'number' ? `${Math.round(value * 100)}% opacity` : String(value);
}

/**
 * An explicitly human-operated contact sheet. Advisory ordering is intentionally
 * shown as a suggestion only; choosing and applying remain separate actions.
 */
export function AgentCandidateContactSheet({ session, onApplied, onDiscard }: AgentCandidateContactSheetProps) {
  const groupId = useId();
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const urls = useMemo(() => session.previews.map((preview) => {
    const bytes = new Uint8Array(preview.bytes);
    return URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: preview.mimeType }));
  }), [session]);
  const advisoryRanks = useMemo(() => {
    if (!session.advisoryRanking) return new Map<number, number>();
    return new Map(session.advisoryRanking.map((index, rank) => [index, rank + 1]));
  }, [session.advisoryRanking]);

  useEffect(() => () => {
    urls.forEach((url) => URL.revokeObjectURL(url));
    session.discard();
  }, [session, urls]);

  const apply = async () => {
    if (selectedIndex === null || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const result = await session.applySelected(selectedIndex);
      if (result.code === 'applied') {
        setStatus(`Applied ${Math.round(result.opacity * 100)}% opacity as one reversible local edit.`);
        onApplied?.(result);
      } else {
        setStatus(candidateOpacityNotAppliedMessage(result.code));
      }
    } finally {
      setBusy(false);
    }
  };

  const discard = () => {
    if (busy) return;
    // The parent owns the visible session lifecycle (and normally unmounts
    // this sheet). Keep the fallback safe for standalone callers.
    if (onDiscard) onDiscard();
    else {
      session.discard();
      setStatus('Candidate sheet discarded. Generate a new local comparison when ready.');
    }
  };

  return <section aria-labelledby={`${groupId}-title`} className="cq-inline rounded border border-border bg-panel p-3">
    <h3 className="text-[13px] font-medium text-primary" id={`${groupId}-title`}>Compare Local Opacity Candidates</h3>
    <p className="mt-1 text-[11px] leading-4 text-muted">Each thumbnail was rendered locally in a disposable branch. Nothing changes until you select one and apply it.</p>
    {session.advisoryRanking ? <p className="mt-2 rounded border border-warn-border bg-warn-surface px-2 py-1 text-[11px] text-primary">Suggested order is advisory only. It cannot select or apply a candidate.</p> : null}
    {/*
      Container-driven columns (`.cq-grid-thumbs`, src/index.css): this sheet
      lives in the resizable Agent Run column, where the viewport `sm:`/`lg:`
      breakpoints are always/never true — the old classes meant a fixed two-up
      even at the column's 380px minimum.
    */}
    <div aria-label="Opacity candidates" className="cq-grid-thumbs mt-3 grid gap-2" role="radiogroup">
      {session.contactSheet.previews.map((preview, index) => {
        const checked = selectedIndex === index;
        const rank = advisoryRanks.get(index);
        return <label className="flex min-h-11 cursor-pointer flex-col gap-2 rounded border border-border bg-input p-2 text-left hover:bg-hover has-[:checked]:border-accent has-[:checked]:bg-accent-surface" key={preview.digest}>
          <img alt={`Local preview: ${opacityLabel(preview.value)}`} className="aspect-video w-full rounded border border-border object-contain" src={urls[index]} />
          <span className="flex items-center gap-2 text-[12px] text-primary"><input checked={checked} className="focus-ring" disabled={busy} name={groupId} onChange={() => setSelectedIndex(index)} type="radio" value={String(index)} /><span>{opacityLabel(preview.value)}</span>{rank ? <span className="ml-auto text-[10px] text-primary">Advisory #{rank}</span> : null}</span>
        </label>;
      })}
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50" disabled={selectedIndex === null || busy} onClick={() => void apply()} type="button">{busy ? 'Applying Selected Candidate…' : 'Apply Selected'}</button>
      <button className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50" disabled={busy} onClick={discard} type="button">Discard Candidate Sheet</button>
      <p className="text-[11px] text-muted">Applies one fresh, revision-checked, reversible local command.</p>
    </div>
    {status ? <p className="mt-2 text-[11px] text-secondary" role="status">{status}</p> : null}
  </section>;
}

export interface AgentProposalVariantContactSheetProps {
  readonly variants: readonly ProposalStrengthVariantEntryV1[];
  /**
   * Receives the chosen concrete variant. Selection hands the exact proposal
   * object back for the normal review/approve/execute flow — this sheet never
   * applies anything itself.
   */
  readonly onSelectVariant: (variant: ProposalStrengthVariantEntryV1) => void;
  readonly onDiscard?: () => void;
  /** Registers the exact Proposed option when the comparison opens. */
  readonly initialOptionRef?: (node: HTMLInputElement | null) => void;
  /** Direct callers retain native autofocus unless a handoff owner opts out. */
  readonly autoFocusInitial?: boolean;
  /** Local review target already derived for the proposal card. */
  readonly target?: string | null;
  /** Presentation-only relationship to the exact reviewed plan step. */
  readonly planRelation?: ProposalPlanRelation;
}

/** Local enum labels; never model-authored text. */
function optionTier(scalePercent: number): 'Subtle' | 'Proposed' | 'Strong' {
  if (scalePercent === 50) return 'Subtle';
  if (scalePercent === 100) return 'Proposed';
  return 'Strong';
}

function exactValue(value: ProposalStrengthVariantEntryV1['exactValues'][number]): string {
  return `${String(value.value)}${value.suffix ?? ''}`;
}

function optionSummary(variant: ProposalStrengthVariantEntryV1): string {
  const visible = variant.exactValues
    .slice(0, 2)
    .map((value) => `${value.label} ${exactValue(value)}`);
  const remaining = variant.exactValues.length - visible.length;
  return `${visible.join(' · ')}${remaining > 0 ? ` · +${countNoun(remaining, 'setting')}` : ''}`;
}

/**
 * A human-operated contact sheet of uncommitted strength-variant previews.
 * Every thumbnail was rendered in a disposable branch that has already been
 * restored; choosing a variant only nominates its concrete proposal for the
 * normal approve/execute flow.
 */
export function AgentProposalVariantContactSheet({
  autoFocusInitial = true,
  initialOptionRef,
  onDiscard,
  onSelectVariant,
  planRelation = 'none',
  target,
  variants,
}: AgentProposalVariantContactSheetProps) {
  const groupId = useId();
  const initialVariant =
    variants.find((variant) => variant.scalePercent === 100) ?? variants[0];
  const [selectedFingerprint, setSelectedFingerprint] = useState<string | null>(
    initialVariant?.fingerprint ?? null,
  );
  const selectedVariant =
    variants.find((variant) => variant.fingerprint === selectedFingerprint) ??
    initialVariant ??
    null;
  // Bounded preview bytes render as one selected data URL: no object-URL
  // lifecycle and no three-copy image wall on a phone-width decision surface.
  const selectedUrl = useMemo(
    () =>
      selectedVariant ? previewImageDataUrl(selectedVariant.preview) : null,
    [selectedVariant],
  );

  const choose = () => {
    if (!selectedVariant) return;
    // The host stages the swap and unmounts this sheet in the same commit;
    // its "variant staged" notice announces the outcome.
    onSelectVariant(selectedVariant);
  };

  return (
    <section
      aria-labelledby={`${groupId}-title`}
      className="cq-inline rounded border border-border bg-panel p-3"
    >
      <h3
        className="text-[13px] font-medium text-primary"
        id={`${groupId}-title`}
      >
        Compare Options
      </h3>
      <p className="mt-1 text-[12px] leading-5 text-muted">
        Choose how strong this edit should be. Every option was rendered locally
        and rolled back. Previewing or choosing changes nothing; approval stays
        separate.
      </p>
      {target ? (
        <p className="mt-2 text-[11px] leading-4 text-secondary">
          <span className="font-medium text-primary">Target: </span>
          {target}
        </p>
      ) : null}
      {selectedVariant && selectedUrl ? (
        <figure className="mt-3 rounded border border-border bg-input p-2">
          <img
            alt={`Uncommitted local preview: ${optionTier(selectedVariant.scalePercent)}, ${optionSummary(selectedVariant)}`}
            className="max-h-56 w-full rounded bg-canvas object-contain"
            src={selectedUrl}
          />
          <figcaption className="numeric mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted">
            <span>{optionTier(selectedVariant.scalePercent)} option</span>
            <span className="whitespace-nowrap">
              {selectedVariant.preview.width} × {selectedVariant.preview.height} px
            </span>
          </figcaption>
        </figure>
      ) : null}
      <fieldset className="mt-3">
        <legend className="text-[11px] font-medium text-secondary">
          Edit options
        </legend>
        <div className="cq-grid-options mt-2 grid gap-2">
          {variants.map((variant, index) => {
            const checked =
              selectedVariant?.fingerprint === variant.fingerprint;
            const tier = optionTier(variant.scalePercent);
            const summary = optionSummary(variant);
            const isInitial = variant === initialVariant;
            return (
              <label
                className="flex min-h-11 cursor-pointer flex-col gap-1 rounded border border-border bg-input p-2 text-left transition-colors duration-150 ease-pro hover:bg-hover has-[:checked]:border-accent has-[:checked]:bg-accent-surface has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
                data-agent-proposal-option={tier.toLowerCase()}
                key={variant.fingerprint}
              >
                <span className="flex items-start gap-2">
                  <input
                    aria-label={`${tier}, ${summary}`}
                    autoFocus={autoFocusInitial && isInitial}
                    checked={checked}
                    className="focus-ring mt-0.5"
                    data-option-index={index}
                    name={groupId}
                    onChange={() =>
                      setSelectedFingerprint(variant.fingerprint)
                    }
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                        onDiscard?.();
                        return;
                      }
                      if (
                        event.key !== 'ArrowRight' &&
                        event.key !== 'ArrowDown' &&
                        event.key !== 'ArrowLeft' &&
                        event.key !== 'ArrowUp'
                      )
                        return;
                      event.preventDefault();
                      const delta =
                        event.key === 'ArrowRight' || event.key === 'ArrowDown'
                          ? 1
                          : -1;
                      const nextIndex =
                        (index + delta + variants.length) % variants.length;
                      const next = variants[nextIndex];
                      if (!next) return;
                      setSelectedFingerprint(next.fingerprint);
                      event.currentTarget
                        .closest('fieldset')
                        ?.querySelector<HTMLInputElement>(
                          `[data-option-index="${nextIndex}"]`,
                        )
                        ?.focus();
                    }}
                    ref={isInitial ? initialOptionRef : undefined}
                    type="radio"
                    value={String(index)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-1 text-[12px] font-medium text-primary">
                      <span>{tier}</span>
                      {checked ? (
                        <span className="text-[10px] text-secondary">
                          Selected
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block break-words text-[11px] leading-4 text-secondary">
                      {summary}
                    </span>
                  </span>
                </span>
                <span className="pl-6 text-[10px] leading-4 text-muted">
                  {variant.scalePercent === 100
                    ? 'Exact proposed values'
                    : `${variant.scalePercent}% of the proposed change`}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {selectedVariant ? (
        <section
          aria-label="Selected option exact values"
          className="mt-3 rounded border border-border bg-panel-raised p-2"
        >
          <h4 className="text-[11px] font-medium text-primary">
            Exact values for {optionTier(selectedVariant.scalePercent)}
          </h4>
          <dl className="mt-1 space-y-1 text-[11px] text-secondary">
            {selectedVariant.exactValues.map((value) => (
              <div
                className="flex items-baseline justify-between gap-3"
                key={value.parameter}
              >
                <dt>{value.label}</dt>
                <dd className="numeric break-words text-right text-primary">
                  {exactValue(value)}
                </dd>
              </div>
            ))}
          </dl>
          {planRelation !== 'none' ? (
            <p className="mt-2 text-[11px] leading-4 text-secondary">
              {planRelation === 'departed'
                ? 'These values are outside the reviewed plan. Any approval ends that plan and uses ordinary one-at-a-time limits.'
                : selectedVariant.scalePercent === 100
                  ? 'This keeps the reviewed plan unchanged.'
                  : 'If you approve this different value, the reviewed plan will end and ordinary one-at-a-time limits will apply.'}
            </p>
          ) : null}
        </section>
      ) : null}
      <div className="sticky bottom-0 -mx-3 -mb-3 mt-3 grid gap-2 border-t border-border bg-panel p-3">
        <button
          className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50"
          disabled={!selectedVariant}
          onClick={choose}
          type="button"
        >
          {selectedVariant
            ? `Use ${optionTier(selectedVariant.scalePercent)} · ${optionSummary(selectedVariant)}`
            : 'Use This Option'}
        </button>
        <button
          className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover"
          onClick={() => onDiscard?.()}
          type="button"
        >
          Back to Proposal
        </button>
        <p className="text-[11px] leading-4 text-muted">
          Choosing returns to proposal review. Approve remains the only way to
          apply the edit.
        </p>
      </div>
    </section>
  );
}
