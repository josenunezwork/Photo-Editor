import { useSyncExternalStore } from 'react';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { ASK_AREA_MOSTLY_PHOTO } from './askAreaClickedPart';
import { ASK_AREA_COPY } from './askAreaCopy';

type OperationKind = CreativeAssignmentOperationValueV1['kind'];

export type AskAreaMenuJobId = 'remove' | 'recolor' | 'brighter';

/** One job the mark's menu offers. `words` is the request; `send` false means the words end open and go in the box. */
export interface AskAreaMenuJob {
  readonly id: AskAreaMenuJobId;
  readonly label: string;
  readonly words: string;
  readonly send: boolean;
  /** The on-device treatments the job needs inside an area; empty for a job that is not a treatment (Remove). */
  readonly operations: readonly OperationKind[];
  /** The job can take the paid image route, so its button carries the paid badge. */
  readonly paid?: true;
}

export const ASK_AREA_MENU_JOBS: readonly AskAreaMenuJob[] = Object.freeze([
  Object.freeze({ id: 'remove', label: ASK_AREA_COPY.menuRemove, words: 'Remove this', send: true, operations: Object.freeze([]), paid: true as const }),
  Object.freeze({ id: 'recolor', label: ASK_AREA_COPY.menuRecolor, words: 'Recolor this to ', send: false, operations: Object.freeze(['color-range'] as const) }),
  Object.freeze({ id: 'brighter', label: ASK_AREA_COPY.menuBrighter, words: 'Make this brighter', send: true, operations: Object.freeze(['exposure'] as const) }),
]);

export type AskAreaMenuRow =
  | Readonly<{ kind: 'mark-less' }>
  | Readonly<{ kind: 'job'; job: AskAreaMenuJob }>
  | Readonly<{ kind: 'more' }>
  | Readonly<{ kind: 'pick-layer' }>;

export interface AskAreaMenuInput {
  /** The share of the photo the mark covers, 0 to 1. */
  readonly coverage: number;
  /** Layers under the pointer of the right-click that opened the menu; 0 when it was not opened by one. */
  readonly layersUnderPointer?: number;
  /** The treatments admitted inside an area; the release list unless a caller narrows it. */
  readonly admitted?: readonly OperationKind[];
}

/**
 * The mark's menu, in order: "Mark less" first when the mark covers more than half the photo, the jobs whose every
 * treatment is admitted inside an area, More, and "Pick Layer…" last only when the right-click that opened the menu
 * had more than one layer under it.
 */
export function askAreaMenuRows({ coverage, layersUnderPointer = 0, admitted = CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1 }: AskAreaMenuInput): AskAreaMenuRow[] {
  const rows: AskAreaMenuRow[] = [];
  if (coverage > ASK_AREA_MOSTLY_PHOTO) rows.push({ kind: 'mark-less' });
  for (const job of ASK_AREA_MENU_JOBS) {
    if (job.operations.every(kind => admitted.includes(kind))) rows.push({ kind: 'job', job });
  }
  rows.push({ kind: 'more' });
  if (layersUnderPointer > 1) rows.push({ kind: 'pick-layer' });
  return rows;
}

/**
 * The canvas announces a right-click on the photo with this cancelable window event before it opens its layer
 * picker. The canvas is in the editor's first chunk and must not import Ask, so the name is spelled there too
 * (`useCanvasInteraction.ts`); `askAreaMenu.test.ts` holds the two equal.
 */
export const ASK_AREA_CONTEXT_EVENT = 'gimpshop:ask-area-context';

/** What the canvas says about the right-click. `x`, `y` are document pixels. */
export interface AskAreaContextRequest {
  readonly documentId: string;
  readonly x: number;
  readonly y: number;
  readonly layerIds: readonly string[];
  /** Opens the canvas's own layer picker where the right-click was. */
  readonly pickLayer: () => void;
}

/** The request carried by a context event, or null when the event is not one or is malformed. */
export function readAskAreaContextRequest(event: Event): AskAreaContextRequest | null {
  const detail = (event as CustomEvent<Partial<AskAreaContextRequest> | null>).detail;
  if (event.type !== ASK_AREA_CONTEXT_EVENT || !detail) return null;
  const { documentId, x, y, layerIds, pickLayer } = detail;
  if (typeof documentId !== 'string' || typeof x !== 'number' || typeof y !== 'number' || !Array.isArray(layerIds) || typeof pickLayer !== 'function') return null;
  return { documentId, x, y, layerIds, pickLayer };
}

/** True when the document point lies inside the mark. */
export function askAreaMaskHolds(mask: Float32Array | null, width: number, height: number, x: number, y: number): boolean {
  if (!mask || mask.length !== width * height || x < 0 || y < 0 || x >= width || y >= height) return false;
  return mask[Math.floor(y) * width + Math.floor(x)]! > 0.5;
}

/** A right-click's layers, held for the menu of the mark it landed on (or the mark it is about to make). */
export interface AskAreaMenuContext {
  readonly request: AskAreaContextRequest;
  /** The mark the menu belongs to; null until the mark the right-click asked for lands. */
  readonly mask: Float32Array | null;
  /** The mark that was on the photo when the right-click asked for a new one. */
  readonly replaces: Float32Array | null;
}

export type AskAreaBrushSign = 'add' | 'take-away';
export type AskAreaMenuHandlers = Readonly<{ onJob?: (job: AskAreaMenuJob) => void; onMore?: () => void;
  /** True only while the paid image route is open, so Remove may spend; otherwise it carries no paid badge. */
  removePaid?: boolean }>;
type AskAreaContextMarker = (point: Readonly<{ x: number; y: number }>) => void;

let context: AskAreaMenuContext | null = null;
let brushSign: AskAreaBrushSign = 'add';
let handlers: AskAreaMenuHandlers | null = null;
let marker: AskAreaContextMarker | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getAskAreaMenuContext(): AskAreaMenuContext | null { return context; }

export function setAskAreaMenuContext(next: AskAreaMenuContext | null): void {
  if (context === next) return;
  context = next;
  emit();
}

export function useAskAreaMenuContext(): AskAreaMenuContext | null {
  return useSyncExternalStore(subscribe, getAskAreaMenuContext, () => null);
}

/**
 * Follows the photo's mark: a context waiting for its mark takes the first new one, and a context whose mark is no
 * longer the one on the photo is dropped, so "Pick Layer…" never shows for a mark the right-click was not on.
 */
export function followAskAreaMenuContext(shownMask: Float32Array | null): void {
  if (!context) return;
  if (context.mask === null) {
    if (shownMask !== null && shownMask !== context.replaces) setAskAreaMenuContext({ ...context, mask: shownMask });
  } else if (context.mask !== shownMask) {
    setAskAreaMenuContext(null);
  }
}

/** Which way the tag's brush marks. The photo's brush reads it: 'take-away' erases from the mark, as Alt does. */
export function getAskAreaBrushSign(): AskAreaBrushSign { return brushSign; }

export function setAskAreaBrushSign(sign: AskAreaBrushSign): void {
  if (brushSign === sign) return;
  brushSign = sign;
  emit();
}

export function useAskAreaBrushSign(): AskAreaBrushSign {
  return useSyncExternalStore(subscribe, getAskAreaBrushSign, () => 'add');
}

/** Ask says what choosing a job and More do. The tag shows no job it has nobody to hand to. Returns the undo. */
export function provideAskAreaMenuHandlers(next: AskAreaMenuHandlers): () => void {
  handlers = next;
  emit();
  return () => {
    if (handlers !== next) return;
    handlers = null;
    emit();
  };
}

export function getAskAreaMenuHandlers(): AskAreaMenuHandlers | null { return handlers; }

export function useAskAreaMenuHandlers(): AskAreaMenuHandlers | null {
  return useSyncExternalStore(subscribe, getAskAreaMenuHandlers, () => null);
}

/**
 * The photo's overlay says how to mark the object at a document point. Until it does, a right-click off the mark
 * keeps opening the layer picker. Returns the undo.
 */
export function provideAskAreaContextMarker(next: AskAreaContextMarker): () => void {
  marker = next;
  return () => { if (marker === next) marker = null; };
}

export type AskAreaContextAnswer = 'leave' | 'menu' | 'mark';

/**
 * What Ask does with a right-click: 'menu' when it landed on the mark (its layers join that mark's menu), 'mark'
 * when the object under it can be marked, 'leave' (the layer picker opens as before) otherwise.
 */
export function askAreaContextAnswer(input: Readonly<{ busy: boolean; onMark: boolean; canMark: boolean }>): AskAreaContextAnswer {
  if (input.busy) return 'leave';
  return input.onMark ? 'menu' : input.canMark ? 'mark' : 'leave';
}

/** Takes a right-click for the mark's menu. Returns true when Ask took it, so the caller cancels the event. */
export function takeAskAreaContextRequest(request: AskAreaContextRequest, shown: Readonly<{ mask: Float32Array | null; width: number; height: number; busy: boolean }>): boolean {
  const answer = askAreaContextAnswer({
    busy: shown.busy,
    onMark: askAreaMaskHolds(shown.mask, shown.width, shown.height, request.x, request.y),
    canMark: marker !== null,
  });
  if (answer === 'leave') return false;
  if (answer === 'menu') {
    setAskAreaMenuContext({ request, mask: shown.mask, replaces: null });
    return true;
  }
  setAskAreaMenuContext({ request, mask: null, replaces: shown.mask });
  marker?.({ x: request.x, y: request.y });
  return true;
}

/** Test seam: forgets the context, the brush sign, the handlers and the marker. */
export function resetAskAreaMenuForTests(): void {
  context = null;
  brushSign = 'add';
  handlers = null;
  marker = null;
  emit();
}
