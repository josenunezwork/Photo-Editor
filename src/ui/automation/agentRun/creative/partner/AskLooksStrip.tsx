import { useImperativeHandle, useRef, type KeyboardEvent, type Ref } from 'react';
import { ASK_LIFT_CLASS } from './askConversationStyle';
import type { AskJobRow } from './askJobRows';
import { ASK_JOB_LIST_COPY } from './askJobListCopy';
import type { AskStarterThumbnailsView } from './askPresentationTypes';

export type AskLooksStripHandle = Readonly<{ focusFirst: () => boolean }>;

const TILE = 'button[data-ask-look-tile]';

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
  const over = useRef<string | null>(null);
  const leaving = useRef(0);
  const preview = (look: AskJobRow | null) => { window.clearTimeout(leaving.current); onPreview?.(look); };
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
    if (event.key === 'Escape' || event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); preview(null); onClose(); return; }
    // Down has nowhere to go inside the strip; it must not walk the list's rows while a look is focused.
    if (event.key === 'ArrowDown') { event.preventDefault(); event.stopPropagation(); return; }
    const look = at >= 0 ? looks[at] : undefined;
    // Enter is handled here so a held key cannot also arrive as a click and draft the look twice.
    if (event.key === 'Enter' && look) { event.preventDefault(); event.stopPropagation(); preview(null); onPick(look); }
  };
  const plainUrl = thumbnails?.plainUrl ?? null;
  return <div ref={stripRef} role="group" aria-label={ASK_JOB_LIST_COPY.looksLabel} data-ask-looks-strip="true" onKeyDown={onKeyDown}
    className="flex gap-2 -mt-0.5 overflow-x-auto overscroll-x-contain px-2 pb-1 pt-0.5 [scrollbar-width:thin]">
    {looks.map((look, index) => {
      const url = (look.thumb ? thumbnails?.looks[look.thumb] : null) ?? plainUrl;
      return <button type="button" key={look.id} data-ask-look-tile={look.id} tabIndex={index === 0 ? 0 : -1}
        className="focus-ring ask-focus-ring group mo-press grid w-[72px] shrink-0 content-start gap-1 rounded p-0 text-left"
        onFocus={event => { for (const tile of tiles()) tile.tabIndex = tile === event.currentTarget ? 0 : -1; if (look.previews) preview(look); }}
        onBlur={() => preview(null)}
        // On a move, not on entering: a tile that scrolls under a still hand is no hover.
        onPointerMove={event => { if (event.pointerType === 'touch' || !look.previews || over.current === look.id) return; over.current = look.id; preview(look); }}
        // The look stays while the pointer crosses to the next tile, or the photo as it was would flash between them.
        onPointerLeave={() => { over.current = null; window.clearTimeout(leaving.current); leaving.current = window.setTimeout(() => onPreview?.(null), 120); }}
        onClick={() => { preview(null); onPick(look); }}>
        <span aria-hidden="true" className={`${ASK_LIFT_CLASS} block size-[72px] overflow-hidden rounded ${url ? 'bg-canvas' : 'bg-panel-raised'}`}>
          {url ? <img src={url} alt="" decoding="async" draggable={false} className="size-full object-cover" /> : null}
        </span>
        <span className="block h-4 truncate text-[11px] leading-4 text-secondary transition-colors duration-150 group-hover:text-primary group-focus-visible:text-primary">{look.name}</span>
      </button>;
    })}
  </div>;
}
