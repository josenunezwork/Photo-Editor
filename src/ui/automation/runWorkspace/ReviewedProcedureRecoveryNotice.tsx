import type { ReviewedProcedureV3RunPresentation } from "@/app/reviewedProcedureV3RunCoordinator";

type ReviewedProcedureRecoveryNoticeProps = Readonly<{
  busy: boolean;
  onRevert: () => void;
  presentation: ReviewedProcedureV3RunPresentation;
}>;

/** Recovery state from the separate Reviewed Procedure authority boundary. */
export function ReviewedProcedureRecoveryNotice({
  busy,
  onRevert,
  presentation,
}: ReviewedProcedureRecoveryNoticeProps) {
  if (presentation.phase === "recovery-required") {
    return (
      <section
        aria-label="Reviewed Procedure recovery"
        className="mt-2 rounded border border-danger/50 bg-panel p-2 text-[11px] leading-4 text-secondary"
        role="status"
      >
        <p className="font-medium text-primary">
          A previous Reviewed Procedure run needs exact recovery.
        </p>
        <p className="mt-1">
          Further Gemini and Procedure acquisition is blocked. Revert the exact
          native History span, or inspect History if recovery becomes
          quarantined.
        </p>
        <button
          className="focus-ring mt-2 min-h-11 rounded border border-danger/60 px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45"
          disabled={busy}
          onClick={onRevert}
          type="button"
        >
          {busy ? "Reverting Exact Native Edit…" : "Revert Exact Native Edit"}
        </button>
      </section>
    );
  }

  if (presentation.phase === "quarantined") {
    return (
      <p
        className="mt-2 rounded border border-danger/50 bg-panel p-2 text-[11px] leading-4 text-secondary"
        role="status"
      >
        Reviewed Procedure recovery was quarantined because the exact History
        witness drifted or reverted only partially. Inspect History before any
        further automation.
      </p>
    );
  }

  return null;
}
