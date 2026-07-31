import { forwardRef } from "react";

import type { AiTreatmentPlanComparisonResult } from "./aiTreatmentPlanChanges";

export interface AiTreatmentPlanChangesCardProps {
  comparison: AiTreatmentPlanComparisonResult;
  stage: "plan-ready" | "review";
}

const changeCopy: Record<AiTreatmentPlanComparisonResult["changes"][number]["change"], string> = {
  added: "Added",
  removed: "Removed",
  reordered: "Reordered",
  replaced: "Changed",
  unchanged: "Unchanged",
};

function unknownCopy(value: boolean | "unknown", changed: string, unchanged: string): string {
  return value === "unknown" ? "Not available for one or both plans" : value ? changed : unchanged;
}

/** Displays only the comparison model's intentionally safe, local summary. */
export const AiTreatmentPlanChangesCard = forwardRef<
  HTMLElement,
  AiTreatmentPlanChangesCardProps
>(function AiTreatmentPlanChangesCard({ comparison, stage }, ref) {
  const unchanged = comparison.overall === "unchanged";
  return (
    <section
      aria-describedby="ai-treatment-plan-changes-summary"
      aria-labelledby="ai-treatment-plan-changes-title"
      className="focus-ring min-w-0 rounded border border-border bg-input p-3 text-[12px] [overflow-wrap:anywhere]"
      ref={ref}
      tabIndex={-1}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 className="min-w-0 font-medium text-primary" id="ai-treatment-plan-changes-title">Plan Changes</h3>
        <span className="rounded border border-border px-2 py-0.5 text-[10px] text-secondary">Local Only</span>
        <span className="rounded border border-border px-2 py-0.5 text-[10px] text-secondary">Advisory</span>
        <span className="rounded border border-border px-2 py-0.5 text-[10px] text-secondary">Unverified</span>
      </div>
      <p
        className="mt-2 min-h-11 text-secondary"
        id="ai-treatment-plan-changes-summary"
      >
        {unchanged ? "No Semantic Changes from the previous plan reviewed in this workspace." : "This current plan differs from the previous plan reviewed in this workspace."}
        {" "}{stage === "plan-ready"
          ? "No prior canary carries forward. Run a fresh disposable local canary for the current plan."
          : "The canary shown below is fresh and bound to the current plan. This comparison carries no approval or evidence."}
      </p>
      <details className="mt-2 min-w-0 text-secondary">
        <summary className="focus-ring min-h-11 cursor-pointer py-2">View Safe Change Summary</summary>
        <dl className="space-y-1 pb-1">
          <div><dt className="inline font-medium text-primary">Selected sources: </dt><dd className="inline">{comparison.sources.previousHandles + comparison.sources.previousSnapshots} → {comparison.sources.currentHandles + comparison.sources.currentSnapshots}</dd></div>
          <div><dt className="inline font-medium text-primary">Targets: </dt><dd className="inline">{comparison.targets.retained} retained, {comparison.targets.added} added, {comparison.targets.removed} removed</dd></div>
          <div><dt className="inline font-medium text-primary">Representative target: </dt><dd className="inline">{unknownCopy(comparison.targets.representativeChanged, "Changed", "Unchanged")}</dd></div>
          <div><dt className="inline font-medium text-primary">Plan origin: </dt><dd className="inline">{comparison.origin.planChanged ? "Changed" : "Unchanged"}</dd></div>
          <div><dt className="inline font-medium text-primary">Prompt mode: </dt><dd className="inline">{unknownCopy(comparison.origin.promptChanged, "Changed", "Unchanged")}</dd></div>
          <div><dt className="inline font-medium text-primary">Planning effort: </dt><dd className="inline">{unknownCopy(comparison.origin.effortChanged, "Changed", "Unchanged")}</dd></div>
        </dl>
        {comparison.changes.length ? <ol className="mt-2 list-decimal space-y-1 pl-5">{comparison.changes.map((change) => <li key={`${change.ordinal}-${change.label}-${change.change}`}>{changeCopy[change.change]} step {change.ordinal}: {change.label}</li>)}</ol> : <p className="mt-2">No recipe-step changes were identified.</p>}
      </details>
    </section>
  );
});
