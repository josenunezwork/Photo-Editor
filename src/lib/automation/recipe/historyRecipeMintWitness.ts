import type { AutomationRecipeStep, AutomationTextLayerStep } from './recipeTypes';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import type { CanvasSizeAsk } from '@/lib/document/canvasFrame';
import type { Document } from '@/model/Document';
import type { CanvasAnchor, MarqueeShape } from '@/model/EditorValueTypes';
import type { SelectionBounds, SelectionCombineMode } from '@/model/Selection';
import type { Command } from '@/state/history';

const WITNESS = Symbol('operator-history-recipe-mint-witness');
const records = new WeakMap<object, HistoryRecipeMintWitnessRecord>();

export type HistoryRecipeMintProducerV1 =
  | 'agent-add-effect'
  | 'agent-add-adjustment'
  | 'agent-layer-properties'
  | 'agent-add-text'
  | 'agent-resize-canvas'
  | 'agent-portable-look'
  | 'minted-recipe-replay'
  | 'operator-add-adjustment'
  | 'operator-add-effect'
  | 'operator-apply-look'
  | 'operator-layer-properties'
  // Recorded-only producers: their payloads are context for a recording, never
  // a closed recipe step. `createExactHistoryRecipeMintWitnessV1` refuses them.
  | 'operator-selection'
  | 'operator-resize-canvas'
  | 'operator-crop'
  | 'operator-add-text'
  | 'operator-place-image'
  | 'operator-paint-trace'
  | 'operator-move-layer'
  | 'operator-size-line-style'
  | 'engine-layer-program';

export interface HistoryRecipeMintLineageV1 {
  readonly parentRecipeDigest: string | null;
  readonly parentRecipeId: string | null;
  readonly producer: HistoryRecipeMintProducerV1;
  readonly stepIndex: number | null;
  /** Local-only node identity used to retain the final value in a tuning run. */
  readonly supersedesKey: string | null;
}

type HistoryRecipeMintLineageInputV1 = Omit<HistoryRecipeMintLineageV1, 'supersedesKey'> & {
  readonly supersedesKey?: string | null;
};

interface HistoryRecipeMintWitnessRecord {
  readonly lineage: HistoryRecipeMintLineageV1;
  readonly step: AutomationRecipeStep;
  readonly before: Document;
  readonly revisionBefore: number;
  plannedAfter: Document | null;
  successor: Document | null;
  consumedBy: Command | null;
}

/** Opaque branded local proof. Its values are held in a module-private WeakMap. */
export interface HistoryRecipeMintWitnessV1 {
  readonly [WITNESS]: true;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    Object.values(value as Record<string, unknown>).forEach(deepFreeze);
  }
  return value;
}

function cloneLineage(lineage: HistoryRecipeMintLineageV1): HistoryRecipeMintLineageV1 {
  const cloned = clone({
    parentRecipeDigest: lineage.parentRecipeDigest,
    parentRecipeId: lineage.parentRecipeId,
    producer: lineage.producer,
    stepIndex: lineage.stepIndex,
  }) as HistoryRecipeMintLineageV1;
  // Supersession is recorder-local coordination metadata, not serialized
  // recipe lineage. Keeping it non-enumerable also preserves the exact legacy
  // lineage shape for every existing agent producer whose key is null.
  Object.defineProperty(cloned, 'supersedesKey', {
    configurable: false,
    enumerable: false,
    value: lineage.supersedesKey,
    writable: false,
  });
  return deepFreeze(cloned);
}

/** Only exact local executors call this after parsing their closed input. */
function producerAllowsStep(producer: HistoryRecipeMintProducerV1, step: AutomationRecipeStep): boolean {
  return (producer === 'agent-add-effect' || producer === 'minted-recipe-replay') && step.type === 'minted-effect-add'
    || (producer === 'agent-add-adjustment' || producer === 'minted-recipe-replay') && step.type === 'minted-adjustment-add'
    || (producer === 'agent-layer-properties' || producer === 'minted-recipe-replay') && step.type === 'minted-layer-property'
    || producer === 'operator-add-effect' && step.type === 'minted-effect-add'
    || producer === 'operator-apply-look' && step.type === 'apply-look-preset' && step.snapshot === undefined
    || producer === 'operator-add-adjustment' && step.type === 'minted-adjustment-add'
    || producer === 'operator-layer-properties' && step.type === 'minted-layer-property'
    || producer === 'agent-add-text' && step.type === 'add-text-layer'
    || producer === 'agent-resize-canvas' && step.type === 'resize-canvas'
    || producer === 'agent-portable-look' && step.type === 'apply-look-preset' && step.snapshot !== undefined && step.snapshotDigest !== undefined;
}

/** Closed executor-only capability factory. Provider/import paths never receive this symbol-backed proof. */
export function createExactHistoryRecipeMintWitnessV1(
  step: AutomationRecipeStep,
  lineage: HistoryRecipeMintLineageInputV1,
  before: Document,
): HistoryRecipeMintWitnessV1 {
  if (!producerAllowsStep(lineage.producer, step)) throw new Error('History recipe witness producer cannot mint this step type.');
  const witness = Object.freeze({ [WITNESS]: true }) as HistoryRecipeMintWitnessV1;
  const exactLineage: HistoryRecipeMintLineageV1 = { ...lineage, supersedesKey: lineage.supersedesKey ?? null };
  records.set(witness, { step: deepFreeze(clone(step)), lineage: cloneLineage(exactLineage), before, revisionBefore: before.revision, plannedAfter: null, successor: null, consumedBy: null });
  return witness;
}

/** Binds an opaque local witness to the exact pure plan object before it crosses
 * into the store. This is intentionally identity based: re-inference from a
 * subset of user-visible fields cannot prove a compound successor. */
export function bindHistoryRecipeMintWitnessPlanV1(witness: HistoryRecipeMintWitnessV1, before: Document, after: Document): HistoryRecipeMintWitnessV1 | null {
  const record = records.get(witness);
  if (!record || record.consumedBy || record.plannedAfter || record.before !== before || after === before) return null;
  record.plannedAfter = after;
  return witness;
}

function sameModelValue(left: unknown, right: unknown, depth = 0): boolean {
  // Immutable document updates share all untouched fields, including selection data.
  if (Object.is(left, right)) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
  if (depth > 256) return false;

  const prototype: unknown = Object.getPrototypeOf(left);
  if (prototype !== Object.getPrototypeOf(right)) return false;

  // Compare copied binary views without allocating a property or string per pixel.
  if (ArrayBuffer.isView(left) || ArrayBuffer.isView(right)) {
    if (!ArrayBuffer.isView(left) || !ArrayBuffer.isView(right) || left.byteLength !== right.byteLength) return false;
    const leftBytes = new Uint8Array(left.buffer, left.byteOffset, left.byteLength);
    const rightBytes = new Uint8Array(right.buffer, right.byteOffset, right.byteLength);
    for (let index = 0; index < leftBytes.length; index += 1) {
      if (leftBytes[index] !== rightBytes[index]) return false;
    }
    return true;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  } else if (prototype !== Object.prototype && prototype !== null) {
    // Opaque model values such as embedded source Blobs require shared identity.
    return false;
  }

  const leftFields = left as Record<string, unknown>;
  const rightFields = right as Record<string, unknown>;
  // The store owns the top-level revision. Treat missing optional fields like undefined.
  const comparable = (key: string, value: unknown) => value !== undefined && (depth !== 0 || key !== 'revision');
  const leftKeys = Object.keys(leftFields).filter(key => comparable(key, leftFields[key]));
  const rightKeys = Object.keys(rightFields).filter(key => comparable(key, rightFields[key]));
  return leftKeys.length === rightKeys.length && leftKeys.every(key =>
    Object.prototype.propertyIsEnumerable.call(rightFields, key) && sameModelValue(leftFields[key], rightFields[key], depth + 1));
}

function committedSuccessorMatchesPlan(plan: Document, committed: Document): boolean {
  try {
    return sameModelValue(plan, committed);
  } catch { return false; }
}

export function consumeHistoryRecipeMintWitnessV1(witness: HistoryRecipeMintWitnessV1, before: Document, after: Document, command: Command): HistoryRecipeMintWitnessV1 | null {
  const record = records.get(witness);
  if (!record || record.consumedBy || record.before !== before || record.revisionBefore !== before.revision || !record.plannedAfter || after.revision !== before.revision + 1 || !committedSuccessorMatchesPlan(record.plannedAfter, after)) return null;
  record.consumedBy = command;
  record.successor = after;
  return witness;
}

export function readHistoryRecipeMintWitnessV1(witness: unknown, command: Command): Pick<HistoryRecipeMintWitnessRecord, 'step' | 'lineage'> | null {
  if (!witness || typeof witness !== 'object') return null;
  const record = records.get(witness);
  return record?.consumedBy === command && command.recipeMintWitness === witness && record.successor
    ? deepFreeze({ step: clone(record.step), lineage: cloneLineage(record.lineage) }) : null;
}

/** Private native host inspection for an explicitly selected settled history
 * span. These exact document references stay local; this does not mint a
 * replay, operation, publication ticket, or serializable proof. */
export function readHistoryRecipeMintTransitionV1(witness: unknown, command: Command): Readonly<{
  before: Document;
  successor: Document;
  lineage: HistoryRecipeMintLineageV1;
  step: AutomationRecipeStep;
}> | null {
  if (!witness || typeof witness !== 'object') return null;
  const record = records.get(witness);
  if (!record || record.consumedBy !== command || command.recipeMintWitness !== witness || !record.successor
    || record.before.revision !== record.revisionBefore || record.successor.revision !== record.revisionBefore + 1) return null;
  return Object.freeze({ before: record.before, successor: record.successor,
    lineage: cloneLineage(record.lineage), step: deepFreeze(clone(record.step)) });
}

// ── Recorded-only witness payloads ───────────────────────────────────────────
// Local, in-memory context for History commands that have no closed recipe
// step. These never widen `AutomationRecipeStep`, never ride on
// `command.recipeMintWitness` (so the recorder and the demonstration
// classifier read exactly what they read before) and are never serialized.

/** A canvas-relative box: every field is a fraction of the canvas size. */
export interface RecordedFractionBoxV1 {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface RecordedFractionPointV1 {
  readonly x: number;
  readonly y: number;
}

export type RecordedSelectionKindV1 =
  | 'select-subject'
  | 'select-background'
  | 'marquee-rectangle'
  | 'marquee-ellipse'
  | 'lasso'
  | 'polygon-lasso'
  | 'magnetic-lasso'
  | 'color-range'
  | 'select-all'
  | 'select-none'
  | 'invert'
  | 'other';

/** The `AutomationTextLayerStep` style fields; `align` also keeps the editor's
 * `justify`, which the closed recipe step cannot carry. */
export type RecordedTextStyleV1 = Readonly<Pick<AutomationTextLayerStep, 'bold' | 'color' | 'fontSize' | 'italic' | 'name'>
  & { align?: NonNullable<AutomationTextLayerStep['align']> | 'justify' }>;

export type RecordedWitnessPayloadV1 =
  | Readonly<{ kind: 'selection'; selectionKind: RecordedSelectionKindV1; mode: SelectionCombineMode; bbox: RecordedFractionBoxV1 | null; subjectKind: 'subject' | 'background' | null }>
  /** `of`: the canvas before it. `asked`: what a person asked Canvas Size for; absent when no person did. */
  | Readonly<{ kind: 'resize-canvas'; width: number; height: number; anchor: CanvasAnchor; of: Readonly<{ width: number; height: number }>; asked?: CanvasSizeAsk }>
  /** The box the person kept, in the pixels of a photo of size `of` once it was turned by `angle` radians. */
  | Readonly<{ kind: 'crop'; x: number; y: number; width: number; height: number; angle?: number; of: Readonly<{ width: number; height: number }> }>
  | Readonly<{ kind: 'add-text'; content: string; style: RecordedTextStyleV1; position: RecordedFractionPointV1 | null }>
  /** Files put on the photo as layers of their own, such as a logo. */
  | Readonly<{ kind: 'place-image'; layerIds: readonly string[] }>
  | Readonly<{ kind: 'paint-trace'; source: 'path'; points: readonly RecordedFractionPointV1[] }>
  | Readonly<{ kind: 'paint-trace'; source: 'dirty-bounds'; bounds: RecordedFractionBoxV1 }>
  | Readonly<{ kind: 'move-layer'; layerId: string; from: RecordedFractionBoxV1; to: RecordedFractionBoxV1 }>
  | Readonly<{ kind: 'size-line-style'; ends: 'bars' | 'arrows' | 'dots'; ink: 'dark' | 'light' }>
  | Readonly<{ kind: 'engine-layer-program'; programDigest: string }>;

const RECORDED_PRODUCER: Readonly<Record<RecordedWitnessPayloadV1['kind'], HistoryRecipeMintProducerV1>> = {
  selection: 'operator-selection',
  'resize-canvas': 'operator-resize-canvas',
  crop: 'operator-crop',
  'add-text': 'operator-add-text',
  'place-image': 'operator-place-image',
  'paint-trace': 'operator-paint-trace',
  'move-layer': 'operator-move-layer',
  'size-line-style': 'operator-size-line-style',
  'engine-layer-program': 'engine-layer-program',
};

export const RECORDED_PAINT_TRACE_MAX_POINTS = 64;

// Holds no Document: retaining either endpoint would keep replaced selection
// masks and layer buffers alive outside History's own billing and compaction.
interface RecordedWitnessRecord {
  readonly producer: HistoryRecipeMintProducerV1;
  readonly payload: RecordedWitnessPayloadV1;
  readonly consumedBy: Command;
}

const recordedRecords = new WeakMap<object, RecordedWitnessRecord>();
const recordedByCommand = new WeakMap<Command, HistoryRecipeMintWitnessV1>();

function fraction(value: number, size: number): number {
  return size > 0 && Number.isFinite(value) ? Math.round((value / size) * 10_000) / 10_000 : 0;
}

export function recordedFractionBoxV1(bounds: SelectionBounds | null | undefined, width: number, height: number): RecordedFractionBoxV1 | null {
  if (!bounds) return null;
  return { x: fraction(bounds.x, width), y: fraction(bounds.y, height), w: fraction(bounds.w, width), h: fraction(bounds.h, height) };
}

const SELECTION_KIND_BY_LABEL: Readonly<Record<string, RecordedSelectionKindV1>> = {
  [SUBJECT_SELECTION_COPY.subject]: 'select-subject',
  [SUBJECT_SELECTION_COPY.background]: 'select-background',
  'Lasso select': 'lasso',
  'Polygon lasso select': 'polygon-lasso',
  'Magnetic lasso select': 'magnetic-lasso',
  'Color range select': 'color-range',
  'Select all': 'select-all',
  'Select none': 'select-none',
  'Invert selection': 'invert',
};

/** Selection context from the producing History label (a code constant at each
 * call site, not user text), the combine mode and the operand's bounds. Never
 * the mask bytes. */
export function recordedSelectionPayloadV1(
  label: string,
  mode: SelectionCombineMode,
  bounds: SelectionBounds | null | undefined,
  width: number,
  height: number,
  marqueeShape: MarqueeShape | undefined,
): RecordedWitnessPayloadV1 {
  const selectionKind: RecordedSelectionKindV1 = label === 'Marquee select'
    ? marqueeShape === 'ellipse' ? 'marquee-ellipse' : 'marquee-rectangle'
    : Object.prototype.hasOwnProperty.call(SELECTION_KIND_BY_LABEL, label) ? SELECTION_KIND_BY_LABEL[label]! : 'other';
  return {
    kind: 'selection',
    selectionKind,
    mode,
    bbox: recordedFractionBoxV1(bounds, width, height),
    subjectKind: selectionKind === 'select-subject' ? 'subject' : selectionKind === 'select-background' ? 'background' : null,
  };
}

export function recordedAddTextPayloadV1(
  content: string,
  style: RecordedTextStyleV1,
  position: { x: number; y: number } | null | undefined,
  width: number,
  height: number,
): RecordedWitnessPayloadV1 {
  const kept: Record<string, unknown> = {};
  for (const key of ['align', 'bold', 'color', 'fontSize', 'italic', 'name'] as const) {
    if (style[key] !== undefined) kept[key] = style[key];
  }
  return { kind: 'add-text', content, style: kept as RecordedTextStyleV1,
    position: position ? { x: fraction(position.x, width), y: fraction(position.y, height) } : null };
}

/** Paint context: the stroke path when the commit has one (decimated to at most
 * 64 canvas-fraction points), otherwise the command's dirty bounds. */
export function recordedPaintTracePayloadV1(
  path: readonly { x: number; y: number }[] | null | undefined,
  dirtyBounds: SelectionBounds | null | undefined,
  width: number,
  height: number,
): RecordedWitnessPayloadV1 | null {
  if (path && path.length > 0) {
    const stride = Math.max(1, Math.ceil(path.length / RECORDED_PAINT_TRACE_MAX_POINTS));
    const picked = path.filter((_, index) => index % stride === 0);
    const last = path[path.length - 1]!;
    if (picked[picked.length - 1] !== last) {
      if (picked.length >= RECORDED_PAINT_TRACE_MAX_POINTS) picked[picked.length - 1] = last;
      else picked.push(last);
    }
    return { kind: 'paint-trace', source: 'path', points: picked.map((point) => ({ x: fraction(point.x, width), y: fraction(point.y, height) })) };
  }
  const bounds = recordedFractionBoxV1(dirtyBounds, width, height);
  return bounds ? { kind: 'paint-trace', source: 'dirty-bounds', bounds } : null;
}

function validRecordedPayload(payload: RecordedWitnessPayloadV1): boolean {
  if (!Object.prototype.hasOwnProperty.call(RECORDED_PRODUCER, payload.kind)) return false;
  if (payload.kind === 'paint-trace' && payload.source === 'path' && payload.points.length > RECORDED_PAINT_TRACE_MAX_POINTS) return false;
  if (payload.kind === 'size-line-style') {
    return (payload.ends === 'bars' || payload.ends === 'arrows' || payload.ends === 'dots')
      && (payload.ink === 'dark' || payload.ink === 'light');
  }
  return true;
}

/** Attaches a recorded-only witness to the exact command that is about to be (or
 * was just) pushed for `before → after`. One per command; refuses a no-op. */
export function attachHistoryRecordedWitnessV1(
  command: Command,
  payload: RecordedWitnessPayloadV1 | null,
  before: Document | null,
  after: Document,
): HistoryRecipeMintWitnessV1 | null {
  if (!payload || before === after || recordedByCommand.has(command) || !validRecordedPayload(payload)) return null;
  const witness = Object.freeze({ [WITNESS]: true }) as HistoryRecipeMintWitnessV1;
  recordedRecords.set(witness, {
    producer: RECORDED_PRODUCER[payload.kind],
    payload: deepFreeze(clone(payload)),
    consumedBy: command,
  });
  recordedByCommand.set(command, witness);
  return witness;
}

/** The recorded-only witness a local producer attached to this command, if any. */
export function historyRecordedWitnessV1(command: Command): HistoryRecipeMintWitnessV1 | null {
  return recordedByCommand.get(command) ?? null;
}

export function readHistoryRecordedPayloadV1(witness: unknown, command: Command): Readonly<{
  producer: HistoryRecipeMintProducerV1;
  payload: RecordedWitnessPayloadV1;
}> | null {
  if (!witness || typeof witness !== 'object') return null;
  const record = recordedRecords.get(witness);
  if (!record || record.consumedBy !== command || recordedByCommand.get(command) !== witness) return null;
  return deepFreeze({ producer: record.producer, payload: clone(record.payload) });
}
