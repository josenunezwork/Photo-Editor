import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';

import type { TextContent } from '@/model/Layer';
import type { Point } from '@/model/types';
import type { TextEditingLayout } from '@/lib/text/textEditing';
import { measureTextEditingLayout, textFrameBox } from '@/lib/text/textFrame';
import { measureTextInkBounds, renderTextToPixels } from '@/lib/text/text';
import { activeTextBend, placeTextBendStops } from '@/lib/text/textBend';
import { readableTextFilter, type ReadableText } from '@/lib/text/readableText';
import type { TextDraftLayout } from '@/lib/text/textDraft';
import { currentPlatformLabel, shortcutPlatform } from '@/lib/shell/shortcutLabels';
import type { InlineTextPress } from '@/ui/canvas/hooks/interactionTypes';
import { draftTextShown } from '@/ui/canvas/inlineTextDraftBounds';
import { useEditorStore } from '@/state/editorStore';

import { InlineTextBoxControls } from './InlineTextBoxControls';
import { InlineTextFrame, type TextOriginRoom } from './InlineTextFrame';
import { inlineTextCaretCasing, inlineTextSelectionBand } from './inlineTextInk';
import { useInlineTextInput } from './InlineTextInput';
import type { TextMoveSnap } from './useTextMoveSnap';

interface Props {
  readonly controlsHost?: RefObject<HTMLElement | null>;
  /** `drag` marks a handle drag's first update ('start') and the rest ('move'): one Undo step per drag. */
  readonly onLayoutChange?: (patch: TextDraftLayout, drag?: 'start' | 'move') => void;
  /** The press that opened the edit. The caret starts there instead of selecting everything. */
  readonly openedAt?: InlineTextPress;
  /** A corner of click-made text scales all of it. */
  readonly onScale?: (text: TextContent, drag?: 'start' | 'move') => void;
  /** Where the frame is drawn, and from a point round the text's origin to the screen pixels there. */
  readonly frameHost?: HTMLElement | null;
  readonly projectFrame?: (point: Point) => Point | null;
  /** Lines the words up with the photo and its layers while they are dragged. */
  readonly moveSnap?: TextMoveSnap;
  /** The shadow the finished text will have. */
  readonly readable?: ReadableText | null;
  readonly room?: TextOriginRoom;
  readonly screenScale?: number;
  readonly text: TextContent;
  readonly value: string;
  readonly zoom: number;
  /** Maps a viewport client point through the host-owned projective transform. */
  readonly pointerToSource?: (clientPoint: { readonly x: number; readonly y: number }) => { readonly x: number; readonly y: number } | null;
}

/** Canonical line placement includes point alignment, paragraph indents and justification. */
function lineOffsetX(line: TextEditingLayout['editingLines'][number], text: TextContent): number {
  return line.left - text.x;
}

type Affinity = 'upstream' | 'downstream';
type CaretStop = TextEditingLayout['editingLines'][number]['caretStops'][number];
function positionForOffset(layout: TextEditingLayout, text: TextContent, offset: number, affinity: Affinity): { line: number; x: number; top: number; height: number; stop: CaretStop } {
  const lineIndex = layout.editingLines.findIndex((line, index) => (affinity === 'downstream' && line.start === offset) || (affinity === 'upstream' && line.end === offset) || (line.start < offset && offset < line.end) || index === layout.editingLines.length - 1);
  const line = layout.editingLines[Math.max(0, lineIndex)]!;
  let chosen = line.caretStops[0]!;
  for (const stop of line.caretStops) { if (stop.offset <= offset) chosen = stop; else if (stop.offset > offset) break; }
  // `line.top` / `line.height`, never `index * lineHeight`: paragraph spacing
  // breaks that arithmetic outright, and it was already wrong for a stack whose
  // lines carry different sizes.
  return { line: Math.max(0, lineIndex), x: lineOffsetX(line, text) + chosen.x, top: line.top, height: line.height, stop: chosen };
}

type CharClass = 'word' | 'space' | 'other';
function charClass(char: string): CharClass {
  return /[\p{L}\p{N}\p{M}_]/u.test(char) ? 'word' : /\s/u.test(char) ? 'space' : 'other';
}
/** The code point that starts at `index` (forward) or ends at it (backward). */
function charNear(value: string, index: number, forward: boolean): string {
  if (forward) return String.fromCodePoint(value.codePointAt(index)!);
  const unit = value.charCodeAt(index - 1);
  return String.fromCodePoint(value.codePointAt(unit >= 0xdc00 && unit <= 0xdfff && index >= 2 ? index - 2 : index - 1)!);
}
/** Walks while the neighbouring code point matches `accept`; returns the offset reached. */
function walk(value: string, offset: number, forward: boolean, accept: (char: string) => boolean): number {
  let index = offset;
  while (forward ? index < value.length : index > 0) {
    const char = charNear(value, index, forward);
    if (!accept(char)) break;
    index += forward ? char.length : -char.length;
  }
  return index;
}
/** Option/Ctrl+Arrow: skip separators, then the word, like a desktop text field. */
function wordBoundary(value: string, offset: number, forward: boolean): number {
  return walk(value, walk(value, offset, forward, char => charClass(char) !== 'word'), forward, char => charClass(char) === 'word');
}
/** Double-click: the run of same-class characters under the pointer. */
function wordSpan(value: string, offset: number): { start: number; end: number } {
  if (!value) return { start: 0, end: 0 };
  const after = offset < value.length ? charNear(value, offset, true) : '\n';
  const under = after !== '\n' ? after : offset > 0 ? charNear(value, offset, false) : after;
  if (under === '\n') return { start: offset, end: offset };
  const kind = charClass(under);
  const same = (char: string) => char !== '\n' && charClass(char) === kind;
  return { start: walk(value, offset, false, same), end: walk(value, offset, true, same) };
}
/** Option+Up: start of the paragraph, or the previous one when already there. */
function paragraphStart(value: string, offset: number): number {
  const start = value.lastIndexOf('\n', offset - 1) + 1;
  return start === offset && offset > 0 ? value.lastIndexOf('\n', offset - 2) + 1 : start;
}
/** Option+Down: end of the paragraph, or the next one when already there. */
function paragraphEnd(value: string, offset: number): number {
  const endFrom = (from: number) => { const index = value.indexOf('\n', from); return index === -1 ? value.length : index; };
  const end = endFrom(offset);
  return end === offset && offset < value.length ? endFrom(offset + 1) : end;
}

/**
 * Multi-click is counted here, not read from the event: Chromium sends
 * `detail` 0 on pointerdown (only mousedown/click carry the count), and the
 * preventDefault below suppresses the compatibility mousedown anyway.
 */
const MULTI_CLICK_MS = 500;
const MULTI_CLICK_SLOP_PX = 5;
type ClickRecord = { readonly time: number; readonly x: number; readonly y: number; readonly pointerType: string; readonly count: number };
function nextClickCount(previous: ClickRecord | null, time: number, x: number, y: number, pointerType: string): number {
  if (!previous || previous.pointerType !== pointerType || time - previous.time > MULTI_CLICK_MS || time < previous.time) return 1;
  if (Math.hypot(x - previous.x, y - previous.y) > MULTI_CLICK_SLOP_PX) return 1;
  return Math.min(3, previous.count + 1);
}
/** How far a press on the frame travels before the words follow, in screen pixels: a click must not pull them onto a line. */
const MOVE_SLOP_PX = 3;
/** How far outside the frame a press still takes hold of it, in screen pixels. */
const FRAME_GRAB_PX = 8;
/** Cmd-drag moves the text from anywhere on it; Ctrl does on Windows and Linux, while on a Mac Ctrl+click is a right-click. */
function movesText(event: PointerEvent): boolean {
  return event.metaKey || (event.ctrlKey && shortcutPlatform(currentPlatformLabel()) !== 'mac');
}
type Granularity = 'char' | 'word' | 'line';

/** A desktop caret's pace: half a period on, half off. */
const CARET_BLINK_MS = 1060;
/** With focus elsewhere (a size field) the caret only marks the place, and stays still. */
const CARET_RESTING_OPACITY = 0.4;
/** Before the first letter the placeholder says what goes here, faint enough not to pass for words. */
const PLACEHOLDER_OPACITY = 0.45;
const ON_ITS_OWN_PIXELS: TextOriginRoom = { left: 0, top: 0, right: Infinity, bottom: Infinity };

function reducedMotion(): boolean {
  try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { return false; }
}

export function InlineTextEditor({ text, value, zoom, pointerToSource, onLayoutChange, onScale, controlsHost, frameHost, moveSnap, projectFrame, openedAt, readable = null, room = ON_ITS_OWN_PIXELS, screenScale = zoom }: Props) {
  const { composing, inputRef, presentation } = useInlineTextInput();
  const placeholder = useEditorStore(state => state.toolOptions.textContent);
  const empty = value === '';
  const liveText = useMemo(() => draftTextShown({ ...text, content: value }, placeholder), [placeholder, text, value]);
  const shown = (draft: TextContent) => draftTextShown(draft, placeholder);
  const layout = useMemo(() => measureTextEditingLayout(liveText), [liveText]);
  const naturalLayout = useMemo(() => measureTextEditingLayout({ ...liveText, overflow: 'visible', boxHeight: undefined }), [liveText]);
  const safeScreenScale = Number.isFinite(screenScale) && screenScale > 0 ? screenScale : 1;
  const fitHeight = Math.min(Math.max(1, room.bottom - Math.max(0, Math.round(text.y))), Math.ceil(Math.max(1, ...naturalLayout.editingLines.map(line => line.top + line.height))));
  const overflowing = Boolean(text.boxHeight && layout.editingLines.some(line => line.top + line.height > text.boxHeight! + 0.01 || (text.boxWidth && line.width > text.boxWidth + 0.01)));
  const [selection, setSelection] = useState({ anchor: value.length, focus: value.length, anchorAffinity: 'downstream' as Affinity, focusAffinity: 'downstream' as Affinity, preferredX: null as number | null });
  const previewRef = useRef<HTMLCanvasElement>(null);
  const caretRef = useRef<HTMLSpanElement>(null);
  const [inputFocused, setInputFocused] = useState(true);
  const pointerDragRef = useRef<{ pointerId: number; anchor: number; anchorAffinity: Affinity; granularity: Granularity; anchorEnd: number } | null>(null);
  const moveRef = useRef<{ readonly pointerId: number; readonly grabX: number; readonly grabY: number; readonly x: number; readonly y: number; readonly pressX: number; readonly pressY: number; readonly byKey: boolean; moved: boolean } | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const lastClickRef = useRef<ClickRecord | null>(null);
  const visibleLines = layout.editingLines.slice(0, layout.maxLines);
  const frame = textFrameBox(text, layout);
  const bend = activeTextBend(liveText);
  const bentStops = useMemo(() => (bend ? placeTextBendStops(bend, layout, { x: text.x, y: text.y }) : null), [bend, layout, text.x, text.y]);
  const bentBox = useMemo(() => {
    if (!bend) return null;
    const ink = measureTextInkBounds(liveText, 4);
    if (ink) {
      return { x: ink.left - text.x, y: ink.top - text.y, w: Math.max(1, ink.right - ink.left), h: Math.max(1, ink.bottom - ink.top) };
    }
    return null;
  }, [bend, liveText, text.x, text.y]);
  const box = bentBox ?? frame;
  const width = text.boxWidth ?? frame.w + Math.min(0, frame.x);
  const { h: height } = frame;
  const previewPadding = Math.ceil(Math.max(1, ...visibleLines.flatMap(line => line.fragments.map(fragment => fragment.style.fontSize))));
  const rawLeft = bentBox ? Math.min(0, bentBox.x) : Math.min(0, ...visibleLines.map(line => lineOffsetX(line, text)));
  const rawTop = bentBox ? Math.min(0, bentBox.y) : 0;
  const rawRight = bentBox ? Math.max(width, bentBox.x + bentBox.w) : Math.max(width, ...visibleLines.map(line => lineOffsetX(line, text) + line.width));
  const rawBottom = bentBox ? Math.max(height, bentBox.y + bentBox.h) : Math.max(height, ...visibleLines.map(line => line.top + line.height));
  const previewLeft = Math.floor(rawLeft) - previewPadding - (text.x - Math.floor(text.x));
  const previewTop = Math.floor(rawTop) - previewPadding - (text.y - Math.floor(text.y));
  const previewWidth = Math.ceil(rawRight - previewLeft + previewPadding);
  const previewHeight = Math.ceil(rawBottom - previewTop + previewPadding);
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
  const readSelection = useCallback(() => {
    const node = inputRef.current;
    if (node) setSelection((current) => {
      const start = node.selectionStart ?? 0; const end = node.selectionEnd ?? 0;
      const backward = node.selectionDirection === 'backward';
      const focus = backward ? start : end;
      return { anchor: backward ? end : start, focus, anchorAffinity: current.anchorAffinity, focusAffinity: current.focusAffinity, preferredX: focus === current.focus ? current.preferredX : null };
    });
  }, [inputRef]);
  useEffect(() => {
    const node = inputRef.current;
    if (!node) return undefined;
    const sync = () => setInputFocused(document.activeElement === node);
    sync();
    node.addEventListener('focus', sync);
    node.addEventListener('blur', sync);
    return () => { node.removeEventListener('focus', sync); node.removeEventListener('blur', sync); };
  }, [inputRef]);
  // Every keystroke and caret move restarts the blink from "on", so the caret never vanishes while it is being used.
  useEffect(() => {
    const node = caretRef.current;
    if (!node || !inputFocused || typeof node.animate !== 'function' || reducedMotion()) return undefined;
    const blink = node.animate(
      [{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }],
      { duration: CARET_BLINK_MS, iterations: Infinity },
    );
    return () => blink.cancel();
  }, [inputFocused, selection, value]);
  // Typing or composition can start before the projection mounts.
  useLayoutEffect(() => { readSelection(); }, [readSelection, value]);
  const sourcePointAt = (event: Pick<InlineTextPress, 'clientX' | 'clientY'>) => {
    if (pointerToSource) return pointerToSource({ x: event.clientX, y: event.clientY });
    const rect = editorRef.current?.getBoundingClientRect();
    return rect ? { x: (event.clientX - rect.left) / zoom + box.x, y: (event.clientY - rect.top) / zoom + box.y } : null;
  };
  // Source points are relative to the text's origin, which the drag itself moves, so both ends are taken from the layer's.
  const beginMove = (event: PointerEvent<HTMLElement>) => {
    if (!onLayoutChange || moveRef.current || !event.isPrimary || event.button !== 0 || composing.current) return;
    const point = sourcePointAt(event);
    if (!point) return;
    event.preventDefault();
    event.stopPropagation();
    inputRef.current?.focus({ preventScroll: true });
    moveRef.current = { pointerId: event.pointerId, grabX: point.x + text.x, grabY: point.y + text.y, x: text.x, y: text.y,
      pressX: event.clientX, pressY: event.clientY, byKey: event.metaKey || event.ctrlKey, moved: false };
    editorRef.current?.setPointerCapture?.(event.pointerId);
  };
  const continueMove = (event: PointerEvent<HTMLElement>) => {
    const move = moveRef.current;
    if (!move || !onLayoutChange || move.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const point = sourcePointAt(event);
    if (!point || (!move.moved && Math.hypot(event.clientX - move.pressX, event.clientY - move.pressY) < MOVE_SLOP_PX)) return;
    const limit = (value: number, low: number, high: number) => Math.max(low, Math.min(Math.max(low, Math.floor(high)), Math.round(value)));
    const within = (origin: Point): Point => ({
      x: limit(origin.x, room.left, room.right - (text.boxWidth ?? 1)), y: limit(origin.y, room.top, room.bottom - (text.boxHeight ?? 1)),
    });
    const free = within({ x: move.x + point.x + text.x - move.grabX, y: move.y + point.y + text.y - move.grabY });
    // As with the Move tool, Option lets go of the lines, and so does Command where it did not begin the drag.
    const loose = event.altKey || (!move.byKey && (event.metaKey || event.ctrlKey));
    const { x, y } = moveSnap?.land({ ...liveText, ...free }, loose, within) ?? free;
    if (!move.moved && x === Math.round(move.x) && y === Math.round(move.y)) return;
    onLayoutChange({ x, y }, move.moved ? 'move' : 'start');
    move.moved = true;
  };
  const endMove = (event: PointerEvent<HTMLElement>, cancelled: boolean) => {
    const move = moveRef.current;
    if (!move || move.pointerId !== event.pointerId) return;
    event.stopPropagation();
    moveRef.current = null;
    moveSnap?.end();
    if (editorRef.current?.hasPointerCapture?.(event.pointerId)) editorRef.current.releasePointerCapture(event.pointerId);
    if (cancelled && move.moved) onLayoutChange?.({ x: move.x, y: move.y }, 'move');
  };
  const caretStopAt = (event: Pick<InlineTextPress, 'clientX' | 'clientY'>) => {
    const sourcePoint = sourcePointAt(event);
    if (!sourcePoint) return null;
    const { x, y } = sourcePoint;
    if (empty) return { stop: layout.editingLines[0]!.caretStops[0]!, line: { ...layout.editingLines[0]!, start: 0, end: 0, paintEnd: 0 } };
    if (bentStops) {
      let bestDist = Infinity;
      let best: { stop: CaretStop; line: TextEditingLayout['editingLines'][number] } | null = null;
      for (let lineIndex = 0; lineIndex < visibleLines.length; lineIndex += 1) {
        const line = visibleLines[lineIndex]!;
        const places = bentStops[lineIndex];
        if (!places) continue;
        const mid = line.ascent * 0.5;
        for (let stopIndex = 0; stopIndex < line.caretStops.length; stopIndex += 1) {
          const place = places[stopIndex];
          if (!place) continue;
          const cx = place.x - text.x + mid * Math.sin(place.angle);
          const cy = place.y - text.y - mid * Math.cos(place.angle);
          const dist = Math.hypot(x - cx, y - cy);
          if (dist < bestDist) {
            bestDist = dist;
            best = { stop: line.caretStops[stopIndex]!, line };
          }
        }
      }
      if (best) return best;
    }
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
    return { stop, line };
  };
  const openingPress = useRef(openedAt);
  useLayoutEffect(() => {
    const press = openingPress.current;
    const node = inputRef.current;
    if (!press || !node) return;
    openingPress.current = undefined;
    // Typing can land before this surface loads; the caret is then already where the person is writing.
    if (node.selectionStart !== 0 || node.selectionEnd !== node.value.length) return;
    const hit = caretStopAt(press);
    if (!hit) return;
    node.setSelectionRange(hit.stop.offset, hit.stop.offset);
    readSelection();
    // Its second press, if one follows, lands on this surface and still counts as a double-click.
    lastClickRef.current = { time: press.timeStamp, x: press.clientX, y: press.clientY, pointerType: press.pointerType, count: 1 };
  });
  const beginPointerSelection = (event: PointerEvent<HTMLDivElement>) => {
    if (pointerDragRef.current || !event.isPrimary || event.button !== 0 || composing.current) return;
    if (onLayoutChange && movesText(event)) { beginMove(event); return; }
    const hit = caretStopAt(event);
    if (!hit) return;
    const { stop, line } = hit;
    event.preventDefault();
    const node = inputRef.current;
    node?.focus({ preventScroll: true });
    const clicks = event.shiftKey ? 1 : nextClickCount(lastClickRef.current, event.timeStamp, event.clientX, event.clientY, event.pointerType);
    lastClickRef.current = { time: event.timeStamp, x: event.clientX, y: event.clientY, pointerType: event.pointerType, count: clicks };
    if (clicks >= 2) {
      // Double-click selects the word under the pointer, triple-click its line;
      // a drag from there grows the selection by whole words or lines.
      const span = clicks === 2 ? wordSpan(value, stop.offset) : { start: line.start, end: line.paintEnd };
      node?.setSelectionRange(span.start, span.end);
      setSelection({ anchor: span.start, focus: span.end, anchorAffinity: 'downstream', focusAffinity: 'upstream', preferredX: null });
      pointerDragRef.current = { pointerId: event.pointerId, anchor: span.start, anchorAffinity: 'downstream', granularity: clicks === 2 ? 'word' : 'line', anchorEnd: span.end };
      event.currentTarget.setPointerCapture?.(event.pointerId);
      return;
    }
    // Shift+click extends from the existing anchor; a drag then keeps extending it.
    const anchor = event.shiftKey ? selection.anchor : stop.offset;
    const anchorAffinity = event.shiftKey ? selection.anchorAffinity : stop.affinity;
    node?.setSelectionRange(Math.min(anchor, stop.offset), Math.max(anchor, stop.offset), stop.offset < anchor ? 'backward' : 'forward');
    setSelection({ anchor, focus: stop.offset, anchorAffinity, focusAffinity: stop.affinity, preferredX: null });
    pointerDragRef.current = { pointerId: event.pointerId, anchor, anchorAffinity, granularity: 'char', anchorEnd: anchor };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const extendPointerSelection = (event: PointerEvent<HTMLDivElement>) => {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || composing.current) return;
    event.stopPropagation();
    const hit = caretStopAt(event);
    if (!hit) return;
    const { stop } = hit;
    if (drag.granularity !== 'char') {
      // The double/triple-clicked span stays selected; the far end snaps to the word or line under the pointer.
      const span = drag.granularity === 'word' ? wordSpan(value, stop.offset) : { start: hit.line.start, end: hit.line.paintEnd };
      const backward = span.start < drag.anchor;
      const anchor = backward ? drag.anchorEnd : drag.anchor;
      const focus = backward ? span.start : Math.max(drag.anchorEnd, span.end);
      inputRef.current?.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), backward ? 'backward' : 'forward');
      setSelection({ anchor, focus, anchorAffinity: backward ? 'upstream' : 'downstream', focusAffinity: backward ? 'downstream' : 'upstream', preferredX: null });
      return;
    }
    inputRef.current?.setSelectionRange(
      Math.min(drag.anchor, stop.offset),
      Math.max(drag.anchor, stop.offset),
      stop.offset < drag.anchor ? 'backward' : 'forward',
    );
    setSelection({ anchor: drag.anchor, focus: stop.offset, anchorAffinity: drag.anchorAffinity, focusAffinity: stop.affinity, preferredX: null });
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
  const selectionBand = inlineTextSelectionBand(text.color, inputFocused);
  const selectionRects = (() => {
    const start = Math.min(selection.anchor, selection.focus); const end = Math.max(selection.anchor, selection.focus);
    if (start === end) return [] as Array<{ left: number; top: number; height: number; width: number; angle?: number; originY?: number }>;
    return visibleLines.flatMap((line, lineIndex) => {
      const from = Math.max(start, line.start); const to = Math.min(end, line.end);
      if (from >= to) return [];
      const places = bentStops?.[lineIndex];
      if (places) {
        const picked: Array<{ x: number; y: number }> = [];
        for (let i = 0; i < line.caretStops.length; i += 1) {
          const stop = line.caretStops[i]!;
          if (stop.offset >= from && stop.offset <= to && places[i]) picked.push(places[i]!);
        }
        const bands: Array<{ left: number; top: number; height: number; width: number; angle?: number; originY?: number }> = [];
        for (let i = 0; i < picked.length - 1; i += 1) {
          const a = picked[i]!, b = picked[i + 1]!;
          const dx = b.x - a.x, dy = b.y - a.y;
          const segW = Math.hypot(dx, dy);
          if (segW < 0.25) continue;
          bands.push({ left: a.x - text.x, top: a.y - text.y - line.ascent, height: line.height, width: segW + 0.75, angle: Math.atan2(dy, dx), originY: line.ascent });
        }
        return bands;
      }
      const a = positionForOffset(layout, text, from, line.start === from ? 'downstream' : selection.anchorAffinity); const b = positionForOffset(layout, text, to, line.end === to ? 'upstream' : selection.focusAffinity);
      return [{ left: Math.min(a.x, b.x), top: line.top, height: line.height, width: Math.max(2, Math.abs(b.x - a.x)) }];
    });
  })();
  const caret = positionForOffset(layout, text, selection.focus, selection.focusAffinity);
  const caretLine = layout.editingLines[caret.line]!;
  const caretPlace = bentStops?.[caret.line]?.[Math.max(0, caretLine.caretStops.indexOf(caret.stop))] ?? null;
  const onArrowKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const homeEnd = event.key === 'Home' || event.key === 'End';
    if (homeEnd || event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (empty) return;
      const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
      const wordJump = horizontal && !event.metaKey && (event.altKey || event.ctrlKey);
      const paragraphJump = !horizontal && !homeEnd && event.altKey && !event.metaKey;
      if (!event.shiftKey && !event.metaKey && !wordJump && selection.anchor !== selection.focus && horizontal) {
        const offset = event.key === 'ArrowLeft' ? Math.min(selection.anchor, selection.focus) : Math.max(selection.anchor, selection.focus);
        const affinity: Affinity = event.key === 'ArrowLeft' ? 'downstream' : 'upstream';
        inputRef.current?.setSelectionRange(offset, offset);
        setSelection({ anchor: offset, focus: offset, anchorAffinity: affinity, focusAffinity: affinity, preferredX: null });
        return;
      }
      const current = positionForOffset(layout, text, selection.focus, selection.focusAffinity);
      const line = layout.editingLines[current.line]!;
      const stops = line.caretStops;
      const preferredStop = stops.findIndex((stop) => stop.offset === selection.focus && stop.affinity === selection.focusAffinity);
      const stopIndex = Math.max(0, preferredStop < 0 ? stops.findIndex(stop => stop.offset === selection.focus) : preferredStop);
      const lineEndStop = (candidate: typeof line) => candidate.caretStops.find((stop) => stop.offset === candidate.paintEnd && stop.affinity === 'upstream') ?? candidate.caretStops[candidate.caretStops.length - 1]!;
      let targetStop = stops[stopIndex]!;
      // Visual X (line placement included), so centred and right-aligned lines keep their column.
      let preferredX = null as number | null;
      const lastLine = layout.editingLines[layout.editingLines.length - 1]!;
      if (homeEnd) {
        // Home/End: visual line start/end; with Cmd or Ctrl, text start/end.
        targetStop = event.metaKey || event.ctrlKey
          ? (event.key === 'Home' ? layout.editingLines[0]!.caretStops[0]! : lastLine.caretStops[lastLine.caretStops.length - 1]!)
          : (event.key === 'Home' ? stops[0]! : lineEndStop(line));
      } else if (paragraphJump) {
        const up = event.key === 'ArrowUp';
        targetStop = positionForOffset(layout, text, up ? paragraphStart(value, selection.focus) : paragraphEnd(value, selection.focus), up ? 'downstream' : 'upstream').stop;
      } else if (event.metaKey) {
        // Cmd+Left/Right: visual line start/end; Cmd+Up/Down: text start/end.
        targetStop = event.key === 'ArrowLeft' ? stops[0]! : event.key === 'ArrowRight' ? lineEndStop(line)
          : event.key === 'ArrowUp' ? layout.editingLines[0]!.caretStops[0]! : lastLine.caretStops[lastLine.caretStops.length - 1]!;
      } else if (wordJump) {
        const forward = event.key === 'ArrowRight';
        targetStop = positionForOffset(layout, text, wordBoundary(value, selection.focus, forward), forward ? 'upstream' : 'downstream').stop;
      } else if (event.key === 'ArrowLeft') {
        if (selection.focus === line.start && selection.focusAffinity === 'downstream' && current.line > 0) {
          targetStop = lineEndStop(layout.editingLines[current.line - 1]!);
        } else if (stopIndex > 0) targetStop = stops[stopIndex - 1]!;
        else if (current.line > 0) { const previous = layout.editingLines[current.line - 1]!; targetStop = previous.caretStops[previous.caretStops.length - 1]!; }
      } else if (event.key === 'ArrowRight') {
        if (line.paintEnd < line.end && selection.focus >= line.paintEnd && current.line < layout.editingLines.length - 1) {
          targetStop = layout.editingLines[current.line + 1]!.caretStops[0]!;
        } else if (stopIndex < stops.length - 1) targetStop = stops[stopIndex + 1]!;
        else if (current.line < layout.editingLines.length - 1) targetStop = layout.editingLines[current.line + 1]!.caretStops[0]!;
      } else {
        const target = layout.editingLines[Math.max(0, Math.min(layout.editingLines.length - 1, current.line + (event.key === 'ArrowUp' ? -1 : 1)))]!;
        const desired = selection.preferredX ?? current.x;
        const visualX = (candidate: CaretStop) => lineOffsetX(target, text) + candidate.x;
        targetStop = target.caretStops.reduce((best, candidate) => Math.abs(visualX(candidate) - desired) < Math.abs(visualX(best) - desired) ? candidate : best);
        preferredX = desired;
      }
      const next = { anchor: event.shiftKey ? selection.anchor : targetStop.offset, focus: targetStop.offset, anchorAffinity: event.shiftKey ? selection.anchorAffinity : targetStop.affinity, focusAffinity: targetStop.affinity, preferredX };
      inputRef.current?.setSelectionRange(Math.min(next.anchor, next.focus), Math.max(next.anchor, next.focus), next.focus < next.anchor ? 'backward' : 'forward');
      setSelection(next);
    }
  };
  useLayoutEffect(() => {
    presentation.current = { onArrowKey, onSelect: readSelection };
    return () => { presentation.current = null; };
  });
  const project = projectFrame ?? (({ x, y }: Point) => ({ x: (x - box.x) * zoom, y: (y - box.y) * zoom }));
  const frameMarks = onLayoutChange
    ? <InlineTextFrame box={box} onLayoutChange={onLayoutChange} onScale={onScale} overflowing={overflowing} pointAt={sourcePointAt} project={project} room={room} shown={shown} text={text} />
    : null;
  return <div
    className="relative"
    data-inline-text-editor="true"
    data-inline-text-overflow={overflowing}
    data-inline-text-effective-font-size={layout.effectiveFontSize}
    onLostPointerCapture={(event) => {
      if (pointerDragRef.current?.pointerId === event.pointerId) pointerDragRef.current = null;
      if (moveRef.current?.pointerId === event.pointerId) { moveRef.current = null; moveSnap?.end(); }
    }}
    onPointerCancel={(event) => { endMove(event, true); endPointerSelection(event, false); }}
    onPointerDown={beginPointerSelection}
    onPointerMove={(event) => { continueMove(event); extendPointerSelection(event); }}
    onPointerUp={(event) => { endMove(event, false); endPointerSelection(event, true); }}
    ref={editorRef}
    style={{ left: box.x * zoom, top: box.y * zoom, width: box.w * zoom, height: box.h * zoom }}
  >
    {onLayoutChange ? (['top', 'right', 'bottom', 'left'] as const).map((side) => {
      const reach = -FRAME_GRAB_PX / safeScreenScale;
      const horizontal = side === 'top' || side === 'bottom';
      return <div aria-hidden="true" className="absolute cursor-crop-move" data-inline-text-move={side} key={side} onPointerDown={beginMove}
        style={{ [side]: reach, ...(horizontal ? { left: reach, right: reach } : { top: 0, bottom: 0 }), [horizontal ? 'height' : 'width']: -reach }} />;
    }) : null}
    <div className="absolute" data-inline-text-box="true" style={{ left: -box.x * zoom, top: -box.y * zoom, width: width * zoom, height: height * zoom }}>
    <div className="relative" style={{ width, height, transform: 'scale(' + zoom.toString() + ')', transformOrigin: '0 0' }}>
    <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ overflow: layout.clipped && !bend ? 'hidden' : 'visible' }} data-inline-text-layout-preview="true">
      {selectionRects.map((rect, index) => <span className="absolute" data-inline-text-selection="true" key={'selection-' + index.toString()}
        style={{
          backgroundColor: selectionBand.backgroundColor,
          opacity: selectionBand.opacity,
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          ...(rect.angle !== undefined ? { transform: `rotate(${rect.angle}rad)`, transformOrigin: `0px ${rect.originY ?? 0}px` } : {}),
        }} />)}
      <canvas ref={previewRef} data-inline-text-pixels="true" className="absolute" style={{ ...(empty ? { opacity: PLACEHOLDER_OPACITY } : {}), filter: readableTextFilter(text, readable), left: previewLeft, top: previewTop, width: previewWidth, height: previewHeight }} />
      {selection.anchor === selection.focus ? (
        <span
          className="absolute"
          data-inline-text-caret="true"
          ref={caretRef}
          style={{
            opacity: inputFocused ? 1 : CARET_RESTING_OPACITY,
            left: caretPlace ? caretPlace.x - text.x : caret.x,
            top: caretPlace ? caretPlace.y - text.y - caretLine.ascent : caret.top,
            height: caretPlace ? caretLine.height : caret.height,
            width: Math.max(1, 2 / safeScreenScale),
            backgroundColor: text.color,
            boxShadow: `0 0 0 ${Math.max(0.5, 0.75 / safeScreenScale)}px ${inlineTextCaretCasing(text.color)}`,
            ...(caretPlace ? { transform: `rotate(${caretPlace.angle}rad)`, transformOrigin: `0px ${caretLine.ascent}px` } : {}),
          }}
        />
      ) : null}
    </div>
    </div>
    </div>
    {text.boxWidth && onLayoutChange ? <InlineTextBoxControls host={controlsHost} overflow={overflowing} fitHeight={fitHeight} onChange={onLayoutChange} /> : null}
    {frameHost === undefined ? frameMarks : frameHost && createPortal(frameMarks, frameHost)}
  </div>;
}
