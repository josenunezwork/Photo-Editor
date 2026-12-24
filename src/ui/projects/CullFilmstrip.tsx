import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ImageIcon } from 'lucide-react';

import type { LibraryDocumentRef } from '@/lib/library/types';

import { documentFlag, documentRating } from './browserModel';
import { cullPhotoIdentity } from './cullModeCopy';
import { LibraryThumbnailImage } from './LibraryThumbnailImage';
import { ProjectFlagBadge, rejectDimClass } from './ProjectFlagBadge';

const PHOTO_WIDTH = 96;
const PHOTO_GAP = 6;
const PHOTO_STRIDE = PHOTO_WIDTH + PHOTO_GAP;
const OVERSCAN = 3;

export function CullFilmstrip({ documents, currentIndex, comparedId, interactionBlocked, persistencePending, selectIndex }: {
  documents: readonly LibraryDocumentRef[];
  currentIndex: number;
  /** In Compare, the photo on the other side. */
  comparedId?: string;
  interactionBlocked: boolean;
  persistencePending: boolean;
  selectIndex: (index: number) => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [range, setRange] = useState({ start: 0, end: OVERSCAN });
  const syncViewport = useCallback(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const left = Math.abs(strip.scrollLeft);
    const start = Math.max(0, Math.floor(left / PHOTO_STRIDE) - OVERSCAN);
    const end = Math.ceil((left + strip.clientWidth) / PHOTO_STRIDE) + OVERSCAN;
    setRange(previous => previous.start === start && previous.end === end ? previous : { start, end });
  }, []);

  useLayoutEffect(() => {
    const strip = stripRef.current;
    syncViewport();
    if (!strip || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncViewport);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [syncViewport]);

  const currentId = documents[currentIndex]?.id;
  useLayoutEffect(() => {
    const active = activeRef.current;
    if (!active) return;
    active.scrollIntoView({ block: 'nearest', inline: 'center' });
    if (stripRef.current?.contains(document.activeElement)) active.focus({ preventScroll: true });
    syncViewport();
  }, [currentId, currentIndex, syncViewport]);

  const shown = new Set<number>();
  for (let index = range.start; index < Math.min(range.end, documents.length); index++) shown.add(index);
  if (currentId !== undefined) shown.add(currentIndex);
  // Keep the outgoing focused option mounted until the layout effect moves focus to the new selection.
  if (focusedId !== null && focusedId !== currentId) {
    const index = documents.findIndex(ref => ref.id === focusedId);
    if (index >= 0) shown.add(index);
  }

  return (
    <div
      aria-busy={persistencePending ? true : undefined}
      aria-label="Photos to cull"
      className="shrink-0 overflow-x-auto border-t border-border bg-panel px-3 py-2"
      data-cull-film="true"
      onScroll={syncViewport}
      // A plain mouse wheel only turns vertically, and the strip only scrolls sideways.
      onWheel={(event) => {
        if (event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
        const step = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? PHOTO_STRIDE / 3 : 1;
        event.currentTarget.scrollLeft += event.deltaY * step;
      }}
      ref={stripRef}
      role="listbox"
    >
      <div className="relative h-[72px]" style={{ width: Math.max(0, documents.length * PHOTO_STRIDE - PHOTO_GAP) }}>
        {[...shown].sort((a, b) => a - b).map(index => {
          const ref = documents[index]!;
          const isCurrent = index === currentIndex;
          const rating = documentRating(ref);
          const flag = documentFlag(ref);
          return (
            <button
              aria-label={`Cull ${cullPhotoIdentity(ref.title, { flag, rating })}`}
              aria-posinset={index + 1}
              aria-selected={isCurrent}
              aria-setsize={documents.length}
              className={
                'focus-ring focus-ring-overlay group absolute top-0 h-full overflow-hidden rounded border bg-input transition-colors duration-150 ease-pro aria-disabled:cursor-wait aria-disabled:opacity-dim ' +
                (isCurrent ? 'border-accent ring-2 ring-accent' : ref.id === comparedId ? 'border-accent' : 'border-border hover:border-secondary')
              }
              data-cull-film-current={isCurrent ? 'true' : undefined}
              data-cull-film-compared={ref.id === comparedId ? 'true' : undefined}
              data-cull-film-item={ref.id}
              aria-disabled={interactionBlocked}
              data-cull-persistence-disabled={interactionBlocked ? 'true' : undefined}
              key={ref.id}
              onBlur={() => setFocusedId(previous => previous === ref.id ? null : previous)}
              onClick={() => selectIndex(index)}
              onFocus={() => setFocusedId(ref.id)}
              ref={isCurrent ? activeRef : undefined}
              role="option"
              style={{ insetInlineStart: index * PHOTO_STRIDE, width: PHOTO_WIDTH }}
              tabIndex={isCurrent ? 0 : -1}
              type="button"
            >
              <LibraryThumbnailImage
                className="h-full w-full object-contain"
                fallback={(
                  <div className="grid h-full w-full place-items-center text-muted">
                    <ImageIcon aria-hidden="true" className="h-5 w-5" />
                  </div>
                )}
                value={ref.thumbnail}
                wrapperClassName={'block ' + rejectDimClass(flag, isCurrent)}
              />
              {flag ? <ProjectFlagBadge flag={flag} label={flag === 'pick' ? 'Pick' : 'Reject'} /> : null}
              {rating !== null ? (
                <span className="numeric absolute bottom-1.5 left-1.5 rounded-full border border-warn-border bg-warn-surface px-1.5 text-[11px] font-semibold leading-4 text-primary shadow-sm">
                  {`${rating.toString()}★`}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
