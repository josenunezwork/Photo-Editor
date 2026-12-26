import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

import { openScreenshotStudio } from '@/lib/shell/screenshotState';
import { useEditorStore } from '@/state/editorStore';
import { ScreenshotFrame } from '@/ui/icons/glyphs/place';

import { NEXT_STEPS_STRIP_PLACEMENT_CLASS, PHOTO_BAR_SURFACE_CLASS } from './canvasCornerSeats';

export const SCREENSHOT_OFFER_LABEL = 'Make it Presentable';
export const SCREENSHOT_OFFER_RATIONALE = 'Trim the rim, add a calm backdrop, frame, shadow, and callouts.';

/**
 * True while a freshly opened or pasted single-layer raster document clearly looks like a screenshot.
 * Stays quiet on multi-layer documents (e.g. an image pasted onto an existing photo) and on real photos.
 */
export function useUntouchedScreenshot(wanted: boolean): boolean {
  const key = useEditorStore((state) => {
    if (!wanted || !state.document) return null;
    const { document: doc, history } = state;
    const singleUntouched = history.undoStack.length === 0 && doc.layers.length === 1
      && doc.layers[0]?.type === 'raster' && !doc.layers[0]?.text && !doc.layers[0]?.vector;
    return singleUntouched ? `${doc.id}:${doc.revision}` : null;
  });
  const [matched, setMatched] = useState<string | null>(null);

  useEffect(() => {
    if (!key) return;
    let gone = false;
    const look = async () => {
      const { looksLikeScreenshot } = await import('@/lib/screenshot/screenshotDetect');
      const { document: doc, resourceBridge } = useEditorStore.getState();
      if (gone || !doc || `${doc.id}:${doc.revision}` !== key) return;
      const sample = resourceBridge?.captureCompositeSampleAsync
        ? await resourceBridge.captureCompositeSampleAsync(512)
        : resourceBridge?.captureCompositeSample(512);
      if (sample && !gone) {
        const result = looksLikeScreenshot(
          { width: sample.width, height: sample.height, data: sample.data instanceof Uint8Array ? sample.data : new Uint8Array(sample.data) },
          { width: doc.width, height: doc.height },
        );
        setMatched(result.isScreenshot ? key : null);
      }
    };
    const timer = window.setTimeout(() => {
      look().catch(() => { /* Only the offer is missing; the menu has Image ▸ Screenshot…. */ });
    }, 320);
    return () => { gone = true; window.clearTimeout(timer); };
  }, [key]);

  return key !== null && matched === key;
}

/** Single quiet offer bar shown when Ask is open beside a freshly opened or pasted screenshot. */
export function ScreenshotOfferBar({ onDismiss, portal }: { readonly portal: HTMLElement; readonly onDismiss: () => void }) {
  return createPortal(
    <div className={NEXT_STEPS_STRIP_PLACEMENT_CLASS} data-contextual-action-seat="true">
      <section
        aria-label="Screenshot suggestion"
        className={PHOTO_BAR_SURFACE_CLASS + ' pointer-events-auto flex items-center gap-0.5 p-1 [animation:mo-reveal_var(--mo-enter)_var(--ease-out)_backwards] motion-reduce:animate-none'}
        data-contextual-action-bar="true"
        data-screenshot-offer-bar="true"
      >
        <button
          className="btn btn-ghost focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill [@media(pointer:coarse)]:h-11"
          onClick={openScreenshotStudio}
          type="button"
        >
          <ScreenshotFrame size={15} />
          {SCREENSHOT_OFFER_LABEL}
        </button>
        <button
          aria-label="Dismiss screenshot suggestion"
          className="btn btn-ghost focus-ring mo-press inline-grid h-7 w-7 shrink-0 place-items-center rounded text-muted hover:bg-button-fill hover:text-primary"
          onClick={onDismiss}
          type="button"
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </section>
    </div>,
    portal,
  );
}
