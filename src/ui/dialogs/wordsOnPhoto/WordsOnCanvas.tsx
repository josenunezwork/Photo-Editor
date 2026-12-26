import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { SetWords, WordsPlace } from '@/lib/text/wordsOnPhoto/setWords';
import type { CutoutGround } from '@/lib/text/wordsOnPhoto/wordsInk';
import { useEditorStore } from '@/state/editorStore';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { isOverCanvas, isPhotoSheetBackdrop, photoPointAt } from '@/ui/dialogs/photoSheet';

import { WordsDrawing } from './WordsDrawing';

/** Room between the words and the frame round them, in screen pixels. A press in it takes hold of the words too. */
const FRAME_ROOM = 12;

interface WordsOnCanvasProps {
  readonly words: SetWords;
  readonly photo: { readonly width: number; readonly height: number };
  readonly cutoutGround: CutoutGround;
  /** Nobody typed them: they show where words will stand. */
  readonly isSample: boolean;
  /** The arrow keys are moving them. */
  readonly isKeyed: boolean;
  readonly onPress: () => void;
  readonly onMove: (place: WordsPlace) => void;
  readonly onDragEnd: () => void;
}

/**
 * The words on the photo itself, as they will be. They can be dragged; a frame shows round them under the pointer and
 * while they move. The clear layer behind the window covers the photo, so the presses are taken from that.
 */
export function WordsOnCanvas(props: WordsOnCanvasProps) {
  const { cutoutGround, isKeyed, isSample, words: { box, isSeeThrough, parts } } = props;
  const { panX, panY, zoom } = useEditorStore((state) => state.viewport);
  const [isTouched, setIsTouched] = useState(false);
  const live = useRef(props);
  useLayoutEffect(() => { live.current = props; });

  useEffect(() => {
    let drag: { readonly backdrop: HTMLElement; readonly from: WordsPlace; readonly pointerId: number; readonly x: number; readonly y: number } | null = null;
    const isOnWords = (event: MouseEvent) => {
      const at = isPhotoSheetBackdrop(event.target) ? photoPointAt(event.clientX, event.clientY) : null;
      const { x, y, w, h } = live.current.words.box, room = FRAME_ROOM / useEditorStore.getState().viewport.zoom;
      return at !== null && at.x > x - room && at.x < x + w + room && at.y > y - room && at.y < y + h + room;
    };
    const press = (event: PointerEvent) => {
      if (drag || event.button !== 0 || !event.isPrimary || !isPhotoSheetBackdrop(event.target) || !isOnWords(event)) return;
      event.preventDefault();
      event.stopPropagation();
      drag = { backdrop: event.target, from: live.current.words.place, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      drag.backdrop.style.cursor = 'grabbing';
      live.current.onPress();
    };
    const letGo = (commit: boolean) => {
      if (drag) drag.backdrop.style.cursor = 'grab';
      const wasDragging = drag !== null;
      drag = null;
      if (wasDragging && commit) live.current.onDragEnd();
    };
    const move = (event: PointerEvent) => {
      if (drag && event.pointerId === drag.pointerId && event.buttons !== 0) {
        const { onMove, photo } = live.current, { zoom: scale } = useEditorStore.getState().viewport;
        onMove({ ...drag.from, x: drag.from.x + (event.clientX - drag.x) / scale / photo.width, y: drag.from.y + (event.clientY - drag.y) / scale / photo.height });
        return;
      }
      if (drag) letGo(true);
      const isOn = isOnWords(event);
      setIsTouched(isOn);
      if (isPhotoSheetBackdrop(event.target)) event.target.style.cursor = isOn ? 'grab' : '';
    };
    const release = (event: PointerEvent) => { if (event.pointerId === drag?.pointerId) letGo(true); };
    // Ahead of the window, which Escape would close: the words go back to where they were.
    const escape = (event: KeyboardEvent) => {
      if (!drag || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      live.current.onMove(drag.from);
      letGo(false);
    };
    const keepFocus = (event: MouseEvent) => { if (isOnWords(event)) event.preventDefault(); };
    const zoomPhoto = (event: WheelEvent) => {
      if (!isPhotoSheetBackdrop(event.target) || !isOverCanvas(event.clientX, event.clientY)) return;
      event.preventDefault();
      event.stopPropagation();
      globalThis.document.querySelector('[data-canvas-tool-surface]')?.dispatchEvent(new WheelEvent('wheel', event));
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('mousedown', keepFocus, true);
    window.addEventListener('wheel', zoomPhoto, { capture: true, passive: false });
    const stopEscape = addCanvasKeyListener(window, 'keydown', escape, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('mousedown', keepFocus, true);
      window.removeEventListener('wheel', zoomPhoto, true);
      stopEscape();
    };
  }, []);

  const workspace = globalThis.document.getElementById('canvas-workspace');
  if (!workspace) return null;
  return createPortal(
    <div aria-hidden="true" className="pointer-events-none absolute left-0 top-0 z-10" data-words-on-photo="" style={{ transform: `translate(${panX}px, ${panY}px)` }}>
      {isSeeThrough && cutoutGround === 'light' ? (
        <div
          className="absolute rounded-mark"
          style={{
            background: 'color-mix(in srgb, var(--brush-ground-light) 88%, transparent)',
            height: box.h * zoom + 16, left: box.x * zoom - 10, top: box.y * zoom - 8, width: box.w * zoom + 20,
          }}
        />
      ) : null}
      <div style={{ opacity: isSample ? 0.65 : 1 }}><WordsDrawing parts={parts} scale={zoom} /></div>
      {isTouched || isKeyed ? (
        <div
          className="absolute rounded-sm"
          style={{
            boxShadow: '0 0 0 1px var(--canvas-ink), 0 0 0 2px var(--canvas-ink-casing), inset 0 0 0 1px var(--canvas-ink-casing)',
            height: box.h * zoom + FRAME_ROOM * 2, left: box.x * zoom - FRAME_ROOM, top: box.y * zoom - FRAME_ROOM, width: box.w * zoom + FRAME_ROOM * 2,
          }}
        />
      ) : null}
    </div>,
    workspace,
  );
}
