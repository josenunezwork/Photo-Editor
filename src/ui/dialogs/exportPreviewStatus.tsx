import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEventHandler, type ReactNode } from 'react';
import { clsx } from 'clsx';

import { EXPORT_CODEC_COPY } from '@/lib/export/exportCodecCopy';
import { formatExportBytes } from '@/lib/export/exportSizePresets';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { ScopeSourceData } from '@/state/layerResourceBridge';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { WAIT_QUIET_MS } from '@/ui/primitives/Waiting';

export interface MeasuredSize { readonly bytes: number; readonly estimated: boolean }
export const exportSizeText = ({ bytes, estimated }: MeasuredSize): string => (estimated ? '≈ ' : '') + formatExportBytes(bytes);

export const PREVIEW_PLATE_CLASS = 'pointer-events-none absolute flex max-w-[calc(100%-24px)] items-center gap-1.5 rounded bg-elevated px-2 py-1 text-[11px] text-secondary shadow-xl';
/** A suggestion under the format choice: quiet, because nothing is wrong with the file as set. */
export const QUIET_NOTE_CLASS = 'flex flex-wrap items-baseline gap-x-1.5 text-[11px] leading-4 text-muted';
/** A small action among running words, underlined so it reads as one. */
export const QUIET_LINK_CLASS = 'btn btn-ghost btn-hit focus-ring relative rounded-inner text-[11px] font-medium leading-4 text-secondary underline underline-offset-2 transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:min-h-11';
/** Once the busy pill appears, keep it readable for a short beat so it never flashes for a single frame. */
const MIN_VISIBLE_MS = 300;
/** The longest side of the small copy that is looked through for transparent areas. */
const TRANSPARENCY_LOOK_EDGE = 256;
/** Export opens without the answer after this long, rather than keep a person waiting for it. */
const TRANSPARENCY_LOOK_MS = 600;

/** Says the picture is being made, once it has taken long enough to notice. */
export function PreviewBusy({ active, label }: { active: boolean; label: string }) {
  const [shown, setShown] = useState(false);
  const shownAtRef = useRef<number | null>(null);
  useEffect(() => {
    if (active) {
      if (shownAtRef.current !== null) return undefined;
      const timer = window.setTimeout(() => {
        shownAtRef.current = performance.now();
        setShown(true);
      }, WAIT_QUIET_MS);
      return () => { window.clearTimeout(timer); };
    }
    if (shownAtRef.current === null) return undefined;
    const remain = Math.max(0, MIN_VISIBLE_MS - (performance.now() - shownAtRef.current));
    const timer = window.setTimeout(() => {
      shownAtRef.current = null;
      setShown(false);
    }, remain);
    return () => { window.clearTimeout(timer); };
  }, [active]);
  return shown ? <div className={clsx(PREVIEW_PLATE_CLASS, 'right-3 top-3 animate-fade-in motion-reduce:animate-none')}><BusyMark size={12} />{label}</div> : null;
}

/** Whether the photo lets through what is behind it. The outermost pixels do not count: a turned photo is soft there. */
function hasTransparentAreas({ data, height, width }: ScopeSourceData): boolean {
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) if (data[(y * width + x) * 4 + 3]! < 250) return true;
  }
  return false;
}

/**
 * Whether the photo has see-through areas; undefined while that is still being looked at. A look that takes too long
 * counts as no at first. `takeCorrection` is true once when it then says yes and nobody has pressed anything since.
 */
export function useSeeThroughLook(document: Document | null): { seeThrough: boolean | undefined; takeCorrection: () => boolean } {
  const read = useEditorStore((state) => state.resourceBridge?.captureCompositeSampleAsync);
  const [look, setLook] = useState<{ document: Document; seeThrough: boolean } | null>(null);
  const correctionRef = useRef(false);
  const takeCorrection = useCallback(() => {
    const corrects = correctionRef.current;
    correctionRef.current = false;
    return corrects;
  }, []);
  useLayoutEffect(() => {
    correctionRef.current = false;
    if (!document || !read) return;
    const looking = new AbortController(), { signal } = looking;
    let untouched = false;
    const touch = () => { untouched = false; };
    const timer = window.setTimeout(() => {
      untouched = true;
      for (const press of ['pointerdown', 'keydown']) window.addEventListener(press, touch, { capture: true, signal });
      setLook({ document, seeThrough: false });
    }, TRANSPARENCY_LOOK_MS);
    const answer = (seeThrough: boolean) => {
      if (signal.aborted) return;
      window.clearTimeout(timer);
      correctionRef.current = seeThrough && untouched;
      setLook({ document, seeThrough });
    };
    void read(TRANSPARENCY_LOOK_EDGE, signal).then((small) => answer(small !== null && hasTransparentAreas(small)), () => answer(false));
    return () => { window.clearTimeout(timer); looking.abort(); };
  }, [document, read]);
  return { seeThrough: !document || !read ? false : look?.document === document ? look.seeThrough : undefined, takeCorrection };
}

/** Says that a JPEG fills the transparent areas, with the way to keep them. When there is nothing to say, it shows the note it holds. */
export function TransparentAreasNote({ children, fill, onUsePng, shown }: {
  children: ReactNode;
  fill: 'white' | 'black';
  onUsePng: MouseEventHandler<HTMLButtonElement>;
  shown: boolean;
}) {
  if (!shown) return children;
  return <div className={QUIET_NOTE_CLASS}>
    <p className="min-w-0">{EXPORT_CODEC_COPY.transparentFilled(fill)}</p>
    <button type="button" className={QUIET_LINK_CLASS} onClick={onUsePng}>{EXPORT_CODEC_COPY.useTransparentPng}</button>
  </div>;
}
