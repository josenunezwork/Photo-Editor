import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

import { resolveRunStyle, type ResolvedRunStyle, type TextContent } from '@/model/Layer';
import { resolveTextEditingLayout, type TextEditingLayout } from '@/lib/text/textEditing';
import { applyTextCanvasFont, renderTextToPixels } from '@/lib/text/text';
import type { TextDraftLayout } from '@/lib/text/textDraft';
import { inlineTextBoxCopy } from '@/ui/canvas/textEditCopy';
import type { TextInputMutation } from '@/lib/text/textInputSplice';
import { useTextInputSplices, type TextInputCompositionChange, type TextInputMutationOutcome, type TextInputRejected } from '@/ui/hooks/useTextInputSplices';

import { InlineTextBoxControls } from './InlineTextBoxControls';

interface Props {
  readonly controlsHost?: RefObject<HTMLElement | null>;
  readonly onLayoutChange?: (patch: TextDraftLayout) => void;
  readonly screenScale?: number;
  readonly maxBoxHeight?: number;
  readonly maxBoxWidth?: number;
  readonly ariaLabel: string;
  readonly text: TextContent;
  readonly value: string;
  readonly zoom: number;
  readonly fallbackHeight: number;
  readonly inputRef: RefObject<HTMLTextAreaElement | null>;
  readonly onChange: (value: string) => void;
  readonly onCancel: () => void;
  readonly onCommit: () => void;
  /** Compatibility draft callback until CanvasView adopts exact text splices. */
  readonly onCompositionChange?: (composing: boolean) => void;
  readonly onCompositionLifecycle?: (change: TextInputCompositionChange) => void;
  readonly onInputMutation?: (mutation: TextInputMutation) => TextInputMutationOutcome;
  readonly onInputRejected?: (rejection: TextInputRejected) => void;
  readonly onHistoryIntent?: (intent: 'undo' | 'redo') => void;
  /** Maps a viewport client point through the host-owned projective transform. */
  readonly pointerToSource?: (clientPoint: { readonly x: number; readonly y: number }) => { readonly x: number; readonly y: number } | null;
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
    applyTextCanvasFont(context, style);
  };
  return resolveTextEditingLayout(text, context, applyStyle);
}

/** Canonical line placement includes point alignment, paragraph indents and justification. */
function lineOffsetX(line: TextEditingLayout['editingLines'][number], text: TextContent): number {
  return line.left - text.x;
}

type Affinity = 'upstream' | 'downstream';
const keepReactControlled = () => undefined;
function positionForOffset(layout: TextEditingLayout, text: TextContent, offset: number, affinity: Affinity): { line: number; x: number; top: number; height: number } {
  const lineIndex = layout.editingLines.findIndex((line, index) => (affinity === 'downstream' && line.start === offset) || (affinity === 'upstream' && line.end === offset) || (line.start < offset && offset < line.end) || index === layout.editingLines.length - 1);
  const line = layout.editingLines[Math.max(0, lineIndex)]!;
  let chosen = line.caretStops[0]!;
  for (const stop of line.caretStops) { if (stop.offset <= offset) chosen = stop; else if (stop.offset > offset) break; }
  // `line.top` / `line.height`, never `index * lineHeight`: paragraph spacing
  // breaks that arithmetic outright, and it was already wrong for a stack whose
  // lines carry different sizes.
  return { line: Math.max(0, lineIndex), x: lineOffsetX(line, text) + chosen.x, top: line.top, height: line.height };
}

export function InlineTextEditor({ ariaLabel, text, value, zoom, fallbackHeight, inputRef, onChange, onCancel, onCommit, onCompositionChange, onCompositionLifecycle, onHistoryIntent, onInputMutation, onInputRejected, pointerToSource, onLayoutChange, controlsHost, screenScale = zoom, maxBoxHeight = Infinity, maxBoxWidth = Infinity }: Props) {
  const liveText = useMemo(() => ({ ...text, content: value }), [text, value]);
  const layout = useMemo(() => canvasLayout(liveText), [liveText]);
  const naturalLayout = useMemo(() => canvasLayout({ ...liveText, overflow: 'visible', boxHeight: undefined }), [liveText]);
  const fitHeight = Math.min(maxBoxHeight, Math.ceil(Math.max(1, ...naturalLayout.editingLines.map(line => line.top + line.height))));
  const overflowing = Boolean(text.boxHeight && layout.editingLines.some(line => line.top + line.height > text.boxHeight! + 0.01 || (text.boxWidth && line.width > text.boxWidth + 0.01)));
  const resizeRef = useRef<{ pointerId: number; width: number; height: number } | null>(null);
  const [selection, setSelection] = useState({ anchor: value.length, focus: value.length, anchorAffinity: 'downstream' as Affinity, focusAffinity: 'downstream' as Affinity, preferredX: 0 });
  const previewRef = useRef<HTMLCanvasElement>(null);
  const composing = useRef(false);
  const pointerDragRef = useRef<{ pointerId: number; anchor: number; anchorAffinity: Affinity } | null>(null);
  const inputSplices = useTextInputSplices({
    onCompositionChange: (change) => {
      composing.current = change.phase === 'start';
      onCompositionChange?.(change.phase === 'start');
      onCompositionLifecycle?.(change);
    },
    onMutation: (mutation) => {
      if (onInputMutation) return onInputMutation(mutation);
      onChange(mutation.afterValue);
      return { ok: true };
    },
    ...(onHistoryIntent ? { onHistoryIntent } : {}),
    ...(onInputRejected ? { onRejected: onInputRejected } : {}),
    value,
  });
  const visibleLines = layout.editingLines.slice(0, layout.maxLines);
  const intrinsicWidth = Math.max(1, ...visibleLines.map((line) => line.caretStops[line.caretStops.length - 1]?.x ?? 0));
  const width = text.boxWidth ?? intrinsicWidth;
  const height = text.boxHeight ?? Math.max(fallbackHeight, ...visibleLines.map(line => line.top + line.height));
  const previewPadding = Math.ceil(Math.max(1, ...visibleLines.flatMap(line => line.fragments.map(fragment => fragment.style.fontSize))));
  const previewLeft = Math.floor(Math.min(0, ...visibleLines.map(line => lineOffsetX(line, text)))) - previewPadding - (text.x - Math.floor(text.x));
  const previewTop = -previewPadding - (text.y - Math.floor(text.y));
  const previewWidth = Math.ceil(Math.max(width, ...visibleLines.map(line => lineOffsetX(line, text) + line.width)) - previewLeft + previewPadding);
  const previewHeight = Math.ceil(Math.max(height, ...visibleLines.map(line => line.top + line.height)) + previewPadding * 2);
  useLayoutEffect(() => {
    const canvas = previewRef.current;
    if (!canvas) return;
    canvas.width = previewWidth;
    canvas.height = previewHeight;
    const context = canvas.getContext('2d');
    if (!context) return;
    // Read through the committed pixel producer: Chromium rasterizes directly
    // transformed canvas glyphs differently, even at integer translations.
    // Preserve the source pixel phase when the text origin is fractional.
    const pixels = renderTextToPixels({ ...liveText, x: -previewLeft, y: -previewTop }, previewWidth, previewHeight);
    const image = context.createImageData(previewWidth, previewHeight);
    image.data.set(pixels);
    context.putImageData(image, 0, 0);
  }, [liveText, previewHeight, previewLeft, previewTop, previewWidth]);
  // Stable across renders: the body reads only the caller's textarea ref and
  // the state updater, so listing it in the two layout effects below cannot
  // refocus or reschedule selection on an unrelated render.
  const readSelection = useCallback(() => {
    const node = inputRef.current;
    if (node) setSelection((current) => {
      const start = node.selectionStart ?? 0; const end = node.selectionEnd ?? 0;
      const backward = node.selectionDirection === 'backward';
      return { anchor: backward ? end : start, focus: backward ? start : end, anchorAffinity: current.anchorAffinity, focusAffinity: current.focusAffinity, preferredX: current.preferredX };
    });
  }, [inputRef]);
  // CanvasView starts the edit transaction before this optional chunk exists.
  // Focusing here (after the delayed component actually mounts) preserves the
  // first keystroke; its earlier rAF can only focus a pre-import null ref.
  useLayoutEffect(() => {
    const node = inputRef.current;
    node?.focus({ preventScroll: true });
    node?.select();
    readSelection();
  }, [inputRef, readSelection]);
  // Synchronize the DOM selection only when the value changes.
  useLayoutEffect(() => { readSelection(); }, [readSelection, value]);
  const caretStopAt = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const sourcePoint = pointerToSource ? pointerToSource({ x: event.clientX, y: event.clientY }) : { x: (event.clientX - rect.left) / zoom, y: (event.clientY - rect.top) / zoom };
    if (!sourcePoint) return null;
    const { x, y } = sourcePoint;
    // Hit-test against the measured line boxes rather than dividing by a
    // constant: with paragraph spacing the stack no longer advances by one.
    const hit = visibleLines.findIndex((candidate) => y < candidate.top + candidate.height);
    const lineIndex = Math.max(0, hit === -1 ? visibleLines.length - 1 : hit);
    const line = visibleLines[lineIndex];
    if (!line) return null;
    const target = x - lineOffsetX(line, text);
    // Negative tracking can make advances non-monotonic; choosing the nearest
    // shaped prefix is stable in either direction (rather than assuming x
    // increases as source offsets do).
    let stop = line.caretStops[0]!;
    for (const candidate of line.caretStops) {
      if (Math.abs(target - candidate.x) < Math.abs(target - stop.x)) stop = candidate;
    }
    return stop;
  };
  const beginPointerSelection = (event: PointerEvent<HTMLDivElement>) => {
    if (pointerDragRef.current || !event.isPrimary || event.button !== 0 || composing.current) return;
    const stop = caretStopAt(event);
    if (!stop) return;
    event.preventDefault();
    const node = inputRef.current;
    node?.focus({ preventScroll: true });
    node?.setSelectionRange(stop.offset, stop.offset);
    setSelection({ anchor: stop.offset, focus: stop.offset, anchorAffinity: stop.affinity, focusAffinity: stop.affinity, preferredX: stop.x });
    pointerDragRef.current = { pointerId: event.pointerId, anchor: stop.offset, anchorAffinity: stop.affinity };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const extendPointerSelection = (event: PointerEvent<HTMLDivElement>) => {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || composing.current) return;
    event.stopPropagation();
    const stop = caretStopAt(event);
    if (!stop) return;
    inputRef.current?.setSelectionRange(
      Math.min(drag.anchor, stop.offset),
      Math.max(drag.anchor, stop.offset),
      stop.offset < drag.anchor ? 'backward' : 'forward',
    );
    setSelection({ anchor: drag.anchor, focus: stop.offset, anchorAffinity: drag.anchorAffinity, focusAffinity: stop.affinity, preferredX: stop.x });
  };
  const endPointerSelection = (event: PointerEvent<HTMLDivElement>, updateFocus: boolean) => {
    if (pointerDragRef.current?.pointerId !== event.pointerId) return;
    if (updateFocus) extendPointerSelection(event);
    event.stopPropagation();
    pointerDragRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };
  const selectionRects = (() => {
    const start = Math.min(selection.anchor, selection.focus); const end = Math.max(selection.anchor, selection.focus);
    if (start === end) return [] as Array<{ left: number; top: number; height: number; width: number }>;
    return visibleLines.flatMap((line) => {
      const from = Math.max(start, line.start); const to = Math.min(end, line.end);
      if (from >= to) return [];
      const a = positionForOffset(layout, text, from, line.start === from ? 'downstream' : selection.anchorAffinity); const b = positionForOffset(layout, text, to, line.end === to ? 'upstream' : selection.focusAffinity);
      return [{ left: Math.min(a.x, b.x), top: line.top, height: line.height, width: Math.max(2, Math.abs(b.x - a.x)) }];
    });
  })();
  const caret = positionForOffset(layout, text, selection.focus, selection.focusAffinity);
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (!event.shiftKey && selection.anchor !== selection.focus && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        const offset = event.key === 'ArrowLeft' ? Math.min(selection.anchor, selection.focus) : Math.max(selection.anchor, selection.focus);
        const affinity: Affinity = event.key === 'ArrowLeft' ? 'downstream' : 'upstream';
        const position = positionForOffset(layout, text, offset, affinity);
        inputRef.current?.setSelectionRange(offset, offset);
        setSelection({ anchor: offset, focus: offset, anchorAffinity: affinity, focusAffinity: affinity, preferredX: position.x });
        return;
      }
      const current = positionForOffset(layout, text, selection.focus, selection.focusAffinity);
      const line = layout.editingLines[current.line]!;
      const stops = line.caretStops;
      const preferredStop = stops.findIndex((stop) => stop.offset === selection.focus && stop.affinity === selection.focusAffinity);
      const stopIndex = Math.max(0, preferredStop < 0 ? stops.findIndex(stop => stop.offset === selection.focus) : preferredStop);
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
        const desired = selection.preferredX || (current.x - lineOffsetX(line, text));
        targetStop = layout.editingLines[targetLine]!.caretStops.reduce((best, candidate) => Math.abs(candidate.x - desired) < Math.abs(best.x - desired) ? candidate : best);
      }
      const next = { anchor: event.shiftKey ? selection.anchor : targetStop.offset, focus: targetStop.offset, anchorAffinity: event.shiftKey ? selection.anchorAffinity : targetStop.affinity, focusAffinity: targetStop.affinity, preferredX: event.key === 'ArrowUp' || event.key === 'ArrowDown' ? selection.preferredX || (current.x - lineOffsetX(line, text)) : targetStop.x };
      inputRef.current?.setSelectionRange(Math.min(next.anchor, next.focus), Math.max(next.anchor, next.focus), next.focus < next.anchor ? 'backward' : 'forward');
      setSelection(next);
      return;
    }
    if (event.key === 'Escape') { event.preventDefault(); onCancel(); }
    else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); onCommit(); }
  };
  return <div
    className="relative"
    data-inline-text-editor="true"
    data-inline-text-overflow={overflowing}
    data-inline-text-effective-font-size={layout.effectiveFontSize}
    onLostPointerCapture={(event) => {
      if (pointerDragRef.current?.pointerId === event.pointerId) pointerDragRef.current = null;
    }}
    onPointerCancel={(event) => endPointerSelection(event, false)}
    onPointerDown={beginPointerSelection}
    onPointerMove={extendPointerSelection}
    onPointerUp={(event) => endPointerSelection(event, true)}
    style={{ width: width * zoom, height: height * zoom, ...(text.boxWidth ? { outline: (1 / screenScale).toString() + 'px ' + (overflowing ? 'dashed var(--warn-border, #e49528)' : 'solid var(--accent, #5a98ff)') } : {}) }}
  >
    <div className="relative" style={{ width, height, transform: 'scale(' + zoom.toString() + ')', transformOrigin: '0 0' }}>
    <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ overflow: layout.clipped ? 'hidden' : 'visible' }} data-inline-text-layout-preview="true">
      <canvas ref={previewRef} data-inline-text-pixels="true" className="absolute" style={{ left: previewLeft, top: previewTop, width: previewWidth, height: previewHeight }} />
      {selectionRects.map((rect, index) => <span className="absolute bg-accent-veil" key={'selection-' + index.toString()} style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }} />)}
      {selection.anchor === selection.focus ? <span className="absolute w-px bg-primary" data-inline-text-caret="true" style={{ left: caret.x, top: caret.top, height: caret.height }} /> : null}
    </div>
    <textarea aria-label={ariaLabel} className="focus-ring absolute inset-0 block h-full w-full resize-none opacity-0" data-inline-text-input="true" onChange={keepReactControlled} onKeyDown={onKeyDown} onSelect={readSelection} ref={(node) => { inputSplices.ref(node); (inputRef as { current: HTMLTextAreaElement | null }).current = node; }} spellCheck value={value} style={{ caretColor: 'transparent', color: 'transparent', pointerEvents: 'none' }} />
    </div>
    {text.boxWidth && onLayoutChange ? <>
      <button aria-label={inlineTextBoxCopy.resize} className="focus-ring absolute border border-accent bg-panel" type="button"
        style={{ right: -5 / screenScale, bottom: -5 / screenScale, width: 10 / screenScale, height: 10 / screenScale, cursor: 'nwse-resize' }}
        onPointerDown={event => {
          event.preventDefault(); event.stopPropagation();
          resizeRef.current = { pointerId: event.pointerId, width, height };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          if (resizeRef.current?.pointerId !== event.pointerId) return;
          event.stopPropagation();
          const rect = event.currentTarget.parentElement!.getBoundingClientRect();
          const point = pointerToSource?.({ x: event.clientX, y: event.clientY }) ?? { x: (event.clientX - rect.left) / zoom, y: (event.clientY - rect.top) / zoom };
          onLayoutChange({ boxWidth: Math.min(maxBoxWidth, Math.max(1, Math.round(point.x))), boxHeight: Math.min(maxBoxHeight, Math.max(1, Math.round(point.y))) });
        }}
        onPointerUp={event => { event.stopPropagation(); resizeRef.current = null; event.currentTarget.releasePointerCapture(event.pointerId); }}
        onPointerCancel={event => {
          event.stopPropagation(); const initial = resizeRef.current; resizeRef.current = null;
          if (initial) onLayoutChange({ boxWidth: initial.width, boxHeight: initial.height });
        }}
        onKeyDown={event => {
          const step = event.shiftKey ? 10 : 1;
          const delta = event.key === 'ArrowLeft' ? { boxWidth: Math.max(1, width - step) } : event.key === 'ArrowRight' ? { boxWidth: Math.min(maxBoxWidth, width + step) }
            : event.key === 'ArrowUp' ? { boxHeight: Math.max(1, height - step) } : event.key === 'ArrowDown' ? { boxHeight: Math.min(maxBoxHeight, height + step) } : null;
          if (delta) { event.preventDefault(); event.stopPropagation(); onLayoutChange(delta); }
        }} />
      <InlineTextBoxControls host={controlsHost} overflow={overflowing} fitHeight={fitHeight} onChange={onLayoutChange} />
    </> : null}
  </div>;
}
