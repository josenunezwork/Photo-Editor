import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { energyView, type EnergyTints } from '@/ui/primitives/energy';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
import { REDUCED_MOTION_QUERY, usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { projectTileEnergyTints } from '@/ui/projects/projectTileEnergy';
import { PROJECT_METHOD_RUNNING_COPY as COPY } from './projectMethodRunningCopy';
import { RUN_NOW_MAKING_LIMIT, useProjectRunNowPhotos } from './useProjectRunNowPhotos';

/** Motion tokens this strip uses; a later lane swaps this const for the shared motion module. */
const MO = { swap: 160, enter: 240, tick: 220 } as const;
// WAAPI cannot read CSS variables, so the two curves are spelled out: --ease-ai-settle and --ease-out.
const EASE_SETTLE = 'cubic-bezier(0.16, 1, 0.3, 1)';
const EASE_OUT = 'cubic-bezier(0.2, 0, 0, 1)';
const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)';

/** Eight slots in one fixed row: up to three being made on the left, the newest finished on the right. */
export const RUN_NOW_SLOTS = 8;
export const RUN_NOW_DONE_SLOTS = RUN_NOW_SLOTS - RUN_NOW_MAKING_LIMIT;

export interface RunNowPhoto {
  readonly id: string;
  readonly title: string;
  readonly thumbnail: string | null | undefined;
  /** Held = the run sent it to Need a check. Absent reads as ready. */
  readonly state?: 'ready' | 'held';
}

const WORKING = energyView('working');
const SLOT = 'relative h-16 w-16 shrink-0';
const FRAME = 'flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg bg-input';

function stillNow(): boolean {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return true;
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

interface SlotPlace { readonly x: number; readonly y: number; readonly node: HTMLElement; readonly done: boolean }

/**
 * Settle: after each commit every slot that was on screen before slides from where it was (FLIP on transform, layout
 * read once for all slots before any write), and a finished photo pushed off the right end fades on an inert clone
 * in the ghost layer, so React's own tree never waits on it. Positions are kept relative to the row, so a dialog
 * that scrolled between two photos does not throw the slots. Still under reduced motion or in a hidden tab.
 */
function useSettleMotion(row: RefObject<HTMLDivElement | null>, ghosts: RefObject<HTMLDivElement | null>) {
  const last = useRef(new Map<string, SlotPlace>());
  useLayoutEffect(() => {
    const host = row.current;
    if (!host) return;
    const base = host.getBoundingClientRect();
    const next = new Map<string, SlotPlace>();
    for (const node of host.querySelectorAll<HTMLElement>('[data-project-run-now-slot]')) {
      const rect = node.getBoundingClientRect();
      next.set(node.dataset.projectRunNowSlot!, { x: rect.left - base.left, y: rect.top - base.top, node, done: node.dataset.projectRunNowState !== 'making' });
    }
    const before = last.current;
    last.current = next;
    if (before.size === 0 || stillNow()) return;
    for (const [id, place] of next) {
      const previous = before.get(id);
      if (!previous || typeof place.node.animate !== 'function') continue;
      const dx = previous.x - place.x;
      const dy = previous.y - place.y;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      place.node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: MO.enter, easing: EASE_SETTLE });
    }
    const layer = ghosts.current;
    if (!layer) return;
    for (const [id, previous] of before) {
      if (next.has(id) || !previous.done) continue;
      const ghost = previous.node.cloneNode(true) as HTMLElement;
      if (typeof ghost.animate !== 'function') continue;
      ghost.removeAttribute('data-project-run-now-slot');
      ghost.setAttribute('inert', '');
      Object.assign(ghost.style, { position: 'absolute', left: `${previous.x}px`, top: `${previous.y}px`, margin: '0' });
      layer.appendChild(ghost);
      ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MO.swap, easing: EASE_IN, fill: 'forwards' }).onfinish = () => ghost.remove();
    }
  });
}

/** Ring + tick (shared shapes), the tick drawing itself once over 220 ms when `draw`. */
function ReadyBadgeGlyph({ draw }: { readonly draw: boolean }) {
  const tick = useRef<SVGPathElement>(null);
  useLayoutEffect(() => {
    const node = tick.current;
    if (!draw || !node || stillNow() || typeof node.animate !== 'function') return;
    node.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: MO.tick, easing: EASE_OUT, fill: 'backwards' });
  }, [draw]);
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor"
    strokeWidth={1.5 * 16 / 14} strokeLinecap="round" strokeLinejoin="round" className="text-success" data-project-run-now-glyph="ready">
    <circle cx="8" cy="8" r="5.75" />
    <path ref={tick} d="M5.2 8.3l2 2 3.6-4" pathLength={1} strokeDasharray="1" />
  </svg>;
}

/** Needs-a-look (shared shape): ring, a short bar and a dot. */
function HeldBadgeGlyph() {
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor"
    strokeWidth={1.5 * 16 / 14} strokeLinecap="round" strokeLinejoin="round" className="text-warn" data-project-run-now-glyph="held">
    <circle cx="8" cy="8" r="5.75" />
    <path d="M8 4.9V8.4" />
    <circle cx="8" cy="10.9" r="0.9" fill="currentColor" stroke="none" />
  </svg>;
}

function MakingSlot({ photo }: { readonly photo: RunNowPhoto }) {
  const [tints, setTints] = useState<EnergyTints | null>(null);
  return <li className={SLOT} data-project-run-now-slot={photo.id} data-project-run-now-state="making" title={COPY.slotMaking(photo.title)}>
    <LibraryThumbnailImage alt={photo.title} className="max-h-full max-w-full object-contain opacity-70" fallback={null} value={photo.thumbnail}
      wrapperClassName={FRAME}
      onLoad={event => setTints(projectTileEnergyTints(event.currentTarget, document.documentElement.dataset.theme === 'light'))} />
    {/* Outside the clipping frame, so the light falls on the page around the photo and covers none of it. */}
    <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-lg" data-project-run-now-edge={photo.id}>
      <EnergyEdge view={WORKING} tints={tints} size="small" ask={false} />
    </span>
  </li>;
}

function DoneSlot({ photo, draw }: { readonly photo: RunNowPhoto; readonly draw: boolean }) {
  const held = photo.state === 'held';
  return <li className={SLOT} data-project-run-now-slot={photo.id} data-project-run-now-state={held ? 'held' : 'ready'}
    title={held ? COPY.slotHeld(photo.title) : COPY.slotReady(photo.title)}>
    <span className="sr-only">{held ? COPY.slotHeld(photo.title) : COPY.slotReady(photo.title)}</span>
    <LibraryThumbnailImage alt="" className="max-h-full max-w-full object-contain" fallback={null} value={photo.thumbnail} wrapperClassName={FRAME} />
    <span aria-hidden="true" className="absolute bottom-0.5 right-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[var(--bg-floating)]"
      data-project-run-now-badge={held ? 'held' : 'ready'}>
      {held ? <HeldBadgeGlyph /> : <ReadyBadgeGlyph draw={draw} />}
    </span>
  </li>;
}

const emptySlots = (count: number, group: string) => Array.from({ length: Math.max(0, count) }, (_unused, index) =>
  <li aria-hidden="true" className={`${SLOT} rounded-lg bg-input opacity-50`} data-project-method-running-slot="true" key={`${group}-${index}`} />);

/**
 * The live run as a moving strip: the photos being made glow on the left, and each slides to the head of the right
 * group with a tick or a needs-a-check badge as it settles. The row is always eight slots, so the dialog never grows.
 * `recent` is newest first and carries changed and held photos; `photoOf` names the photos being made.
 */
export function ProjectMethodRunningNow({ recent, projectId, jobId, photoOf }: {
  readonly recent: readonly RunNowPhoto[];
  readonly projectId?: string;
  readonly jobId?: string;
  readonly photoOf?: (id: string) => { readonly title: string; readonly thumbnail: string | null | undefined } | undefined;
}) {
  const makingIds = useProjectRunNowPhotos(projectId, jobId);
  const making = makingIds.slice(0, RUN_NOW_MAKING_LIMIT).map(id => ({ id, title: photoOf?.(id)?.title ?? id, thumbnail: photoOf?.(id)?.thumbnail ?? null }));
  const makingSet = new Set(making.map(photo => photo.id));
  const done = recent.filter(photo => !makingSet.has(photo.id)).slice(0, RUN_NOW_DONE_SLOTS);
  // Photos already finished when the strip opened show their tick at once; only ones that settle while watched draw it.
  const atMount = useRef<ReadonlySet<string> | null>(null);
  atMount.current ??= new Set(recent.map(photo => photo.id));
  const still = usePrefersReducedMotion();
  const row = useRef<HTMLDivElement>(null);
  const ghosts = useRef<HTMLDivElement>(null);
  useSettleMotion(row, ghosts);
  const makingTitles = makingIds.map(id => photoOf?.(id)?.title ?? id);
  return <div className="grid gap-1.5" data-project-run-now="true">
    {/* 3 x 64 + 2 x 8, the divider, 5 x 64 + 4 x 4: 557 px, inside the 560 px block. The making gap leaves room for the light. */}
    <div className="relative flex items-center gap-1.5" ref={row}>
      <ul aria-label={COPY.makingHeading} className="flex gap-2" data-project-run-now-group="making">
        {making.map(photo => <MakingSlot key={photo.id} photo={photo} />)}
        {emptySlots(RUN_NOW_MAKING_LIMIT - making.length, 'making')}
      </ul>
      <span aria-hidden="true" className="h-16 w-0 shrink-0 border-l border-border" data-project-run-now-divider="true" />
      <ul aria-label={COPY.recentHeading} className="flex gap-1" data-project-method-running-recent="true" data-project-run-now-group="done">
        {done.map(photo => <DoneSlot key={photo.id} photo={photo} draw={!still && !atMount.current!.has(photo.id)} />)}
        {emptySlots(RUN_NOW_DONE_SLOTS - done.length, 'done')}
      </ul>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0" ref={ghosts} />
    </div>
    <p className="h-4 truncate text-[11px] leading-4 text-secondary" data-project-run-now-making="true">
      {makingTitles.length ? COPY.making(makingTitles) : null}
    </p>
  </div>;
}
