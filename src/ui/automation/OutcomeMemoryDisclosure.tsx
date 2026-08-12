import type { ChangeEvent } from "react";

import {
  OUTCOME_ASSET_CLASSES,
  OUTCOME_EFFECTS,
  OUTCOME_TASK_PACKS,
  type OutcomeTaskProfileV1,
} from "@/lib/automation/project/memory";

export interface OutcomeMemoryDisclosureProps {
  readonly consented: boolean;
  readonly disabled?: boolean;
  readonly onConsentChange: (consented: boolean) => void;
  readonly onProfileChange: (profile: OutcomeTaskProfileV1) => void;
  readonly profile: OutcomeTaskProfileV1;
}

/** A per-request, local-only disclosure. These examples can guide a plan but never select or run an action. */
export function OutcomeMemoryDisclosure({ consented, disabled = false, onConsentChange, onProfileChange, profile }: OutcomeMemoryDisclosureProps) {
  const update = (event: ChangeEvent<HTMLSelectElement>) => {
    const key = event.currentTarget.name;
    const value = event.currentTarget.value;
    if (key === "taskPack") onProfileChange({ ...profile, taskPack: value as OutcomeTaskProfileV1["taskPack"] });
    if (key === "assetClass") onProfileChange({ ...profile, assetClass: value as OutcomeTaskProfileV1["assetClass"] });
    if (key === "complexity") onProfileChange({ ...profile, complexity: value as OutcomeTaskProfileV1["complexity"] });
  };
  return (
    <fieldset className="rounded border border-border bg-input p-3 text-[11px] leading-4">
      <legend className="px-1 text-[12px] font-medium">Optional Local Outcome Memory</legend>
      <p className="text-secondary" id="outcome-memory-profile-scope">Local-only by default. Choose a typed task profile locally; it does not use or store your goal text.</p>
      {/*
        Each select is described by the scope sentence above rather than by the
        consent copy below it. The audit pointed these three at
        `outcome-memory-disclosure`, which is the *checkbox's* description — it
        explains what sending costs, not what choosing a profile does, and a
        person on a screen reader would hear a consent notice while picking an
        asset class. The sentence that answers "what does this control do" is
        the one that is now programmatically attached.
      */}
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <label>Task pack<select aria-describedby="outcome-memory-profile-scope" className="mt-1 min-h-11 w-full rounded border border-border bg-panel p-2" disabled={disabled} name="taskPack" onChange={update} value={profile.taskPack}>{OUTCOME_TASK_PACKS.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label>Asset class<select aria-describedby="outcome-memory-profile-scope" className="mt-1 min-h-11 w-full rounded border border-border bg-panel p-2" disabled={disabled} name="assetClass" onChange={update} value={profile.assetClass}>{OUTCOME_ASSET_CLASSES.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label>Complexity<select aria-describedby="outcome-memory-profile-scope" className="mt-1 min-h-11 w-full rounded border border-border bg-panel p-2" disabled={disabled} name="complexity" onChange={update} value={profile.complexity}><option value="simple">simple</option><option value="moderate">moderate</option><option value="complex">complex</option></select></label>
      </div>
      <p className="mt-2 text-muted">Effects: {profile.effects.join(", ")}. At most three compact anonymized action/outcome summaries can be sent only when you check the disclosure below.</p>
      <label className="mt-3 flex items-start gap-2 rounded border border-border p-2 text-[12px] text-primary">
        <input aria-describedby="outcome-memory-disclosure" checked={consented} disabled={disabled} onChange={(event) => onConsentChange(event.target.checked)} type="checkbox" />
        <span id="outcome-memory-disclosure">Send these anonymized action/outcome summaries to the configured companion for this one planning request. They contain no goal text, pixels, previews, names, IDs, coordinates, source digests, provider output, reasoning, or authority. They cannot select an action or bypass plan review and consent.</span>
      </label>
    </fieldset>
  );
}

export const DEFAULT_OUTCOME_MEMORY_PROFILE: OutcomeTaskProfileV1 = Object.freeze({
  taskPack: "general-layer-polish", assetClass: "unknown", effects: Object.freeze(["layer-properties"] as const), complexity: "moderate",
});
