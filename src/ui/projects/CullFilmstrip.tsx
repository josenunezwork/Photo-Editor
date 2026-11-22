import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ImageIcon } from 'lucide-react';

import type { LibraryDocumentRef } from '@/lib/library/types';

import { documentFlag, documentRating } from './browserModel';
import { cullPhotoIdentity } from './cullModeCopy';
import { LibraryThumbnailImage } from './LibraryThumbnailImage';

const PHOTO_WIDTH = 144;
const PHOTO_GAP = 8;
const PHOTO_STRIDE = PHOTO_WIDTH + PHOTO_GAP;
const OVERSCAN = 3;

export function CullFilmstrip({ documents, currentIndex, interactionBlocked, persistencePending, selectIndex }: {
  documents: readonly LibraryDocumentRef[];
  currentIndex: number;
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
      aria-label="Documents to cull"
      className="shrink-0 overflow-x-auto border-t border-border bg-panel px-3 py-2.5"
      data-cull-film="true"
      onScroll={syncViewport}
      ref={stripRef}
      role="listbox"
    >
      <div className="relative h-[108px]" style={{ width: Math.max(0, documents.length * PHOTO_STRIDE - PHOTO_GAP) }}>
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
                'focus-ring focus-ring-overlay group absolute top-0 h-full overflow-hidden rounded border transition-colors duration-150 ease-pro aria-disabled:cursor-wait aria-disabled:opacity-60 ' +
                (isCurrent ? 'border-accent ring-2 ring-accent' : 'border-border hover:border-secondary')
              }
              data-cull-film-current={isCurrent ? 'true' : undefined}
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
                className="h-full w-full object-cover"
                fallback={(
                  <div className="grid h-full w-full place-items-center bg-input text-muted">
                    <ImageIcon aria-hidden="true" className="h-6 w-6" />
                  </div>
                )}
                value={ref.thumbnail}
              />
              {flag ? (
                <span
                  className={
                    'absolute right-1 top-1 rounded border px-1 py-0.5 text-[8px] font-semibold text-primary ' +
                    (flag === 'pick'
                      ? 'border-accent bg-accent-surface'
                      : 'border-danger bg-danger-surface')
                  }
                >
                  {flag === 'pick' ? 'Pick' : 'Reject'}
                </span>
              ) : null}
              {rating !== null ? (
                <span className="numeric absolute bottom-1 left-1 rounded bg-black/60 px-1 py-0.5 text-[8px] font-medium text-amber-300">
                  {'★'.repeat(rating)}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
