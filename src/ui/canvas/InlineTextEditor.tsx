import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

import { resolveRunStyle, type ResolvedRunStyle, type TextContent } from '@/model/Layer';
import { resolveTextEditingLayout, type TextEditingLayout } from '@/lib/textEditing';

interface Props {
  readonly ariaLabel: string;
  readonly text: TextContent;
  readonly value: string;
  readonly zoom: number;
  readonly fallbackHeight: number;
  readonly inputRef: RefObject<HTMLTextAreaElement | null>;
  readonly onChange: (value: string) => void;
  readonly onCancel: () => void;
  readonly onCommit: () => void;
  readonly onCompositionChange?: (composing: boolean) => void;
}

function canvasLayout(text: TextContent): TextEditingLayout {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  // The measurer must reflect whichever run the layout engine is measuring, not
  // just the layer default: a caret stop past a style boundary would otherwise
  // be measured under the wrong font and the caret would land in the wrong place.
  let current = resolveRunStyle(text, undefined);
  const fallback = { measureText: (value: string) => ({ width: Array.from(value).length * current.fontSize * 0.6 } as TextMetrics) };
  const estimate = (style: ResolvedRunStyle) => { current = style; };
  if (!context) return resolveTextEditingLayout(text, fallback, estimate);
  const applyStyle = (style: ResolvedRunStyle) => {
    current = style;
    context.font = (style.italic ? 'italic ' : '') + Math.round(style.fontWeight).toString() + ' ' + style.fontSize.toString() + 'px ' + style.fontFamily;
    if ('fontStretch' in context) (context as unknown as { fontStretch: string }).fontStretch = style.fontStretch.toString() + '%';
  };
  return resolveTextEditingLayout(text, context, applyStyle);
}

function lineOffsetX(layout: TextEditingLayout, line: TextEditingLayout['editingLines'][number], text: TextContent): number {
  const last = line.caretStops[line.caretStops.length - 1]?.x ?? 0;
  const box = text.boxWidth;
  if (!box) return 0;
  return text.align === 'center' ? (box - last) / 2 : text.align === 'right' ? box - last : 0;
}

type Affinity = 'upstream' | 'downstream';
function positionForOffset(layout: TextEditingLayout, text: TextContent, offset: number, affinity: Affinity): { line: number; x: number } {
  const lineIndex = layout.editingLines.findIndex((line, index) => (affinity === 'downstream' && line.start === offset) || (affinity === 'upstream' && line.end === offset) || (line.start < offset && offset < line.end) || index === layout.editingLines.length - 1);
  const line = layout.editingLines[Math.max(0, lineIndex)]!;
  let chosen = line.caretStops[0]!;
  for (const stop of line.caretStops) { if (stop.offset < offset || (stop.offset === offset && stop.affinity === affinity)) chosen = stop; else if (stop.offset > offset) break; }
  return { line: Math.max(0, lineIndex), x: lineOffsetX(layout, line, text) + chosen.x };
}

export function InlineTextEditor({ ariaLabel, text, value, zoom, fallbackHeight, inputRef, onChange, onCancel, onCommit, onCompositionChange }: Props) {
  const liveText = useMemo(() => ({ ...text, content: value }), [text, value]);
  const layout = useMemo(() => canvasLayout(liveText), [liveText]);
  const [selection, setSelection] = useState({ anchor: value.length, focus: value.length, anchorAffinity: 'downstream' as Affinity, focusAffinity: 'downstream' as Affinity, preferredX: 0 });
  const composing = useRef(false);
  const visibleLines = layout.editingLines.slice(0, layout.maxLines);
  const intrinsicWidth = Math.max(1, ...visibleLines.map((line) => line.caretStops[line.caretStops.length - 1]?.x ?? 0));
  const width = text.boxWidth ?? intrinsicWidth;
  const height = text.boxHeight ?? fallbackHeight;
  const readSelection = () => {
    const node = inputRef.current;
    if (node) setSelection((current) => {
      const start = node.selectionStart ?? 0; const end = node.selectionEnd ?? 0;
      const backward = node.selectionDirection === 'backward';
      return { anchor: backward ? end : start, focus: backward ? start : end, anchorAffinity: current.anchorAffinity, focusAffinity: current.focusAffinity, preferredX: current.preferredX };
    });
  };
  // CanvasView starts the edit transaction before this optional chunk exists.
  // Focusing here (after the delayed component actually mounts) preserves the
  // first keystroke; its earlier rAF can only focus a pre-import null ref.
  useLayoutEffect(() => {
    const node = inputRef.current;
    node?.focus({ preventScroll: true });
    node?.select();
    readSelection();
  }, []);
  useLayoutEffect(() => { readSelection(); }, [value]);
  const setCursorAt = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const y = (event.clientY - rect.top) / zoom;
    const x = (event.clientX - rect.left) / zoom;
    const lineIndex = Math.max(0, Math.min(visibleLines.length - 1, Math.floor(y / layout.lineHeight)));
    const line = visibleLines[lineIndex];
    if (!line) return;
    const target = x - lineOffsetX(layout, line, text);
    // Negative tracking can make advances non-monotonic; choosing the nearest
    // shaped prefix is stable in either direction (rather than assuming x
    // increases as source offsets do).
    let stop = line.caretStops[0]!;
    for (const candidate of line.caretStops) {
      if (Math.abs(target - candidate.x) < Math.abs(target - stop.x)) stop = candidate;
    }
    const node = inputRef.current;
    node?.focus({ preventScroll: true });
    node?.setSelectionRange(stop.offset, stop.offset);
    setSelection({ anchor: stop.offset, focus: stop.offset, anchorAffinity: stop.affinity, focusAffinity: stop.affinity, preferredX: stop.x });
  };
  const selectionRects = (() => {
    const start = Math.min(selection.anchor, selection.focus); const end = Math.max(selection.anchor, selection.focus);
    if (start === end) return [] as Array<{ left: number; top: number; width: number }>;
    return visibleLines.flatMap((line, index) => {
      const from = Math.max(start, line.start); const to = Math.min(end, line.end);
      if (from >= to) return [];
      const a = positionForOffset(layout, text, from, line.start === from ? 'downstream' : selection.anchorAffinity); const b = positionForOffset(layout, text, to, line.end === to ? 'upstream' : selection.focusAffinity);
      return [{ left: Math.min(a.x, b.x), top: index * layout.lineHeight, width: Math.max(2, Math.abs(b.x - a.x)) }];
    });
  })();
  const caret = positionForOffset(layout, text, selection.focus, selection.focusAffinity);
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const current = positionForOffset(layout, text, selection.focus, selection.focusAffinity);
      const line = layout.editingLines[current.line]!;
      const stops = line.caretStops;
      const stopIndex = Math.max(0, stops.findIndex((stop) => stop.offset === selection.focus && stop.affinity === selection.focusAffinity));
      let targetLine = current.line; let targetStop = stops[stopIndex]!;
      if (event.key === 'ArrowLeft') {
        if (selection.focus === line.start && selection.focusAffinity === 'downstream' && current.line > 0) {
          targetLine = current.line - 1; const previous = layout.editingLines[targetLine]!;
          targetStop = previous.caretStops.find((stop) => stop.offset === previous.paintEnd && stop.affinity === 'upstream') ?? previous.caretStops[previous.caretStops.length - 1]!;
        } else if (stopIndex > 0) targetStop = stops[stopIndex - 1]!;
        else if (current.line > 0) { targetLine = current.line - 1; const previous = layout.editingLines[targetLine]!; targetStop = previous.caretStops[previous.caretStops.length - 1]!; }
      } else if (event.key === 'ArrowRight') {
        if (line.paintEnd < line.end && selection.focus >= line.paintEnd && current.line < layout.editingLines.length - 1) {
          targetLine = current.line + 1; targetStop = layout.editingLines[targetLine]!.caretStops[0]!;
        } else if (stopIndex < stops.length - 1) targetStop = stops[stopIndex + 1]!;
        else if (current.line < layout.editingLines.length - 1) { targetLine = current.line + 1; targetStop = layout.editingLines[targetLine]!.caretStops[0]!; }
      } else {
        targetLine = Math.max(0, Math.min(layout.editingLines.length - 1, current.line + (event.key === 'ArrowUp' ? -1 : 1)));
        const desired = selection.preferredX || (current.x - lineOffsetX(layout, line, text));
        targetStop = layout.editingLines[targetLine]!.caretStops.reduce((best, candidate) => Math.abs(candidate.x - desired) < Math.abs(best.x - desired) ? candidate : best);
      }
      const next = { anchor: event.shiftKey ? selection.anchor : targetStop.offset, focus: targetStop.offset, anchorAffinity: event.shiftKey ? selection.anchorAffinity : targetStop.affinity, focusAffinity: targetStop.affinity, preferredX: event.key === 'ArrowUp' || event.key === 'ArrowDown' ? selection.preferredX || (current.x - lineOffsetX(layout, line, text)) : targetStop.x };
      inputRef.current?.setSelectionRange(Math.min(next.anchor, next.focus), Math.max(next.anchor, next.focus), next.focus < next.anchor ? 'backward' : 'forward');
      setSelection(next);
      return;
    }
    if (event.key === 'Escape') { event.preventDefault(); onCancel(); }
    else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); onCommit(); }
  };
  return <div className="relative" data-inline-text-editor="true" onPointerDown={setCursorAt} style={{ width: width * zoom, height: height * zoom }}>
    <div className="relative" style={{ width, height, transform: 'scale(' + zoom.toString() + ')', transformOrigin: '0 0' }}>
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-visible" data-inline-text-layout-preview="true" style={{ color: text.color, fontFamily: text.fontFamily, fontSize: layout.effectiveFontSize, fontStyle: text.italic ? 'italic' : 'normal', fontWeight: text.fontWeight ?? (text.bold ? 700 : 400), fontStretch: (text.fontStretch ?? 100).toString() + '%', letterSpacing: text.letterSpacing, lineHeight: layout.lineHeight.toString() + 'px' }}>
      {visibleLines.map((line, index) => <span key={line.start.toString() + ':' + line.end.toString()} className="absolute whitespace-pre" style={{ left: lineOffsetX(layout, line, text), top: index * layout.lineHeight, lineHeight: layout.lineHeight.toString() + 'px' }}>{line.text}</span>)}
      {selectionRects.map((rect, index) => <span className="absolute bg-accent-veil" key={'selection-' + index.toString()} style={{ left: rect.left, top: rect.top, width: rect.width, height: layout.lineHeight }} />)}
      {selection.anchor === selection.focus ? <span className="absolute w-px bg-primary" data-inline-text-caret="true" style={{ left: caret.x, top: caret.line * layout.lineHeight, height: layout.lineHeight }} /> : null}
    </div>
    <textarea aria-label={ariaLabel} className="focus-ring absolute inset-0 block h-full w-full resize-none opacity-0" data-inline-text-input="true" onChange={(event) => onChange(event.currentTarget.value)} onCompositionEnd={() => { composing.current = false; onCompositionChange?.(false); readSelection(); }} onCompositionStart={() => { composing.current = true; onCompositionChange?.(true); }} onKeyDown={onKeyDown} onSelect={readSelection} ref={(node) => { (inputRef as { current: HTMLTextAreaElement | null }).current = node; }} spellCheck value={value} style={{ caretColor: 'transparent', color: 'transparent', pointerEvents: 'none' }} />
    </div>
  </div>;
}
