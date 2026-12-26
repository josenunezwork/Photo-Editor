import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Separator, ToggleGroup, Tooltip, type ToggleGroupItem } from '@/ui/primitives';
import { BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { findSizeLines } from './makeSizeLine';
import { formatPixelLength, formatRealLength, lineLengthAndAngle, parseRealLength } from './measureUnits';
import { addActiveLineAsSize, applyTypedRealLength, changeSizeLineStyle, straightenByActiveLine, useMeasureStore, type SizeLineStyle } from './sizeLineActions';

const END_ITEMS: ToggleGroupItem[] = [{ value: 'bars', label: 'Bars' }, { value: 'arrows', label: 'Arrows' }, { value: 'dots', label: 'Dots' }];
const INK_ITEMS: ToggleGroupItem[] = [{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }];
const focusCanvas = () => { const ws = globalThis.document?.getElementById('canvas-workspace'); if (ws instanceof HTMLElement) ws.focus({ preventScroll: true }); };

export function MeasureOptionsBar() {
  const document = useEditorStore((s) => s.document), actions = useOptionalCanvasActions();
  const historyTop = useEditorStore((s) => s.history.undoStack.at(-1)?.label === 'Change size line style' || s.history.redoStack.at(-1)?.label === 'Change size line style');
  const { line, refusal, refusalDocumentId, scales, style, unit } = useMeasureStore();
  const [typed, setTyped] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const docId = document?.id ?? null, ownLine = line && document && line.documentId === document.id ? line : null;

  useEffect(() => {
    setTyped('');
    const s = useMeasureStore.getState();
    if (s.line && s.line.documentId !== docId) s.setLine(null);
    if (s.refusal && s.refusalDocumentId !== docId) s.setRefusal(null);
  }, [docId]);
  useEffect(() => () => {
    const s = useMeasureStore.getState();
    if (s.line) s.setLine(null);
    if (s.refusal) s.setRefusal(null);
  }, []);
  useEffect(() => { if (!ownLine) setTyped(''); }, [ownLine]);
  useEffect(() => {
    if (!document || !historyTop) return;
    const live = findSizeLines(document, { unlockedOnly: true }), first = live[0]?.style, cur = useMeasureStore.getState().style;
    if (first && live.every((l) => l.style.ends === first.ends && l.style.ink === first.ink) && (cur.ends !== first.ends || cur.ink !== first.ink)) useMeasureStore.getState().setStyle(first);
  }, [document, historyTop]);

  if (!document) return null;
  const scale = scales[document.id] ?? null, locale = globalThis.navigator?.language;
  const ownRefusal = refusal && (refusalDocumentId === null || refusalDocumentId === document.id) ? refusal : null;
  const measured = ownLine ? lineLengthAndAngle(ownLine.start, ownLine.end) : null;
  const realText = measured && scale ? formatRealLength({ value: measured.pixels * scale.unitsPerPixel, unit: scale.unit }, locale) : null;
  const pixelText = measured ? formatPixelLength(measured.pixels, locale) : null;
  const angleText = measured ? `${measured.degrees.toLocaleString(locale)}°` : null;
  const pickStyle = (partial: Partial<SizeLineStyle>) => { changeSizeLineStyle(partial); if (globalThis.document?.activeElement instanceof HTMLElement && !globalThis.document.activeElement.matches(':focus-visible')) focusCanvas(); };

  return (
    <div aria-label="Measure" className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-[12px] text-primary min-[1360px]:gap-2.5" role="group">
      {measured ? (
        <>
          <Tooltip content={realText ? `${realText} · ${pixelText} · ${angleText}` : `${pixelText} · ${angleText}`} side="bottom">
            <span className="shrink-0 whitespace-nowrap tabular-nums" role="status"><span className="font-medium">{realText ?? pixelText}</span><span className="text-secondary"> · {angleText}</span></span>
          </Tooltip>
          <span className="-mx-0.5 h-6 shrink-0"><Separator orientation="vertical" /></span>
          <label className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] text-secondary">
            <span>This line is</span>
            <input
              aria-describedby={ownRefusal ? 'measure-refusal' : undefined}
              className={FIELD_CLASS.panel + ' !h-7 w-[88px] text-[12px] text-primary min-[1360px]:w-[96px]'}
              onBlur={() => { if (typed.trim() && parseRealLength(typed, unit)) { applyTypedRealLength(typed); setTyped(''); } }}
              onChange={(e) => { setTyped(e.target.value); if (ownRefusal) useMeasureStore.getState().setRefusal(null); }}
              onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (applyTypedRealLength(typed)) { setTyped(''); inputRef.current?.blur(); focusCanvas(); } }
                else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setTyped(''); useMeasureStore.getState().setRefusal(null); e.currentTarget.blur(); focusCanvas(); }
              }}
              placeholder={scale ? realText ?? '60 cm' : '60 cm'}
              ref={inputRef}
              value={typed}
            />
          </label>
          <span className="-mx-0.5 h-6 shrink-0"><Separator orientation="vertical" /></span>
          <button className={BUTTON_SECONDARY + ' shrink-0 !px-2.5'} onClick={() => straightenByActiveLine(actions?.startCropPreview)} onMouseDown={(e) => e.preventDefault()} type="button">Straighten by This Line</button>
          <button className={BUTTON_PRIMARY + ' shrink-0 !px-2.5'} onClick={() => { if (addActiveLineAsSize(locale, typed)) { setTyped(''); focusCanvas(); } else if (typed.trim()) inputRef.current?.focus(); }} onMouseDown={(e) => e.preventDefault()} type="button">Add as Size</button>
          <span className="-mx-0.5 h-6 shrink-0"><Separator orientation="vertical" /></span>
        </>
      ) : null}
      <div className="flex shrink-0 items-center gap-2">
        <span className={(measured ? 'hidden min-[1380px]:inline ' : '') + 'shrink-0 whitespace-nowrap text-[11px] text-secondary'}>Size lines</span>
        <div className="shrink-0 whitespace-nowrap [&>.control-segmented]:auto-cols-auto"><ToggleGroup items={END_ITEMS} label="Ends of a size line" onValueChange={(ends) => pickStyle({ ends: ends as SizeLineStyle['ends'] })} value={style.ends} /></div>
        <div className="shrink-0 whitespace-nowrap [&>.control-segmented]:auto-cols-auto"><ToggleGroup items={INK_ITEMS} label="Color of a size line" onValueChange={(ink) => pickStyle({ ink: ink as SizeLineStyle['ink'] })} value={style.ink} /></div>
      </div>
      {ownRefusal ? <span className="min-w-0 truncate text-[11px] text-secondary" id="measure-refusal" role="status" title={ownRefusal}>{ownRefusal}</span> : null}
    </div>
  );
}
