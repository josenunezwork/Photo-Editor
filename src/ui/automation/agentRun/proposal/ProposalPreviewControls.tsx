import { useId } from 'react';

import type { ProposalStrengthVariantEntryV1 } from '@/automationRuntime/proposalPreviewCoordinator';
import { AgentProposalVariantContactSheet } from '@/ui/automation/agentRun/AgentCandidateContactSheet';
import type { ProposalPlanRelation } from '@/ui/automation/agentRun/workspace/types';
import {
  AGENT_PROPOSAL_PREVIEW_ALT_COPY,
  AGENT_PROPOSAL_PREVIEW_APPROVAL_COPY,
  AGENT_PROPOSAL_PREVIEW_NO_AUTHORITY_COPY,
} from '@/ui/automation/agentRun/workspace/copy';

/** The bounded raster one local preview branch produced, never committed. */
export type ProposalPreviewImage = Readonly<{
  dataUrl: string;
  width: number;
  height: number;
}>;

/**
 * The local preview affordances on one proposal review card. They exist only
 * for the closed non-destructive previewable families, which is why the caller
 * mounts this solely when the pending review carries a preview request.
 *
 * Presentation only: every render happens in a disposable branch the
 * coordinator restores, so nothing here applies an edit, consumes run budget,
 * or grants approval. The proposal review's Approve action remains the only
 * path to a committed change.
 *
 * IMP30 lane D presentation. Nothing in this card can change the document, so
 * it deliberately stays the quietest block on the decision surface: plain
 * panel, no accent, no destructive vocabulary. The only change is legibility —
 * the reassurance that a preview commits nothing was set in 10px, below the
 * foundation's smallest step, in the one card whose whole job is to say so.
 */
export function ProposalPreviewControls({
  busy,
  compareOptionsRef,
  image,
  localCanvasRoute = false,
  comparisonAvailable = true,
  notice,
  onCompareOptions,
  onPreview,
}: {
  readonly busy: boolean;
  /** Focus-registry binder for the Compare Options button. */
  readonly compareOptionsRef: (node: HTMLButtonElement | null) => void;
  readonly image: ProposalPreviewImage | null;
  /** A live canvas preview replaces the disposable branch button and thumbnail. */
  readonly localCanvasRoute?: boolean;
  /** The coordinator must admit at least two exact fixed variants. */
  readonly comparisonAvailable?: boolean;
  readonly notice: string | null;
  readonly onCompareOptions: () => unknown;
  readonly onPreview: () => unknown;
}) {
  const descriptionId = useId();
  if (localCanvasRoute && !comparisonAvailable && !busy && !notice) return null;
  return (
    <section
      aria-label="Local proposal preview"
      className="mt-3 rounded border border-border bg-panel p-3"
    >
      <div className="flex flex-wrap gap-2">
        {localCanvasRoute ? null : (
          <button
            aria-describedby={localCanvasRoute ? undefined : descriptionId}
            className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
            disabled={busy}
            onClick={() => void onPreview()}
            type="button"
          >
            Preview
          </button>
        )}
        {comparisonAvailable ? (
          <button
            aria-describedby={localCanvasRoute ? undefined : descriptionId}
            className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
            disabled={busy}
            onClick={() => void onCompareOptions()}
            ref={compareOptionsRef}
            type="button"
          >
            Compare Options
          </button>
        ) : null}
      </div>
      {localCanvasRoute ? null : (
        <p className="mt-2 text-[12px] leading-5 text-muted" id={descriptionId}>
          {AGENT_PROPOSAL_PREVIEW_NO_AUTHORITY_COPY}
        </p>
      )}
      {busy ? (
        <p className="mt-2 text-[12px] leading-5 text-secondary" role="status">
          Rendering local preview…
        </p>
      ) : null}
      {image && !localCanvasRoute ? (
        <>
          <img
            alt={AGENT_PROPOSAL_PREVIEW_ALT_COPY}
            className="mt-3 max-h-44 w-full rounded border border-border bg-canvas object-contain"
            src={image.dataUrl}
          />
          <p className="numeric mt-2 text-[12px] leading-5 text-muted">
            {/*
              The dimensions are one value: at the Agent Run column's 380px
              minimum, JSX whitespace between `{image.width}` and `px` let a
              line break land inside "476 × 152 px". The nowrap span makes the
              whole value+unit pair unbreakable; the sentence still wraps at
              its ordinary word boundaries.
            */}
            Uncommitted preview:{' '}
            <span className="whitespace-nowrap">
              {image.width} × {image.height} px
            </span>
            . {AGENT_PROPOSAL_PREVIEW_APPROVAL_COPY}
          </p>
        </>
      ) : null}
      {notice ? (
        <p className="mt-2 text-[12px] leading-5 text-secondary" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}

/**
 * The exact-options sheet for one proposal. It may hand focus to its Proposed
 * radio when ready and returns to Compare Options when it is dismissed.
 *
 * Choosing a variant only swaps which exact proposal object is under review;
 * it never approves one.
 */
export function ProposalOptionsSheet({
  autoFocusInitial = true,
  initialOptionRef,
  onDiscard,
  onSelectVariant,
  planRelation,
  target,
  variants,
}: {
  /** Focus-registry binder for the initially selected Proposed option. */
  readonly initialOptionRef: (node: HTMLInputElement | null) => void;
  /** Native autofocus remains available to direct callers. */
  readonly autoFocusInitial?: boolean;
  readonly onDiscard: () => void;
  readonly onSelectVariant: (variant: ProposalStrengthVariantEntryV1) => void;
  readonly planRelation: ProposalPlanRelation;
  readonly target: string | null;
  readonly variants: readonly ProposalStrengthVariantEntryV1[];
}) {
  return (
    <div className="mt-3">
      <AgentProposalVariantContactSheet
        autoFocusInitial={autoFocusInitial}
        initialOptionRef={initialOptionRef}
        onDiscard={onDiscard}
        onSelectVariant={onSelectVariant}
        planRelation={planRelation}
        target={target}
        variants={variants}
      />
    </div>
  );
}
