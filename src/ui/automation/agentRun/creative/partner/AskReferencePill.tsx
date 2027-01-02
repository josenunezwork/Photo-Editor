import { X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { dimensionText } from '@/lib/shell/copyFormat';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { leaveGhost, MOTION_EASE, MOTION_MS, motionStill } from '@/ui/primitives/motion';
import { AskTip } from './AskTip';
import { ASK_REFERENCE_ATTACHMENT_COPY, ASK_REFERENCE_USES, askReferenceRouteLine, type AskReferenceRoute, type AskReferenceUse } from './askReferenceAttachmentState';
import { ASK_REFERENCE_DROP_COPY } from './askReferenceDropCopy';

/** No motion in a hidden tab or under reduced motion. */
function stillMotion(): boolean {
  return (typeof document !== 'undefined' && document.hidden) || motionStill();
}

export interface AskReferencePillProps {
  /** `reading` from the moment a file is handed over until its size is read; `ready` once it is attached. */
  readonly state: 'reading' | 'ready';
  readonly name: string;
  readonly previewUrl: string | null;
  /** Pixel size; 0 where the browser could not decode it, in which case no size is shown. */
  readonly width: number;
  readonly height: number;
  readonly unused: boolean;
  readonly disabled: boolean;
  readonly onRemove: () => void;
  /**
   * Where Send would take the box's words, read by the host from the same values as its route line. Known, it replaces
   * the size as the second line (`ASK_REFERENCE_DROP_COPY.sent` or `stays`); left out or null, nothing is said.
   */
  readonly route?: AskReferenceRoute;
  /** Offers the three uses under the pill; each tap reports its use and the composer writes the sentence. */
  readonly onUse?: (use: AskReferenceUse) => void;
  /** Which uses to offer; left out, all of them. */
  readonly uses?: readonly AskReferenceUse[];
  /** The use last chosen, shown pressed. */
  readonly use?: AskReferenceUse | null;
}

const TILE = 'relative block h-9 w-9 shrink-0 overflow-hidden rounded bg-input after:pointer-events-none after:absolute after:inset-0 after:rounded after:shadow-[inset_0_0_0_1px_var(--tile-edge)] after:content-[\'\']';

/**
 * The attached reference image in Ask's composer. It is one element from the moment a file is handed over: a sheen
 * tile with the file's name while the size is read, then the thumbnail, name and size. Keeping one instance across
 * that change is what stops the pill from arriving twice; the composer must render it in one place for both states.
 */
export function AskReferencePill({ state, name, previewUrl, width, height, unused, disabled, onRemove, route, onUse, uses = ASK_REFERENCE_USES, use = null }: AskReferencePillProps) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  // Set when a read settles, spent by the thumbnail's first paint, so only a read that just finished fades in.
  const fadeIn = useRef(false);
  const previousState = useRef(state);
  const [fading, setFading] = useState(false);
  const [unusedOpen, setUnusedOpen] = useState(false);

  useLayoutEffect(() => {
    const pill = pillRef.current;
    if (!pill || typeof pill.animate !== 'function' || stillMotion()) return;
    const arrival = pill.animate([{ transform: 'scale(0.9)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: MOTION_MS.swap, easing: MOTION_EASE.out });
    return () => arrival.cancel();
  }, []);

  // Removal (or the engine taking the image): an inert copy of the row fades away in the composer while the real
  // one goes at once. Layout cleanup runs before React removes the row, so it is still laid out here.
  useLayoutEffect(() => {
    const row = rowRef.current;
    return () => {
      if (!row?.isConnected || stillMotion()) return;
      // Motion must never break the removal: a failure only means no fade.
      try { leaveGhost(row); } catch { /* no fade */ }
    };
  }, []);

  useLayoutEffect(() => {
    if (previousState.current === 'reading' && state === 'ready') fadeIn.current = true;
    if (state === 'reading') fadeIn.current = false;
    previousState.current = state;
  }, [state]);

  useLayoutEffect(() => {
    const image = imageRef.current;
    if (state !== 'ready' || !image || !fadeIn.current) return;
    fadeIn.current = false;
    if (typeof image.animate !== 'function' || stillMotion()) return;
    setFading(true);
    const fade = image.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.swap, easing: MOTION_EASE.out });
    fade.onfinish = () => setFading(false);
    return () => { fade.cancel(); setFading(false); };
  }, [state, previewUrl]);

  useEffect(() => {
    if (!unused) { setUnusedOpen(false); return; }
    if (stillMotion() || typeof requestAnimationFrame !== 'function') { setUnusedOpen(true); return; }
    const frame = requestAnimationFrame(() => setUnusedOpen(true));
    return () => cancelAnimationFrame(frame);
  }, [unused]);

  const ready = state === 'ready';
  // The unused line below already says the image stayed here. A route to the engine is news about the next Send and stays.
  const showsUnused = ready && unused && route !== 'ask' && route !== 'ask-unsaid';
  const routeLine = ready && !(unused && route === 'device') ? askReferenceRouteLine(route) : null;
  const showSize = ready && routeLine === null && width > 0 && height > 0;
  const showUses = ready && onUse !== undefined;
  return <>
    <div ref={rowRef} className="flex min-w-0 px-3 pt-2" data-ask-reference-pill-row="true">
      {/* Only the attached pill carries data-ask-reference-pill; a file still being read is not attached yet. */}
      <span ref={pillRef} data-ask-reference-pill={ready ? 'true' : undefined} data-ask-reference-reading={ready ? undefined : 'true'}
        className="inline-flex min-w-0 items-center gap-1.5 rounded-floating bg-panel p-0.5 pr-1">
        {/* Inner radius = outer 10px minus the 2px padding; the inset hairline keeps a dark photo's edge on the panel. */}
        {ready ? <span data-ask-reference-thumbnail="true" title={name} className={TILE}>
          {fading ? <SkeletonSheen /> : null}
          {previewUrl ? <img ref={imageRef} src={previewUrl} alt={name} draggable={false} className="relative h-full w-full bg-[var(--reference-ground)] object-cover" />
            : <span className="sr-only">{name}</span>}
        </span> : <span aria-hidden="true" className={TILE}><SkeletonSheen /></span>}
        {/* The thumbnail already names the image to assistive technology, so the visible name is not read twice. */}
        <span className="flex min-w-0 flex-col text-[11px] leading-4">
          <span aria-hidden={ready || undefined} title={name} className="block max-w-[132px] truncate text-secondary">{name}</span>
          {showSize ? <span className="numeric text-muted">{dimensionText(width, height, '')}</span> : null}
          {routeLine !== null ? <span data-ask-reference-route={route ?? undefined} className="block break-words text-muted">{routeLine}</span> : null}
        </span>
        <AskTip content={ASK_REFERENCE_ATTACHMENT_COPY.remove(name)}><button type="button" data-ask-reference-remove="true" aria-label={ASK_REFERENCE_ATTACHMENT_COPY.remove(name)}
          disabled={disabled} onClick={onRemove}
          className="btn btn-hit btn-ghost focus-ring ask-focus-ring mo-press inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"><X size={12} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" /></button></AskTip>
      </span>
    </div>
    {/* The uses keep a row of their own under the pill, so the pill never moves when they come and go. A tap only writes
        words into the box; while the box is busy the uses refuse the tap but stay in place. */}
    {showUses ? <div role="group" aria-label={ASK_REFERENCE_DROP_COPY.usesLabel} data-ask-reference-uses="true" className="flex min-w-0 flex-wrap items-center gap-1 px-3 pt-1">
      <span aria-hidden="true" className="shrink-0 text-[11px] leading-4 text-muted">{ASK_REFERENCE_DROP_COPY.usesLead}</span>
      {uses.map(option => <button key={option} type="button" data-ask-reference-use={option} aria-pressed={use === option}
        aria-disabled={disabled || undefined} onClick={() => { if (!disabled) onUse?.(option); }}
        className="btn btn-ghost focus-ring ask-focus-ring mo-press inline-flex h-6 shrink-0 items-center rounded-full px-2 text-[12px] font-medium leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary aria-pressed:bg-accent-surface-strong aria-pressed:text-primary">
        {ASK_REFERENCE_DROP_COPY.uses[option].label}</button>)}
    </div> : null}
    {/* The line slides open (rows 0fr to 1fr) so the field below moves once instead of jumping. */}
    {showsUnused ? <div data-ask-reference-unused-row="true" className="grid min-w-0 transition-[grid-template-rows] duration-[var(--mo-swap)] ease-[var(--ease-out)] motion-reduce:transition-none"
      style={{ gridTemplateRows: unusedOpen ? '1fr' : '0fr' }}>
      <div className="min-h-0 overflow-hidden">
        <p data-ask-reference-unused="true" role="status" className="mo-reveal min-w-0 px-3 [--mo-rise:0px] pt-1 text-[12px] leading-4 text-secondary">{ASK_REFERENCE_ATTACHMENT_COPY.unused}</p>
      </div>
    </div> : null}
  </>;
}

/** The one line that says why a handed-over file was not attached (unreadable or too large). */
export function AskReferenceRefusal({ line }: Readonly<{ line: string }>) {
  return <p data-ask-reference-unreadable="true" role="status" className="mo-reveal min-w-0 break-words [--mo-rise:0px] px-3 pt-2 text-[12px] leading-4 text-secondary">{line}</p>;
}
