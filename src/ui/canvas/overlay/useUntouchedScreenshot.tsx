import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

import { openScreenshotStudio } from '@/lib/shell/screenshotState';
import { useEditorStore } from '@/state/editorStore';
import { ScreenshotFrame } from '@/ui/icons/glyphs/place';

import { NEXT_STEPS_STRIP_PLACEMENT_CLASS, PHOTO_BAR_SURFACE_CLASS } from './canvasCornerSeats';

export const SCREENSHOT_OFFER_LABEL = 'Make it Presentable';
export const SCREENSHOT_OFFER_RATIONALE = 'Trim the rim, add a calm backdrop, neutral frame, and soft shadow.';

/** True while a freshly opened or pasted single-layer raster document clearly looks like a screenshot. */
export function useUntouchedScreenshot(wanted: boolean): boolean {
  const key = useEditorStore((s) => {
    if (!wanted || !s.document) return null;
    const { document: d, history } = s, first = d.layers[0];
    return history.undoStack.length === 0 && d.layers.length === 1 && first?.type === 'raster' && !first.text && !first.vector ? `${d.id}:${d.revision}` : null;
  });
  const [matched, setMatched] = useState<string | null>(null);
  useEffect(() => {
    if (!key) return;
    let gone = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const { looksLikeScreenshot } = await import('@/ui/canvas/screenshot-lazy/screenshotDetect');
        const { document: d, resourceBridge } = useEditorStore.getState();
        if (gone || !d || `${d.id}:${d.revision}` !== key) return;
        const s = resourceBridge?.captureCompositeSampleAsync ? await resourceBridge.captureCompositeSampleAsync(512) : resourceBridge?.captureCompositeSample(512);
        if (s && !gone) setMatched(looksLikeScreenshot({ width: s.width, height: s.height, data: s.data instanceof Uint8Array ? s.data : new Uint8Array(s.data) }, d) ? key : null);
      })().catch(() => { /* Only the offer is missing; Image ▸ Screenshot… stays available. */ });
    }, 320);
    return () => { gone = true; window.clearTimeout(timer); };
  }, [key]);
  return key !== null && matched === key;
}

export function ScreenshotOfferBar({ onDismiss, portal }: { readonly portal: HTMLElement; readonly onDismiss: () => void }) {
  return createPortal(
    <div className={NEXT_STEPS_STRIP_PLACEMENT_CLASS} data-contextual-action-seat="true">
      <section aria-label="Screenshot suggestion" className={PHOTO_BAR_SURFACE_CLASS + ' pointer-events-auto flex items-center gap-0.5 p-1 [animation:mo-reveal_var(--mo-enter)_var(--ease-out)_backwards] motion-reduce:animate-none'} data-contextual-action-bar="true" data-screenshot-offer-bar="true">
        <button className="btn btn-ghost focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill [@media(pointer:coarse)]:h-11" onClick={openScreenshotStudio} type="button">
          <ScreenshotFrame size={15} />{SCREENSHOT_OFFER_LABEL}
        </button>
        <button aria-label="Dismiss screenshot suggestion" className="btn btn-ghost focus-ring mo-press inline-grid h-7 w-7 shrink-0 place-items-center rounded text-muted hover:bg-button-fill hover:text-primary" onClick={onDismiss} type="button">
          <X aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </section>
    </div>,
    portal,
  );
}
