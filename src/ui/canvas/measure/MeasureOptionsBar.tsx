import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Separator } from '@/ui/primitives';
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY, BUTTON_SEGMENT, SEGMENT_TRACK } from '@/ui/primitives/buttonStyles';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';

import { findSizeLines } from './makeSizeLine';
import { useMeasureStore, type SizeLineStyle } from './measureStore';
import { formatPixelLength, formatRealLength, lineLengthAndAngle } from './measureUnits';
import { addActiveLineAsSize, applyTypedRealLength, changeSizeLineStyle, straightenByActiveLine } from './sizeLineActions';

const ENDS: readonly { readonly id: SizeLineStyle['ends']; readonly label: string }[] = [
  { id: 'bars', label: 'Bars' },
  { id: 'arrows', label: 'Arrows' },
  { id: 'dots', label: 'Dots' },
];

/** Returns focus to the canvas workspace after a mouse click or submitted scale so Enter/Escape work immediately. */
function focusCanvasWorkspace(): void {
  const workspace = globalThis.document?.getElementById('canvas-workspace');
  if (workspace instanceof HTMLElement) workspace.focus({ preventScroll: true });
}

/**
 * Measure's controls in the top options row: live length and angle readout, real-length scale input,
 * Straighten by This Line, Add as Size, and the one-place style for every size line on the photo.
 */
export function MeasureOptionsBar() {
  const document = useEditorStore((state) => state.document);
  const undoTopLabel = useEditorStore((state) => state.history.undoStack.at(-1)?.label ?? null);
  const redoTopLabel = useEditorStore((state) => state.history.redoStack.at(-1)?.label ?? null);
  const actions = useOptionalCanvasActions();
  const { line, refusal, scales, style } = useMeasureStore();
  const [typed, setTyped] = useState('');
  const scaleInputRef = useRef<HTMLInputElement>(null);

  // After Undo or Redo of a style change, keep the segmented buttons truthful to the photo's unlocked live size lines.
  useEffect(() => {
    if (!document || (redoTopLabel !== 'Change size line style' && undoTopLabel !== 'Change size line style')) return;
    const live = findSizeLines(document, { unlockedOnly: true });
    if (live.length === 0) return;
    const first = live[0]!.style;
    if (live.every((item) => item.style.ends === first.ends && item.style.ink === first.ink)) {
      const current = useMeasureStore.getState().style;
      if (current.ends !== first.ends || current.ink !== first.ink) useMeasureStore.getState().setStyle(first);
    }
  }, [document, redoTopLabel, undoTopLabel]);

  if (!document) return null;
  const ownLine = line && line.documentId === document.id ? line : null;
  const scale = scales[document.id] ?? null;
  const locale = globalThis.navigator?.language;
  const measured = ownLine ? lineLengthAndAngle(ownLine.start, ownLine.end) : null;
  const realText = measured && scale ? formatRealLength({ value: measured.pixels * scale.unitsPerPixel, unit: scale.unit }, locale) : null;
  const pixelText = measured ? formatPixelLength(measured.pixels, locale) : null;
  const angleText = measured ? `${measured.degrees.toLocaleString(locale)}°` : null;

  const commitScale = () => {
    if (applyTypedRealLength(typed)) {
      setTyped('');
      scaleInputRef.current?.blur();
      focusCanvasWorkspace();
    }
  };

  const pickStyle = (event: MouseEvent<HTMLButtonElement>, partial: Partial<SizeLineStyle>) => {
    changeSizeLineStyle(partial);
    // A mouse click on a style segment returns focus to the canvas so Enter still adds the active line; keyboard Tab+Enter keeps focus.
    if (event.detail > 0) {
      event.currentTarget.blur();
      focusCanvasWorkspace();
    }
  };

  return (
    <div aria-label="Measure" className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-[12px] text-primary min-[1360px]:gap-2" role="group">
      {measured ? (
        <>
          <span className="shrink-0 whitespace-nowrap tabular-nums" role="status">
            {realText ? (
              <>
                <span className="font-medium">{realText}</span>
                <span className="hidden text-secondary min-[1360px]:inline"> · {pixelText}</span>
              </>
            ) : (
              <span className="font-medium">{pixelText}</span>
            )}
            <span className="text-secondary"> · {angleText}</span>
          </span>
          <span className="-mx-0.5 h-5 shrink-0"><Separator orientation="vertical" /></span>
          <label className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-secondary">
            <span>This line is</span>
            <input
              aria-describedby={refusal ? 'measure-refusal' : undefined}
              className={FIELD_CLASS.panel + ' !h-7 w-[80px] min-[1360px]:w-[92px]'}
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.stopPropagation();
                  commitScale();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  setTyped('');
                  event.currentTarget.blur();
                  focusCanvasWorkspace();
                }
              }}
              placeholder={scale ? realText ?? '60 cm' : '60 cm'}
              ref={scaleInputRef}
              value={typed}
            />
          </label>
          <button className={BUTTON_GHOST + ' shrink-0 !px-2'} disabled={!typed.trim()} onClick={commitScale} type="button">Set</button>
          <span className="-mx-0.5 h-5 shrink-0"><Separator orientation="vertical" /></span>
          <button className={BUTTON_SECONDARY + ' shrink-0 !px-2 min-[1360px]:!px-2.5'} onClick={() => straightenByActiveLine(actions?.startCropPreview)} type="button">
            Straighten by This Line
          </button>
          <button className={BUTTON_PRIMARY + ' shrink-0 !px-2 min-[1360px]:!px-2.5'} onClick={() => addActiveLineAsSize(locale)} type="button">
            Add as Size
          </button>
          <span className="-mx-0.5 h-5 shrink-0"><Separator orientation="vertical" /></span>
        </>
      ) : null}
      <span className="hidden shrink-0 whitespace-nowrap text-[11px] text-secondary min-[1380px]:inline">Size lines</span>
      <span aria-label="Ends of a size line" className={SEGMENT_TRACK + ' shrink-0'} role="group">
        {ENDS.map(({ id, label }) => (
          <button
            aria-pressed={style.ends === id}
            className={BUTTON_SEGMENT}
            key={id}
            onClick={(event) => pickStyle(event, { ends: id })}
            type="button"
          >
            {label}
          </button>
        ))}
      </span>
      <span aria-label="Color of a size line" className={SEGMENT_TRACK + ' shrink-0'} role="group">
        <button aria-pressed={style.ink === 'dark'} className={BUTTON_SEGMENT} onClick={(event) => pickStyle(event, { ink: 'dark' })} type="button">
          Dark
        </button>
        <button aria-pressed={style.ink === 'light'} className={BUTTON_SEGMENT} onClick={(event) => pickStyle(event, { ink: 'light' })} type="button">
          Light
        </button>
      </span>
      {refusal ? (
        <span className="min-w-0 truncate text-[11px] text-secondary" id="measure-refusal" role="status" title={refusal}>
          {refusal}
        </span>
      ) : null}
    </div>
  );
}
