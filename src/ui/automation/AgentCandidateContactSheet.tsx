import { useEffect, useId, useMemo, useState } from "react";

import type {
  ActiveLayerOpacityCandidateSession,
  ParameterCandidateApplyResult,
} from "@/app/parameterCandidateCoordinator";
import {
  previewImageDataUrl,
  type ProposalStrengthVariantEntryV1,
} from "@/app/proposalPreviewCoordinator";

export interface AgentCandidateContactSheetProps {
  readonly session: ActiveLayerOpacityCandidateSession;
  readonly onApplied?: (result: Extract<ParameterCandidateApplyResult, { readonly code: "applied" }>) => void;
  readonly onDiscard?: () => void;
}

function opacityLabel(value: unknown): string {
  return typeof value === "number" ? `${Math.round(value * 100)}% opacity` : String(value);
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
      if (result.code === "applied") {
        setStatus(`Applied ${Math.round(result.opacity * 100)}% opacity as one reversible local edit.`);
        onApplied?.(result);
      } else if (result.code === "selection-stale" || result.code === "document-changed") {
        setStatus("The document changed while you reviewed these previews. Generate a new contact sheet.");
      } else {
        setStatus("The selected preview could not be applied. No additional edit was made.");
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
      setStatus("Candidate sheet discarded. Generate a new local comparison when ready.");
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
          <span className="flex items-center gap-2 text-[12px] text-primary"><input checked={checked} className="focus-ring" name={groupId} onChange={() => setSelectedIndex(index)} type="radio" value={String(index)} /><span>{opacityLabel(preview.value)}</span>{rank ? <span className="ml-auto text-[10px] text-primary">Advisory #{rank}</span> : null}</span>
        </label>;
      })}
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button className="focus-ring min-h-11 rounded bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50" disabled={selectedIndex === null || busy} onClick={() => void apply()} type="button">{busy ? "Applying Selected Candidate…" : "Apply Selected"}</button>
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
}

/** Local, enum-driven strength label; never model-authored text. */
function strengthLabel(scalePercent: number): string {
  return scalePercent === 100 ? "Proposed strength (100%)" : `${scalePercent}% strength`;
}

/**
 * A human-operated contact sheet of uncommitted strength-variant previews.
 * Every thumbnail was rendered in a disposable branch that has already been
 * restored; choosing a variant only nominates its concrete proposal for the
 * normal approve/execute flow.
 */
export function AgentProposalVariantContactSheet({ variants, onSelectVariant, onDiscard }: AgentProposalVariantContactSheetProps) {
  const groupId = useId();
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  // Bounded preview bytes render as data URLs: no object-URL lifecycle to revoke.
  const urls = useMemo(
    () => variants.map((variant) => previewImageDataUrl(variant.preview)),
    [variants],
  );

  const choose = () => {
    if (selectedIndex === null) return;
    const variant = variants[selectedIndex];
    if (!variant) return;
    // The host stages the swap and unmounts this sheet in the same commit;
    // its "variant staged" notice announces the outcome.
    onSelectVariant(variant);
  };

  return <section aria-labelledby={`${groupId}-title`} className="cq-inline rounded border border-border bg-panel p-3">
    <h3 className="text-[13px] font-medium text-primary" id={`${groupId}-title`}>Compare Proposal Strength Previews</h3>
    <p className="mt-1 text-[11px] leading-4 text-muted">Each thumbnail was rendered locally in a disposable branch and discarded. Choosing a strength only selects that exact proposal for normal review — it applies nothing.</p>
    {/* Container-driven for the same reason as the opacity sheet above. */}
    <div aria-label="Strength variants" className="cq-grid-thumbs mt-3 grid gap-2" role="radiogroup">
      {variants.map((variant, index) => {
        const checked = selectedIndex === index;
        return <label className="flex min-h-11 cursor-pointer flex-col gap-2 rounded border border-border bg-input p-2 text-left hover:bg-hover has-[:checked]:border-accent has-[:checked]:bg-accent-surface" key={variant.fingerprint}>
          <img alt={`Local preview: ${strengthLabel(variant.scalePercent)}`} className="aspect-video w-full rounded border border-border object-contain" src={urls[index]} />
          <span className="flex items-center gap-2 text-[12px] text-primary"><input aria-label={strengthLabel(variant.scalePercent)} checked={checked} className="focus-ring" name={groupId} onChange={() => setSelectedIndex(index)} type="radio" value={String(index)} /><span>{strengthLabel(variant.scalePercent)}</span></span>
        </label>;
      })}
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button className="focus-ring min-h-11 rounded bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50" disabled={selectedIndex === null} onClick={choose} type="button">Choose Selected Strength</button>
      <button className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover" onClick={() => onDiscard?.()} type="button">Discard Strength Previews</button>
      <p className="text-[11px] text-muted">The chosen proposal still goes through normal review and approval.</p>
    </div>
  </section>;
}
