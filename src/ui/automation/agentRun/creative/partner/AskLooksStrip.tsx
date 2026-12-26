import { useEffect, useImperativeHandle, useRef, type KeyboardEvent, type PointerEvent, type Ref } from 'react';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { useScrollRestPointer } from '@/ui/primitives/useScrollRestPointer';
import { ASK_LIFT_CLASS } from './askConversationStyle';
import type { AskJobRow } from './askJobRows';
import { ASK_JOB_LIST_COPY } from './askJobListCopy';
import type { AskStarterThumbnailsView } from './askPresentationTypes';

export type AskLooksStripHandle = Readonly<{ focusFirst: () => boolean }>;

const TILE = 'button[data-ask-look-tile]';
/** Long enough to glide across the gap between two tiles without flashing the untouched photo. */
const LEAVE_MS = 120;

/**
 * The mood looks as one horizontal filmstrip of 72 px tiles, opened in place under the job list's Looks row. One tab
 * stop: Left and Right move along the strip and scroll it, Enter drafts the look, Up or Escape goes back to the list.
 */
export function AskLooksStrip({ looks, thumbnails = null, onPick, onPreview, onClose, handleRef }: Readonly<{
  looks: readonly AskJobRow[];
  thumbnails?: Pick<AskStarterThumbnailsView, 'plainUrl' | 'looks'> | null;
  onPick: (look: AskJobRow) => void;
  onPreview?: (look: AskJobRow | null) => void;
  onClose: () => void;
  handleRef?: Ref<AskLooksStripHandle>;
}>) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const hoveredIdRef = useRef<string | null>(null);
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;

  const cancelLeave = () => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  };
  const clearPreviewNow = () => {
    cancelLeave();
    hoveredIdRef.current = null;
    onPreviewRef.current?.(null);
  };
  const scheduleLeave = (id?: string) => {
    if (id !== undefined && hoveredIdRef.current === id) hoveredIdRef.current = null;
    cancelLeave();
    leaveTimerRef.current = window.setTimeout(() => {
      leaveTimerRef.current = null;
      if (hoveredIdRef.current === null) onPreviewRef.current?.(null);
    }, LEAVE_MS);
  };
  useEffect(() => () => { cancelLeave(); }, []);
  const hasPointerMoved = useScrollRestPointer(true, () => {
    if (hoveredIdRef.current !== null) clearPreviewNow();
  }, stripRef);

  const tiles = () => [...stripRef.current?.querySelectorAll<HTMLButtonElement>(TILE) ?? []];
  const focusTile = (index: number): boolean => {
    const all = tiles();
    const tile = all[Math.max(0, Math.min(all.length - 1, index))];
    if (!tile) return false;
    tile.focus({ preventScroll: true });
    tile.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    return true;
  };
  useImperativeHandle(handleRef, () => ({ focusFirst: () => focusTile(0) }));
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = tiles();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const move = event.key === 'ArrowRight' ? at + 1 : event.key === 'ArrowLeft' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : null;
    if (move !== null) { event.preventDefault(); event.stopPropagation(); focusTile(move); return; }
    if (event.key === 'Escape' || event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); clearPreviewNow(); onClose(); return; }
    // Down has nowhere to go inside the strip; it must not walk the list's rows while a look is focused.
    if (event.key === 'ArrowDown') { event.preventDefault(); event.stopPropagation(); return; }
    const look = at >= 0 ? looks[at] : undefined;
    // Enter is handled here so a held key cannot also arrive as a click and draft the look twice.
    if (event.key === 'Enter' && look) { event.preventDefault(); event.stopPropagation(); clearPreviewNow(); onPick(look); }
  };
  const previewOnMove = (look: AskJobRow, event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'touch' || event.buttons !== 0 || !look.previews) return;
    if (!hasPointerMoved(event.clientX, event.clientY)) return;
    if (hoveredIdRef.current === look.id) return;
    cancelLeave();
    hoveredIdRef.current = look.id;
    onPreview?.(look);
  };
  const plainUrl = thumbnails?.plainUrl ?? null;
  return <div ref={stripRef} role="group" aria-label={ASK_JOB_LIST_COPY.looksLabel} data-ask-looks-strip="true" onKeyDown={onKeyDown}
    className="flex gap-2 -mt-0.5 overflow-x-auto overscroll-x-contain px-2 pb-1 pt-0.5 [scrollbar-width:thin]">
    {looks.map((look, index) => {
      const url = (look.thumb ? thumbnails?.looks[look.thumb] : null) ?? plainUrl;
      return <button type="button" key={look.id} data-ask-look-tile={look.id} tabIndex={index === 0 ? 0 : -1}
        className="focus-ring ask-focus-ring group mo-press grid w-[72px] shrink-0 content-start gap-1 rounded p-0 text-left"
        onFocus={event => { for (const tile of tiles()) tile.tabIndex = tile === event.currentTarget ? 0 : -1; cancelLeave(); if (look.previews) onPreview?.(look); }}
        onBlur={() => scheduleLeave()}
        onPointerEnter={event => previewOnMove(look, event)}
        onPointerMove={event => previewOnMove(look, event)}
        onPointerLeave={() => scheduleLeave(look.id)}
        onClick={() => { clearPreviewNow(); onPick(look); }}>
        <span aria-hidden="true" className={`${ASK_LIFT_CLASS} relative block size-[72px] overflow-hidden rounded ${url ? 'bg-canvas' : 'bg-button-fill'}`}>
          {url ? <img src={url} alt="" decoding="async" draggable={false} className="size-full object-cover" /> : <SkeletonSheen index={index} />}
        </span>
        <span className="block h-4 truncate text-[11px] leading-4 text-secondary transition-colors duration-150 group-hover:text-primary group-focus-visible:text-primary">{look.name}</span>
      </button>;
    })}
  </div>;
}
