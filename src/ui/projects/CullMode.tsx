import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Flag, ImageIcon, Loader2, Star, X } from 'lucide-react';

import { ensureReadPermission } from '@/lib/fsAccess';
import { cullActionAdvances, cullKeyAction } from '@/lib/cullKeys';
import type { PixelBuffer } from '@/lib/export/encode';
import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { documentFlag, documentRating } from './browserModel';
import { documentSourceBadge } from './detailModel';

/** How many upcoming snapshot composites to warm in the background per move. */
const PREFETCH_AHEAD = 2;

interface CullModeProps {
  /**
   * The documents to cull, in the order they should appear in the filmstrip. The
   * overlay never adds or removes items — it only rates / flags them in place — so
   * the array stays a stable "N of M" set for the whole session.
   */
  documents: readonly LibraryDocumentRef[];
  /** The filmstrip position to open on (clamped into range). */
  initialIndex?: number;
  /** Closes the overlay (Esc, the Close button, or an empty document set). */
  onClose: () => void;
  /** Sets / clears a document's star rating (fire-and-forget; the store persists). */
  onRate: (ref: LibraryDocumentRef, rating: number | null) => void;
  /** Sets / clears a document's pick/reject flag (fire-and-forget). */
  onFlag: (ref: LibraryDocumentRef, flag: 'pick' | 'reject' | null) => void;
}

/** Decodes an image {@link File} to packed RGBA via an offscreen 2D canvas. */
async function decodeFileToPixels(file: File): Promise<PixelBuffer | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return null;
    }
    ctx.drawImage(bitmap, 0, 0);
    const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    bitmap.close();
    return { width: bitmap.width, height: bitmap.height, data: new Uint8Array(imageData.data.buffer) };
  } catch {
    return null;
  }
}

/**
 * Draws a {@link PixelBuffer} at native resolution into a `<canvas>` via
 * `putImageData`, letting CSS scale the intrinsic bitmap down to fit its box
 * (decode/display IO — never GL compositing). Re-draws whenever the buffer
 * identity changes.
 */
function PreviewCanvas({ pixels }: { pixels: PixelBuffer }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }
    ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
  }, [pixels]);

  return (
    <canvas
      className="max-h-full max-w-full rounded shadow-2xl shadow-black/50"
      data-cull-preview-canvas="true"
      ref={canvasRef}
    />
  );
}

/**
 * `CullMode` — the IMP9 keyboard-first culling overlay. A full-pane sibling layer
 * inside the always-mounted `#canvas-workspace` (rendered from `ProjectDetail`,
 * NOT a Radix Dialog), following the {@link ProjectHub}'s `absolute inset-0` +
 * root `onPointerDown` stopPropagation pattern so real pointerdowns never reach
 * the canvas pointer-capture path and swallow button clicks. Split behind its own
 * `React.lazy` boundary in `ProjectDetail` (it pulls in the decode/tile preview
 * pipeline the grid never needs).
 *
 * The keyboard model lives entirely in the pure {@link cullKeyAction} mapper
 * (unit-tested); this component just applies the returned action and, per
 * {@link cullActionAdvances}, auto-advances after a rate / flag. Mouse users get
 * the same reach through the filmstrip (jump), the rating stars, and the flag
 * buttons — all of which carry the seal and are exercised by wave-3 real-click
 * e2e.
 */
export function CullMode({ documents, initialIndex = 0, onClose, onRate, onFlag }: CullModeProps) {
  const count = documents.length;
  const rootRef = useRef<HTMLDivElement>(null);
  const filmRef = useRef<HTMLDivElement>(null);

  const [index, setIndex] = useState(() => {
    if (count === 0) {
      return 0;
    }
    return Math.min(Math.max(0, Math.floor(initialIndex)), count - 1);
  });

  // Clamp the position back into range if the document set shrinks under us (a
  // reject removed elsewhere, say) so the preview never points past the end.
  const safeIndex = count === 0 ? 0 : Math.min(index, count - 1);
  const current: LibraryDocumentRef | null = count === 0 ? null : documents[safeIndex];

  // Rehydrated snapshot composites keyed by tileDocumentId, and decoded handle
  // previews keyed by ref id, both cached so back-and-forth navigation and the
  // prefetch never re-hit IndexedDB / re-decode. Refs (not state) — a cache hit
  // is read synchronously in the load effect.
  const compositeCache = useRef(new Map<string, PixelBuffer>());
  const handleCache = useRef(new Map<string, PixelBuffer>());

  const [previewPixels, setPreviewPixels] = useState<PixelBuffer | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [handleError, setHandleError] = useState<string | null>(null);

  const rating = current ? documentRating(current) : null;
  const flag = current ? documentFlag(current) : null;

  const navigate = useCallback(
    (delta: number) => {
      setIndex((prev) => {
        if (count === 0) {
          return 0;
        }
        const clampedPrev = Math.min(prev, count - 1);
        return Math.min(Math.max(0, clampedPrev + delta), count - 1);
      });
    },
    [count],
  );

  // --- Preview pipeline: load the current document, prefetch the next few ---
  useEffect(() => {
    if (!current) {
      setPreviewPixels(null);
      return;
    }
    setHandleError(null);

    // Handle / placeholder refs never auto-load a full preview: handle refs need
    // an explicit permission re-grant ("Load full preview"), placeholder refs
    // have no bytes on this device. Both fall back to the stored thumbnail.
    if (current.source.kind !== 'snapshot') {
      const cached = handleCache.current.get(current.id) ?? null;
      setPreviewPixels(cached);
      setPreviewLoading(false);
      return;
    }

    const tileId = current.source.tileDocumentId;
    const cached = compositeCache.current.get(tileId);
    if (cached) {
      setPreviewPixels(cached);
      setPreviewLoading(false);
    } else {
      setPreviewPixels(null);
      setPreviewLoading(true);
    }

    let cancelled = false;
    void loadProjectDocumentComposite(tileId).then((pixels) => {
      if (pixels) {
        compositeCache.current.set(tileId, pixels);
      }
      if (!cancelled) {
        setPreviewPixels(pixels);
        setPreviewLoading(false);
      }
    });

    // Warm the next few snapshot composites so a forward cull feels instant.
    for (let ahead = 1; ahead <= PREFETCH_AHEAD; ahead += 1) {
      const next = documents[safeIndex + ahead];
      if (!next || next.source.kind !== 'snapshot') {
        continue;
      }
      const nextId = next.source.tileDocumentId;
      if (compositeCache.current.has(nextId)) {
        continue;
      }
      void loadProjectDocumentComposite(nextId).then((pixels) => {
        if (pixels) {
          compositeCache.current.set(nextId, pixels);
        }
      });
    }

    return () => {
      cancelled = true;
    };
    // `current` identity changes whenever a mutation re-creates the ref, but the
    // preview only depends on the id + source, so key on those to avoid reloading
    // after a rate/flag edit that leaves the pixels untouched.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, current?.source.kind, safeIndex, documents]);

  const handleLoadFullPreview = useCallback(async () => {
    if (!current || current.source.kind !== 'handle') {
      return;
    }
    setHandleError(null);
    setPreviewLoading(true);
    try {
      const granted = await ensureReadPermission(current.source.handle);
      if (!granted) {
        setHandleError('Permission to read the file was denied.');
        return;
      }
      const file = await current.source.handle.getFile();
      const pixels = await decodeFileToPixels(file);
      if (!pixels) {
        setHandleError('Could not decode this file.');
        return;
      }
      handleCache.current.set(current.id, pixels);
      setPreviewPixels(pixels);
    } catch {
      setHandleError('Could not load the file.');
    } finally {
      setPreviewLoading(false);
    }
  }, [current]);

  // --- Rate / flag, with the mapper-defined auto-advance ---
  const applyRating = useCallback(
    (value: number | null, advance: boolean) => {
      if (!current) {
        return;
      }
      onRate(current, value);
      if (advance) {
        navigate(1);
      }
    },
    [current, onRate, navigate],
  );

  const applyFlag = useCallback(
    (value: 'pick' | 'reject' | null, advance: boolean) => {
      if (!current) {
        return;
      }
      onFlag(current, value);
      if (advance) {
        navigate(1);
      }
    },
    [current, onFlag, navigate],
  );

  // --- Scoped keyboard listener (mounted lifetime only) ---
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = cullKeyAction(event.key);
      if (!action) {
        // Leave Enter (activate a focused button) and Tab (the focus trap) alone.
        return;
      }
      // Own every mapped key: prevent Space from scrolling / activating a focused
      // button and stop the hub's global Esc handler from also firing.
      event.preventDefault();
      event.stopPropagation();

      const advance = cullActionAdvances(action);
      switch (action.type) {
        case 'navigate':
          navigate(action.delta);
          break;
        case 'rate':
          applyRating(action.rating, advance);
          break;
        case 'clear-rating':
          applyRating(null, advance);
          break;
        case 'flag':
          applyFlag(action.flag, advance);
          break;
        case 'clear-flag':
          applyFlag(null, advance);
          break;
        case 'close':
          onClose();
          break;
      }
    };
    // Capture phase so the overlay wins the key before the hub's window-level Esc
    // handler (which would otherwise pop back to the grid instead of closing us).
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [navigate, applyRating, applyFlag, onClose]);

  // Focus the overlay on mount so the first Tab lands inside it; close if the set
  // is empty (nothing to cull).
  useEffect(() => {
    if (count === 0) {
      onClose();
      return;
    }
    rootRef.current?.focus();
  }, [count, onClose]);

  // Keep the current filmstrip item scrolled into view as culling advances.
  useEffect(() => {
    const strip = filmRef.current;
    const active = strip?.querySelector<HTMLElement>('[data-cull-film-current="true"]');
    active?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [safeIndex]);

  // Simple focus trap: wrap Tab / Shift+Tab within the overlay's focusables.
  const handleTrapKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') {
      return;
    }
    const root = rootRef.current;
    if (!root) {
      return;
    }
    const focusables = Array.from(
      root.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex]:not([tabindex="-1"])'),
    ).filter((element) => element !== root);
    if (focusables.length === 0) {
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const activeElement = document.activeElement as HTMLElement | null;
    if (event.shiftKey && (activeElement === first || activeElement === root)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const readout = useMemo(() => {
    if (!current) {
      return '';
    }
    return `${(safeIndex + 1).toString()} of ${count.toString()} · ${current.title}`;
  }, [current, safeIndex, count]);

  if (!current) {
    return null;
  }

  const isSnapshot = current.source.kind === 'snapshot';
  const isHandle = current.source.kind === 'handle';
  const isPlaceholder = current.source.kind === 'placeholder';

  return (
    <div
      aria-label="Cull mode"
      aria-modal="true"
      className="absolute inset-0 z-40 flex flex-col bg-app/98 backdrop-blur-sm"
      data-cull-mode="true"
      // Seal: the overlay lives inside #canvas-workspace, whose pointer handlers
      // run while a document is live; without this, real pointerdowns reach the
      // canvas pointer-capture path and swallow the button clicks below.
      onKeyDown={handleTrapKeyDown}
      onPointerDown={(event) => event.stopPropagation()}
      ref={rootRef}
      role="dialog"
      tabIndex={-1}
    >
      {/* Header: counter, live rating / flag readout, Close */}
      <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border bg-panel px-4 py-2.5">
        <span className="min-w-0 truncate text-[13px] font-semibold text-primary" data-cull-counter="true">
          {readout}
        </span>

        <div className="flex items-center gap-1" role="group" aria-label="Rate this document" data-cull-rating="true">
          {[1, 2, 3, 4, 5].map((star) => {
            const filled = rating !== null && star <= rating;
            return (
              <button
                aria-label={`Rate ${star === 1 ? '1 star' : `${star.toString()} stars`}`}
                aria-pressed={filled}
                className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:text-amber-400"
                data-cull-rating-star={star.toString()}
                key={star}
                // Clicking the current rating clears it (matches the tile control);
                // clicking a different star sets it. Clicks never auto-advance —
                // only the keyboard cull keys do — so the user can keep adjusting.
                onClick={() => applyRating(rating === star ? null : star, false)}
                type="button"
              >
                <Star aria-hidden="true" className={'h-4 w-4 ' + (filled ? 'fill-amber-400 text-amber-400' : '')} />
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1" role="group" aria-label="Flag this document" data-cull-flag="true">
          <button
            aria-label="Flag as pick"
            aria-pressed={flag === 'pick'}
            className={
              'focus-ring inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors duration-150 ease-pro ' +
              (flag === 'pick'
                ? 'border-accent bg-accent text-white'
                : 'border-border bg-input text-secondary hover:bg-hover hover:text-primary')
            }
            data-cull-flag-pick="true"
            onClick={() => applyFlag(flag === 'pick' ? null : 'pick', false)}
            type="button"
          >
            <Flag aria-hidden="true" className={'h-3.5 w-3.5 ' + (flag === 'pick' ? 'fill-current' : '')} />
            Pick
          </button>
          <button
            aria-label="Flag as reject"
            aria-pressed={flag === 'reject'}
            className={
              'focus-ring inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors duration-150 ease-pro ' +
              (flag === 'reject'
                ? 'border-danger bg-danger text-white'
                : 'border-border bg-input text-secondary hover:bg-hover hover:text-primary')
            }
            data-cull-flag-reject="true"
            onClick={() => applyFlag(flag === 'reject' ? null : 'reject', false)}
            type="button"
          >
            <Flag aria-hidden="true" className={'h-3.5 w-3.5 ' + (flag === 'reject' ? 'fill-current' : '')} />
            Reject
          </button>
        </div>

        <button
          aria-label="Close cull mode"
          className="focus-ring ml-auto inline-flex h-7 items-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          data-cull-close="true"
          onClick={onClose}
          type="button"
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
          Close
        </button>
      </header>

      {/* Centered preview */}
      <div className="grid min-h-0 flex-1 place-items-center overflow-hidden p-4" data-cull-preview="true">
        {previewPixels ? (
          <PreviewCanvas pixels={previewPixels} />
        ) : (
          <div className="flex max-h-full flex-col items-center gap-3">
            {current.thumbnail ? (
              <img
                alt=""
                className="max-h-[42vh] max-w-full rounded object-contain opacity-90 shadow-2xl shadow-black/50"
                data-cull-preview-thumbnail="true"
                src={current.thumbnail}
              />
            ) : (
              <div className="grid h-40 w-56 place-items-center rounded bg-input text-muted">
                <ImageIcon aria-hidden="true" className="h-10 w-10" />
              </div>
            )}

            {previewLoading ? (
              <span className="inline-flex items-center gap-1.5 text-[12px] text-muted" data-cull-preview-loading="true">
                <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                Loading preview…
              </span>
            ) : isHandle ? (
              <button
                aria-label="Load full preview"
                className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white"
                data-cull-load-preview="true"
                onClick={() => void handleLoadFullPreview()}
                type="button"
              >
                <ImageIcon aria-hidden="true" className="h-3.5 w-3.5" />
                Load full preview
              </button>
            ) : isPlaceholder ? (
              <span
                className="rounded border border-border bg-input px-2.5 py-1 text-[11px] font-medium text-muted"
                data-cull-placeholder="true"
              >
                {documentSourceBadge(current)}
              </span>
            ) : isSnapshot ? (
              <span className="text-[12px] text-muted" data-cull-preview-unavailable="true">
                Preview unavailable.
              </span>
            ) : null}

            {handleError ? (
              <span className="text-[11px] text-danger" data-cull-preview-error="true" role="alert">
                {handleError}
              </span>
            ) : null}
          </div>
        )}
      </div>

      {/* Filmstrip */}
      <div
        aria-label="Documents to cull"
        className="shrink-0 overflow-x-auto border-t border-border bg-panel px-3 py-2.5"
        data-cull-film="true"
        ref={filmRef}
        role="group"
      >
        <div className="flex items-stretch gap-2">
          {documents.map((ref, itemIndex) => {
            const isCurrent = itemIndex === safeIndex;
            const itemRating = documentRating(ref);
            const itemFlag = documentFlag(ref);
            return (
              <button
                aria-current={isCurrent ? 'true' : undefined}
                aria-label={`Cull ${ref.title}`}
                className={
                  'group relative h-[108px] w-[144px] shrink-0 overflow-hidden rounded border transition-colors duration-150 ease-pro ' +
                  (isCurrent ? 'border-accent ring-2 ring-accent' : 'border-border hover:border-secondary')
                }
                data-cull-film-current={isCurrent ? 'true' : undefined}
                data-cull-film-item={ref.id}
                key={ref.id}
                onClick={() => setIndex(itemIndex)}
                type="button"
              >
                {ref.thumbnail ? (
                  <img alt="" className="h-full w-full object-cover" src={ref.thumbnail} />
                ) : (
                  <div className="grid h-full w-full place-items-center bg-input text-muted">
                    <ImageIcon aria-hidden="true" className="h-6 w-6" />
                  </div>
                )}
                {itemFlag ? (
                  <span
                    className={
                      'absolute right-1 top-1 rounded px-1 py-0.5 text-[8px] font-semibold text-white ' +
                      (itemFlag === 'pick' ? 'bg-accent' : 'bg-danger')
                    }
                  >
                    {itemFlag === 'pick' ? 'Pick' : 'Reject'}
                  </span>
                ) : null}
                {itemRating !== null ? (
                  <span className="numeric absolute bottom-1 left-1 rounded bg-black/60 px-1 py-0.5 text-[8px] font-medium text-amber-300">
                    {'★'.repeat(itemRating)}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default CullMode;
