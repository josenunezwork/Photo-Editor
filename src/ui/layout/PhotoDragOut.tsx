import { Download } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { canDragFileOut, onPointAtDragOut } from '@/lib/export/dragOut';
import { formatExportBytes } from '@/lib/export/exportByteText';
import { DragOutFile, startNativeFileDrag, type DragOutState } from '@/ui/canvas/hooks/dragOutFile';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { dimensionText } from '@/lib/shell/copyFormat';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { SHORTCUTS } from '@/lib/shell/shortcutLabels';
import type { SmallPhotoPicture, SmallPhotoVariant } from '@/lib/shell/smallPhotoPictures';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ROW_CHECKER_CLASS } from '@/ui/panels/LayerRowParts';
import { useSmallPhotoPictures, useSmallPicture } from '@/ui/panels/adjust/useSmallPhotoPictures';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { PHOTO_DRAG_OUT_COPY as COPY } from './photoDragOutCopy';
import { PhotoOnItsWay } from './PhotoOnItsWay';

const TILE = { width: 32, height: 22 } as const;
/** A pointer on its way to the menus makes no file; one that comes to rest does. */
const REST_MS = 120;
const SETTLE_MS = 250;
const HINT_MS = 8000;
const HINT_KEY = 'gimpshop:dragOutHint';

function hintSeen(): boolean {
  try { return localStorage.getItem(HINT_KEY) !== null; } catch { return true; }
}
function rememberHint(): void {
  try { localStorage.setItem(HINT_KEY, 'seen'); } catch { /* Unwritable storage reads as seen. */ }
}

/** In a narrow window the menus need its room. */
const EXPORT_WORD = <span className="hidden lg:inline">{COPY.button}</span>;

interface PhotoDragOutProps {
  readonly onExport: () => void;
}

/** Export in the top bar. Where a drag can become a file it is the photo itself; elsewhere a plain button. */
export function PhotoDragOut({ onExport }: PhotoDragOutProps) {
  if (canDragFileOut()) return <PhotoToDrag onExport={onExport} />;
  return (
    <Tooltip content={EXPORT_IMAGE_COPY.title} shortcut={SHORTCUTS.export} side="bottom">
      <button
        aria-label={EXPORT_IMAGE_COPY.title}
        className="btn btn-ghost focus-ring mo-press ml-auto mr-1 inline-flex h-7 shrink-0 items-center gap-1.5 rounded px-1.5 text-[12px] font-medium text-primary hover:bg-hover"
        data-photo-drag-out="none"
        onClick={onExport}
        type="button"
      >
        <Download aria-hidden="true" className="h-4 w-4" />
        {EXPORT_WORD}
      </button>
    </Tooltip>
  );
}

/** The photo as it is now, small. Drag it out of the window for a file made as the last export was; press it for Export. */
function PhotoToDrag({ onExport }: PhotoDragOutProps) {
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const layer = activeLayerOf(document);
  const [state, setState] = useState<DragOutState>({ kind: 'none' });
  const [file] = useState(() => new DragOutFile(setState));
  const timer = useRef(0);
  const resting = useRef(false);

  // The mode the layer already has: the drawing is then the photo itself.
  const mode = layer?.blendMode;
  const variants = useMemo<readonly SmallPhotoVariant[]>(() => (mode ? [{ key: 'photo', kind: 'blend', mode }] : []), [mode]);
  const shelf = useSmallPhotoPictures({ document, enabled: document !== null, layerId: layer?.id, readSource: actions?.smallPhotoSource, tile: TILE, variants });
  const picture = useSmallPicture(shelf, 'photo');
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const prepareAfter = useCallback((ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { if (actions) file.prepare(actions, null); }, ms);
  }, [actions, file]);

  useEffect(() => {
    if (file.isStale()) file.discard();
    if (resting.current) prepareAfter(SETTLE_MS);
  }, [document, file, prepareAfter]);
  useEffect(() => () => { window.clearTimeout(timer.current); file.discard(); }, [file]);

  const { hinting, stopHinting } = useDragOutHint();

  const detail = state.kind === 'refused' ? state.reason
    : state.kind === 'making' ? COPY.making
      : state.kind === 'ready'
        ? COPY.ready(state.file.fileName.split('.').pop()!.toUpperCase(), dimensionText(state.file.width, state.file.height), formatExportBytes(state.file.blob.size))
        : COPY.click;

  return (
    // The key brings back a bubble that an earlier press on the picture closed.
    <Tooltip content={COPY.title} detail={COPY.where} key={hinting ? 'hint' : 'rest'} more={detail} open={hinting || undefined} side="bottom">
      <button
        aria-label={COPY.label}
        className="focus-ring mo-press relative mr-1 inline-flex h-7 shrink-0 cursor-grab items-center gap-1.5 overflow-hidden rounded px-0.5 text-[12px] font-medium text-primary hover:bg-hover active:cursor-grabbing lg:px-1.5"
        data-photo-drag-out={state.kind}
        draggable
        onClick={() => { stopHinting(); onExport(); }}
        onDragStart={(event) => {
          stopHinting();
          const ready = file.current(null);
          if (!ready) {
            event.preventDefault();
            if (actions) file.prepare(actions, null);
            actions?.showToast(state.kind === 'refused' ? state.reason : COPY.early, 'info');
            return;
          }
          rememberHint();
          if (startNativeFileDrag(ready)) { event.preventDefault(); return; }
          event.dataTransfer.effectAllowed = 'copy';
          file.attach(event.dataTransfer, ready);
          if (canvasRef.current) event.dataTransfer.setDragImage(canvasRef.current, 0, 0);
        }}
        onPointerDown={() => prepareAfter(0)}
        onPointerEnter={() => { resting.current = true; prepareAfter(REST_MS); }}
        onPointerLeave={() => { resting.current = false; window.clearTimeout(timer.current); }}
        type="button"
      >
        <span className="relative grid h-[22px] w-8 shrink-0 place-items-center overflow-hidden rounded-sm">
          {picture ? (
            <PhotoPicture canvasRef={canvasRef} picture={picture} />
          ) : <span aria-hidden="true" className="h-[22px] w-8 rounded-sm bg-control-fill" />}
          {state.kind === 'making' || picture === undefined ? <SkeletonSheen /> : null}
        </span>
        {EXPORT_WORD}
        <PhotoOnItsWay place="photo" />
      </button>
    </Tooltip>
  );
}

/** Its own component, so that a picture mounted again is drawn again. */
function PhotoPicture({ canvasRef, picture }: { canvasRef: RefObject<HTMLCanvasElement>; picture: SmallPhotoPicture }) {
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    canvas.width = picture.width;
    canvas.height = picture.height;
    const image = context.createImageData(picture.width, picture.height);
    image.data.set(picture.data);
    context.putImageData(image, 0, 0);
  }, [canvasRef, picture]);
  return <canvas aria-hidden="true" className={'pointer-events-none max-h-[22px] max-w-8 rounded-sm ' + ROW_CHECKER_CLASS} ref={canvasRef}
    style={{ animation: 'wait-arrive var(--mo-swap) var(--ease-out) backwards' }} />;
}

/** Shown once, after the first export, when the person has just had a use for it; or when they ask for it in Search Commands. */
function useDragOutHint(): { readonly hinting: boolean; readonly stopHinting: () => void } {
  const [hinting, setHinting] = useState(false);
  const stopHinting = useCallback(() => setHinting(false), []);
  useEffect(() => onPointAtDragOut(() => setHinting(true)), []);
  useEffect(() => {
    if (hintSeen()) return undefined;
    let wait = 0;
    // The Export dialog may still be open over the top bar.
    const showWhenClear = () => {
      if (globalThis.document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)) { wait = window.setTimeout(showWhenClear, 400); return; }
      rememberHint();
      setHinting(true);
    };
    const stop = useEditorStore.subscribe((state, before) => {
      if (state.recentFiles === before.recentFiles || state.recentFiles[0]?.kind !== 'export' || wait !== 0 || hintSeen()) return;
      wait = window.setTimeout(showWhenClear, 400);
    });
    return () => { stop(); window.clearTimeout(wait); };
  }, []);
  useEffect(() => {
    if (!hinting) return undefined;
    const timer = window.setTimeout(stopHinting, HINT_MS);
    window.addEventListener('pointerdown', stopHinting, true);
    window.addEventListener('keydown', stopHinting, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', stopHinting, true);
      window.removeEventListener('keydown', stopHinting, true);
    };
  }, [hinting, stopHinting]);
  return { hinting, stopHinting };
}
