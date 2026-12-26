import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Separator, ToggleGroup, Tooltip, type ToggleGroupItem } from '@/ui/primitives';
import { BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';

import { findSizeLines } from './makeSizeLine';
import { useMeasureStore, type SizeLineStyle } from './measureStore';
import { formatPixelLength, formatRealLength, lineLengthAndAngle, parseRealLength } from './measureUnits';
import { addActiveLineAsSize, applyTypedRealLength, changeSizeLineStyle, straightenByActiveLine } from './sizeLineActions';

const END_ITEMS: ToggleGroupItem[] = [
  { value: 'bars', label: 'Bars' },
  { value: 'arrows', label: 'Arrows' },
  { value: 'dots', label: 'Dots' },
];

const INK_ITEMS: ToggleGroupItem[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

/** Returns focus to the canvas workspace after mouse clicks or scale entry so Enter/Escape work immediately. */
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
  const { line, refusal, refusalDocumentId, scales, style, unit } = useMeasureStore();
  const [typed, setTyped] = useState('');
  const scaleInputRef = useRef<HTMLInputElement>(null);

  const documentId = document?.id ?? null;
  const ownLine = line && document && line.documentId === document.id ? line : null;

  // Clear in-progress text and stale refusals on document switch, and drop stale draft text once the line clears.
  useEffect(() => {
    setTyped('');
    const store = useMeasureStore.getState();
    if (store.refusal && store.refusalDocumentId !== documentId) store.setRefusal(null);
  }, [documentId]);

  useEffect(() => {
    if (!ownLine) setTyped('');
  }, [ownLine]);

  // After Undo or Redo of a style change, keep the segmented controls truthful to the photo's unlocked live size lines.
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
  const scale = scales[document.id] ?? null;
  const ownRefusal = refusal && (refusalDocumentId === null || refusalDocumentId === document.id) ? refusal : null;
  const locale = globalThis.navigator?.language;
  const measured = ownLine ? lineLengthAndAngle(ownLine.start, ownLine.end) : null;
  const realText = measured && scale ? formatRealLength({ value: measured.pixels * scale.unitsPerPixel, unit: scale.unit }, locale) : null;
  const pixelText = measured ? formatPixelLength(measured.pixels, locale) : null;
  const angleText = measured ? `${measured.degrees.toLocaleString(locale)}°` : null;
  const readoutTooltip = realText && pixelText && angleText
    ? `${realText} · ${pixelText} · ${angleText}`
    : pixelText && angleText ? `${pixelText} · ${angleText}` : undefined;

  const commitScale = () => {
    if (applyTypedRealLength(typed)) {
      setTyped('');
      scaleInputRef.current?.blur();
      focusCanvasWorkspace();
    }
  };

  const handleAddAsSize = () => {
    if (addActiveLineAsSize(locale, typed)) {
      setTyped('');
      focusCanvasWorkspace();
    } else if (typed.trim()) {
      scaleInputRef.current?.focus();
    }
  };

  const pickStyle = (partial: Partial<SizeLineStyle>) => {
    changeSizeLineStyle(partial);
    // Mouse clicks return focus to the canvas so Enter adds the active line; keyboard arrow navigation stays in the group.
    const active = globalThis.document?.activeElement;
    if (active instanceof HTMLElement && !active.matches(':focus-visible')) focusCanvasWorkspace();
  };

  return (
    <div aria-label="Measure" className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-[12px] text-primary min-[1360px]:gap-2.5" role="group">
      {measured ? (
        <>
          <Tooltip content={readoutTooltip ?? ''} side="bottom">
            <span className="shrink-0 whitespace-nowrap tabular-nums" role="status">
              <span className="font-medium">{realText ?? pixelText}</span>
              <span className="text-secondary"> · {angleText}</span>
            </span>
          </Tooltip>
          <span className="-mx-0.5 h-6 shrink-0"><Separator orientation="vertical" /></span>
          <label className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] text-secondary">
            <span>This line is</span>
            <input
              aria-describedby={ownRefusal ? 'measure-refusal' : undefined}
              className={FIELD_CLASS.panel + ' !h-7 w-[88px] text-[12px] text-primary min-[1360px]:w-[96px]'}
              onBlur={() => {
                // Leaving the field after typing a valid real length applies it right away without needing a separate Set button.
                if (typed.trim() && parseRealLength(typed, unit)) {
                  applyTypedRealLength(typed);
                  setTyped('');
                }
              }}
              onChange={(event) => {
                setTyped(event.target.value);
                if (ownRefusal) useMeasureStore.getState().setRefusal(null);
              }}
              onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.stopPropagation();
                  commitScale();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  setTyped('');
                  useMeasureStore.getState().setRefusal(null);
                  event.currentTarget.blur();
                  focusCanvasWorkspace();
                }
              }}
              placeholder={scale ? realText ?? '60 cm' : '60 cm'}
              ref={scaleInputRef}
              value={typed}
            />
          </label>
          <span className="-mx-0.5 h-6 shrink-0"><Separator orientation="vertical" /></span>
          <button
            className={BUTTON_SECONDARY + ' shrink-0 !px-2.5'}
            onClick={() => straightenByActiveLine(actions?.startCropPreview)}
            onMouseDown={(event) => event.preventDefault()}
            type="button"
          >
            Straighten by This Line
          </button>
          <button
            className={BUTTON_PRIMARY + ' shrink-0 !px-2.5'}
            onClick={handleAddAsSize}
            onMouseDown={(event) => event.preventDefault()}
            type="button"
          >
            Add as Size
          </button>
          <span className="-mx-0.5 h-6 shrink-0"><Separator orientation="vertical" /></span>
        </>
      ) : null}
      <div className="flex shrink-0 items-center gap-2">
        <span className={measured ? 'hidden shrink-0 whitespace-nowrap text-[11px] text-secondary min-[1380px]:inline' : 'shrink-0 whitespace-nowrap text-[11px] text-secondary'}>
          Size lines
        </span>
        <div className="shrink-0 whitespace-nowrap [&>.control-segmented]:auto-cols-auto">
          <ToggleGroup
            items={END_ITEMS}
            label="Ends of a size line"
            onValueChange={(ends) => pickStyle({ ends: ends as SizeLineStyle['ends'] })}
            value={style.ends}
          />
        </div>
        <div className="shrink-0 whitespace-nowrap [&>.control-segmented]:auto-cols-auto">
          <ToggleGroup
            items={INK_ITEMS}
            label="Color of a size line"
            onValueChange={(ink) => pickStyle({ ink: ink as SizeLineStyle['ink'] })}
            value={style.ink}
          />
        </div>
      </div>
      {ownRefusal ? (
        <span className="min-w-0 truncate text-[11px] text-secondary" id="measure-refusal" role="status" title={ownRefusal}>
          {ownRefusal}
        </span>
      ) : null}
    </div>
  );
}
