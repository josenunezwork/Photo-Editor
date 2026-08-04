import type { ProposalStrengthVariantEntryV1 } from "@/app/proposalPreviewCoordinator";
import { AgentProposalVariantContactSheet } from "../AgentCandidateContactSheet";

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
 * or grants approval. Approving the proposal above remains the only path to a
 * committed change.
 */
export function ProposalPreviewControls({
  busy,
  compareStrengthsRef,
  image,
  notice,
  onCompareStrengths,
  onPreview,
}: {
  readonly busy: boolean;
  /** Focus-registry binder for the Compare Strengths button. */
  readonly compareStrengthsRef: (node: HTMLButtonElement | null) => void;
  readonly image: ProposalPreviewImage | null;
  readonly notice: string | null;
  readonly onCompareStrengths: () => unknown;
  readonly onPreview: () => unknown;
}) {
  return (
    <section
      aria-label="Local proposal preview"
      className="mt-2 rounded border border-border bg-panel p-2"
    >
      <div className="flex flex-wrap gap-2">
        <button
          className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          disabled={busy}
          onClick={() => void onPreview()}
          type="button"
        >
          Preview
        </button>
        <button
          className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          disabled={busy}
          onClick={() => void onCompareStrengths()}
          ref={compareStrengthsRef}
          type="button"
        >
          Compare Strengths
        </button>
      </div>
      <p className="mt-1 text-[10px] leading-4 text-muted">
        Previews render locally in a disposable branch that is
        restored before anything else happens. They apply nothing
        and consume no run budget.
      </p>
      {busy ? (
        <p
          className="mt-1 text-[11px] text-secondary"
          role="status"
        >
          Rendering local preview…
        </p>
      ) : null}
      {image ? (
        <>
          <img
            alt="Uncommitted local preview of this proposal"
            className="mt-2 max-h-44 w-full rounded border border-border bg-canvas object-contain"
            src={image.dataUrl}
          />
          <p className="mt-1 text-[10px] leading-4 text-muted">
            Uncommitted preview: {image.width} ×{" "}
            {image.height} px. Approving above is
            still the only way to apply this edit.
          </p>
        </>
      ) : null}
      {notice ? (
        <p
          className="mt-1 text-[11px] leading-4 text-secondary"
          role="status"
        >
          {notice}
        </p>
      ) : null}
    </section>
  );
}

/**
 * The strength contact sheet for one proposal, wrapped in the focusable
 * container the workspace hands focus to when the sheet mounts (and hands back
 * to Compare Strengths when it is discarded).
 *
 * Choosing a variant only swaps which exact proposal object is under review;
 * it never approves one.
 */
export function StrengthVariantSheet({
  containerRef,
  onDiscard,
  onSelectVariant,
  variants,
}: {
  /** Focus-registry binder for the sheet's roving container. */
  readonly containerRef: (node: HTMLDivElement | null) => void;
  readonly onDiscard: () => void;
  readonly onSelectVariant: (variant: ProposalStrengthVariantEntryV1) => void;
  readonly variants: readonly ProposalStrengthVariantEntryV1[];
}) {
  return (
    <div
      className="focus-ring mt-2 rounded"
      ref={containerRef}
      tabIndex={-1}
    >
      <AgentProposalVariantContactSheet
        onDiscard={onDiscard}
        onSelectVariant={onSelectVariant}
        variants={variants}
      />
    </div>
  );
}
