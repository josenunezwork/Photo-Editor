import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { ProjectMethodInspectorViewControls, ProjectMethodInspectorViewport, type InspectorMode, type InspectorSide, type InspectorViewportCandidate } from './ProjectMethodInspectorViewport';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';
import type { ProjectMethodGuides } from './projectMethodGuides';

/** Reads the prepared draft for one photo; null when it is missing or no longer matches the row. */
export type ProjectMethodInspectorDraftReader = (ordinal: number) => Promise<LocalMethodCandidate | null>;

/** The draft's pixels on the draft's own grid, so Before and After stay registered. */
function draftViewport(candidate: LocalMethodCandidate): InspectorViewportCandidate {
  const { preview, transform } = candidate;
  const q = preview.width / candidate.width;
  return {
    width: preview.width, height: preview.height, source: candidate.source, preview,
    transform: { scale: transform.scale * q, translateX: transform.translateX * q, translateY: transform.translateY * q },
  };
}

/**
 * What the inspector shows when no full-size raster exists: the pixels the card already has. A result that was never
 * a draft (a 600 px Look) is its own full size; a true draft says so and cannot go to 100%.
 */
export function ProjectMethodInspectorDraft({ ordinal, read, mode, side, controlsSlot, onMode, onSide, guides, reference = null, splitShare, onSplitShare }: {
  readonly ordinal: number;
  readonly read?: ProjectMethodInspectorDraftReader;
  readonly mode: InspectorMode;
  readonly side: InspectorSide;
  readonly controlsSlot: HTMLElement | null;
  readonly onMode: (mode: InspectorMode) => void;
  readonly onSide: (side: InspectorSide) => void;
  readonly guides: ProjectMethodGuides | null;
  /** The Reference item, shown disabled: a draft cannot sit beside a full-size result. */
  readonly reference?: { readonly disabledReason?: string } | null;
  readonly splitShare?: number;
  readonly onSplitShare?: (share: number) => void;
}) {
  const [draft, setDraft] = useState<LocalMethodCandidate | null | undefined>(undefined);
  // The caller's reader is a fresh closure each render; only the photo decides when to read again.
  const reader = useRef(read);
  reader.current = read;
  useEffect(() => {
    let active = true;
    const load = reader.current;
    if (!load) { setDraft(null); return; }
    void load(ordinal).then(value => { if (active) setDraft(value); }).catch(() => { if (active) setDraft(null); });
    return () => { active = false; };
  }, [ordinal]);
  const viewport = useMemo(() => draft ? draftViewport(draft) : null, [draft]);
  if (draft === undefined) return <p className="wait-quiet p-4 text-[13px]" role="status">{COPY.loading}</p>;
  if (!draft || !viewport) return <p className="p-4 text-[13px]" role="status">{COPY.noPreview}</p>;
  const fullSize = !draft.deferredRaster;
  const shown = fullSize ? mode : 'fit';
  return <div className="relative flex min-h-0 flex-1 flex-col">
    {controlsSlot ? createPortal(<ProjectMethodInspectorViewControls allowSplit mode={shown} side={side} onMode={onMode} onSide={onSide}
      actualDisabledReason={fullSize ? undefined : COPY.draftOnly} reference={reference} />, controlsSlot) : null}
    <ProjectMethodInspectorViewport candidate={viewport} guides={guides} mode={shown} onSplitShare={onSplitShare} side={side} splitShare={splitShare} />
    <p className="pointer-events-none absolute bottom-2 left-2 rounded-full bg-[var(--bg-floating)] px-2 py-0.5 text-[11px] leading-4 text-secondary backdrop-blur-sm" data-inspector-meta>
      {fullSize ? COPY.shownAtFullSize(viewport.width, viewport.height) : COPY.draftOnly}
    </p>
  </div>;
}
