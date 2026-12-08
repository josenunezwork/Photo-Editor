import { getOpDefinition, hasOp, type ParamSpec } from '@/engine/ops/registry';
import type { AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import { LAYER_PROGRAM_ADJUST_PARAM_RULES, parseLayer, type LayerProgramAdjustOp } from './layerProgramContract';
import { GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES } from './operationRegistry';
import type { AdjustmentNodeValue, Layer, LayerEdgeReplay, LayerProgram, NormRect, ReframeSpec, Source } from './layerProgramTypes';

/** Normalized placement grid shared with `Source.box` (`0..10000`, full frame). */
const ASSET_BOX_GRID = 10_000;
/** Smallest placement span a steer may produce, so a box never collapses to nothing. */
const ASSET_BOX_MIN_SPAN = 100;
const ASSET_SCALE_MIN = 0.02;
const ASSET_SCALE_MAX = 1;

/** Placement rect each placed-asset layer actually used in an execution, by layer id. */
export type AssetPlacementMap = Readonly<Record<string, NormRect>>;

export interface ProgramSteerContext {
  /** The executed placement of each placed-asset layer in the draft being steered (see `collectExecutedAssetPlacements`). */
  readonly assetPlacements?: AssetPlacementMap | null;
}

type AssetFinish = 'print' | 'decal';
type SteerableAssetSource = Extract<Source, { asset: string; fit: 'contain' | 'mark' }>;

/** Descriptor for one live steerable slider or control exposed from a `LayerProgram`. */
export type SteerableProgramControl =
  | Readonly<{
      kind: 'adjust-param';
      section: 'pre' | 'post';
      layerId: string;
      opType: AdjustmentOpType;
      paramName: string;
      label: string;
      paramKind: ParamSpec['kind'];
      value: AdjustmentParamValue;
      defaultValue: AdjustmentParamValue;
      min?: number;
      max?: number;
      step?: number;
      suffix?: string;
      options?: readonly Readonly<{ value: string; label: string }>[];
    }>
  | Readonly<{
      kind: 'adjust-opacity';
      section: 'pre' | 'post';
      layerId: string;
      opType: AdjustmentOpType;
      label: string;
      value: number;
      defaultValue: number;
      min: 0;
      max: 1;
      step: 0.01;
    }>
  | Readonly<{
      kind: 'reframe-margin';
      label: string;
      value: number;
      defaultValue: number;
      min: 0;
      max: 0.45;
      step: 0.005;
    }>
  | Readonly<{
      kind: 'reframe-rotation';
      label: string;
      value: number;
      defaultValue: number;
      /** The wire contract's straighten bound (`GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES`). */
      min: number;
      max: number;
      step: 0.1;
      suffix: '°';
    }>
  | Readonly<{
      /** Placement width as a fraction of the frame width; height follows the placement's aspect. */
      kind: 'asset-scale';
      layerId: string;
      label: string;
      value: number;
      defaultValue: number;
      min: number;
      max: number;
      step: 0.005;
    }>
  | Readonly<{
      /** Placement centre as a fraction of the frame width. */
      kind: 'asset-offset-x';
      layerId: string;
      label: string;
      value: number;
      defaultValue: number;
      min: 0;
      max: 1;
      step: 0.005;
    }>
  | Readonly<{
      /** Placement centre as a fraction of the frame height. */
      kind: 'asset-offset-y';
      layerId: string;
      label: string;
      value: number;
      defaultValue: number;
      min: 0;
      max: 1;
      step: 0.005;
    }>
  | Readonly<{
      kind: 'asset-finish';
      layerId: string;
      label: string;
      value: AssetFinish;
      defaultValue: AssetFinish;
      options: readonly Readonly<{ value: AssetFinish; label: string }>[];
    }>;

export type AssetSteerEdit =
  | Readonly<{ kind: 'asset-scale'; layerId: string; width: number }>
  | Readonly<{ kind: 'asset-offset-x'; layerId: string; centerX: number }>
  | Readonly<{ kind: 'asset-offset-y'; layerId: string; centerY: number }>
  | Readonly<{ kind: 'asset-finish'; layerId: string; finish: AssetFinish }>;

export type ProgramParameterSteerEdit =
  | Readonly<{ kind: 'adjust-param'; layerId: string; paramName: string; value: AdjustmentParamValue }>
  | Readonly<{ kind: 'adjust-opacity'; layerId: string; opacity: number }>
  | Readonly<{ kind: 'reframe-margin'; margin: number }>
  | Readonly<{ kind: 'reframe-rotation'; rotationDegrees: number }>
  | AssetSteerEdit;

export function isAssetSteerEdit(edit: ProgramSteerEdit): edit is AssetSteerEdit {
  return edit.kind === 'asset-scale' || edit.kind === 'asset-offset-x' || edit.kind === 'asset-offset-y' || edit.kind === 'asset-finish';
}

/** True for an edit that moves or resizes a placed graphic (its result must land where the person asked). */
export function isAssetGeometrySteerEdit(edit: ProgramSteerEdit): edit is Exclude<AssetSteerEdit, { kind: 'asset-finish' }> {
  return edit.kind === 'asset-scale' || edit.kind === 'asset-offset-x' || edit.kind === 'asset-offset-y';
}

export type ProgramSteerEdit = ProgramParameterSteerEdit | Readonly<{ kind: 'program-strength'; factor: number }>;

export function canSteerProgramStrength(program: LayerProgram | null | undefined): boolean {
  if (!program || (program.reframe && program.pre.length > 0)) return false;
  const layers = [...program.pre, ...program.post];
  return layers.length > 0 && layers.every(layer => layer.kind === 'adjust');
}

export interface LayerProgramDiff {
  readonly earliestStage: 'none' | 'pre' | 'reframe' | 'post';
  readonly earliestLayerIndex: number;
  readonly changedLayerIds: readonly string[];
  readonly reframeChanged: boolean;
  readonly steerEpochDelta: number;
}

export interface SteerEpochFence {
  readonly current: () => number;
  readonly advance: () => number;
  readonly sync: (epoch: number) => number;
  readonly isCurrent: (epoch: number) => boolean;
}

/** Monotonic epoch fence so a late background review or repair cannot overwrite a steered draft. */
export function createSteerEpochFence(initialEpoch = 0): SteerEpochFence {
  let epoch = Number.isSafeInteger(initialEpoch) && initialEpoch >= 0 ? initialEpoch : 0;
  return Object.freeze({
    current: () => epoch,
    advance: () => {
      epoch += 1;
      return epoch;
    },
    sync: (next: number) => {
      if (Number.isSafeInteger(next) && next > epoch) epoch = next;
      return epoch;
    },
    isCurrent: (candidateEpoch: number) => candidateEpoch === epoch,
  });
}

export function isSteerEpochCurrent(programEpoch: number, expectedEpoch: number): boolean {
  return Number.isSafeInteger(programEpoch) && Number.isSafeInteger(expectedEpoch) && programEpoch === expectedEpoch;
}

function cloneParamValue(value: AdjustmentParamValue): AdjustmentParamValue {
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value;
  return JSON.parse(JSON.stringify(value)) as AdjustmentParamValue;
}

function clampNumber(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/**
 * What the wire contract admits for one registry parameter of one op: the numeric range is the intersection of the
 * registry's and `LAYER_PROGRAM_ADJUST_PARAM_RULES`' (rounded when the contract wants an integer), and a choice keeps
 * only the options the contract parses. `null` when the contract does not admit the parameter for that op.
 */
type ContractParamBounds = Readonly<{
  min: number;
  max: number;
  integer: boolean;
  options: readonly Readonly<{ value: string; label: string }>[] | null;
}>;

const PROBE_WHERE = Object.freeze({ part: 'subject' });
const contractBoundsCache = new Map<string, ContractParamBounds | null>();

/** True when the contract parses an adjust layer whose node carries `params` (JSON round trip, as the wire sees it). */
function contractParsesNode(op: AdjustmentOpType, params: Readonly<Record<string, AdjustmentParamValue>>): boolean {
  return parseLayer(JSON.parse(JSON.stringify({ id: 'steer-probe', kind: 'adjust', where: PROBE_WHERE, node: { type: op, params } }))) !== null;
}

/**
 * True when the contract admits `value` for `spec` on `op`: alone (flat ops), or inside the registry's full default
 * parameter set (the editor-shaped nodes the contract parses as compiled: levels, hue-saturation, color-balance).
 */
function contractAdmitsValue(op: AdjustmentOpType, spec: ParamSpec, value: AdjustmentParamValue): boolean {
  if (contractParsesNode(op, { [spec.name]: value })) return true;
  const defaults: Record<string, AdjustmentParamValue> = {};
  for (const item of getOpDefinition(op).params) defaults[item.name] = item.defaultValue;
  return contractParsesNode(op, { ...defaults, [spec.name]: value });
}

function numericProbe(spec: ParamSpec, value: number): AdjustmentParamValue {
  return Array.isArray(spec.defaultValue) ? spec.defaultValue.map(() => value) : value;
}

function computeContractBounds(op: AdjustmentOpType, spec: ParamSpec): ContractParamBounds | null {
  if (spec.kind === 'slider' || spec.kind === 'angle') {
    const rule = (LAYER_PROGRAM_ADJUST_PARAM_RULES as Readonly<Record<string, Readonly<Record<string, { kind: string; min?: number; max?: number }>>>>)[op]?.[spec.name];
    const numeric = rule && (rule.kind === 'number' || rule.kind === 'integer') && rule.min !== undefined && rule.max !== undefined ? rule : null;
    const integer = numeric?.kind === 'integer';
    const min = integer ? Math.ceil(Math.max(spec.min, numeric!.min!)) : Math.max(spec.min, numeric?.min ?? spec.min);
    const max = integer ? Math.floor(Math.min(spec.max, numeric!.max!)) : Math.min(spec.max, numeric?.max ?? spec.max);
    if (!(min <= max)) return null;
    if (!contractAdmitsValue(op, spec, numericProbe(spec, min)) || !contractAdmitsValue(op, spec, numericProbe(spec, max))) return null;
    return Object.freeze({ min, max, integer, options: null });
  }
  if (spec.kind === 'choice') {
    const options = spec.options.filter(option => contractAdmitsValue(op, spec, option.value));
    return options.length ? Object.freeze({ min: 0, max: 0, integer: false, options: Object.freeze(options) }) : null;
  }
  if (spec.kind === 'checkbox') {
    return contractAdmitsValue(op, spec, true) && contractAdmitsValue(op, spec, false)
      ? Object.freeze({ min: 0, max: 0, integer: false, options: null }) : null;
  }
  return contractAdmitsValue(op, spec, spec.defaultValue) ? Object.freeze({ min: 0, max: 0, integer: false, options: null }) : null;
}

/** Contract bounds for one registry parameter, cached per op and parameter (both tables are static). */
function contractParamBounds(op: AdjustmentOpType, spec: ParamSpec): ContractParamBounds | null {
  const key = `${op}\u0000${spec.name}`;
  if (!contractBoundsCache.has(key)) {
    const known = Object.hasOwn(LAYER_PROGRAM_ADJUST_PARAM_RULES, op);
    contractBoundsCache.set(key, known ? computeContractBounds(op as LayerProgramAdjustOp, spec) : null);
  }
  return contractBoundsCache.get(key) ?? null;
}

function clampToBounds(value: number, bounds: ContractParamBounds): number {
  const clamped = clampNumber(value, bounds.min, bounds.max);
  return bounds.integer ? Math.round(clamped) : clamped;
}

function validateParamValue(op: AdjustmentOpType, spec: ParamSpec, value: AdjustmentParamValue): AdjustmentParamValue | null {
  const bounds = contractParamBounds(op, spec);
  if (!bounds) return null;
  const validated = validateRegistryParamValue(spec, value, bounds);
  // The final word is the contract's own parser, so an object parameter (a levels map) cannot slip past it.
  return validated !== null && contractAdmitsValue(op, spec, validated) ? validated : null;
}

function validateRegistryParamValue(spec: ParamSpec, value: AdjustmentParamValue, bounds: ContractParamBounds): AdjustmentParamValue | null {
  if (spec.kind === 'slider' || spec.kind === 'angle') {
    if (Array.isArray(spec.defaultValue)) {
      if (!Array.isArray(value) || value.length !== spec.defaultValue.length) return null;
      const out: number[] = [];
      for (const item of value) {
        if (typeof item !== 'number' || !Number.isFinite(item)) return null;
        out.push(clampToBounds(item, bounds));
      }
      return out;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    return clampToBounds(value, bounds);
  }
  if (spec.kind === 'checkbox') {
    return typeof value === 'boolean' ? value : null;
  }
  if (spec.kind === 'choice') {
    if (typeof value !== 'string') return null;
    return (bounds.options ?? spec.options).some(option => option.value === value) ? value : null;
  }
  if (spec.kind === 'color') {
    return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : null;
  }
  if (spec.kind === 'curve' || spec.kind === 'levels' || spec.kind === 'gradient') {
    return typeof value === 'object' && value !== null ? cloneParamValue(value) : null;
  }
  return null;
}

/** The steerable placed-graphic source of a patch layer: `mark`, or `contain` (only `contain` with a box moves). */
function steerableAssetSource(layer: Layer): SteerableAssetSource | null {
  if (layer.kind !== 'patch' || !('asset' in layer.source)) return null;
  const source = layer.source;
  return source.fit === 'mark' || source.fit === 'contain' ? source : null;
}

function assetGeometrySteerable(source: SteerableAssetSource): boolean {
  return source.fit === 'mark' || source.box !== undefined;
}

function validNormRect(box: NormRect | null | undefined): box is NormRect {
  return !!box && [box.left, box.top, box.right, box.bottom].every(Number.isFinite)
    && box.right > box.left && box.bottom > box.top;
}

function collectAssetControls(
  layer: Layer,
  placements: AssetPlacementMap | null | undefined,
  out: SteerableProgramControl[],
): void {
  const source = steerableAssetSource(layer);
  if (!source) return;
  // The person sees the placement the draft actually used; a box-less mark is seeded from it, never guessed here.
  const box = assetGeometrySteerable(source) ? source.box ?? placements?.[layer.id] : undefined;
  if (validNormRect(box)) {
    const width = (box.right - box.left) / ASSET_BOX_GRID;
    const centerX = (box.left + box.right) / 2 / ASSET_BOX_GRID;
    const centerY = (box.top + box.bottom) / 2 / ASSET_BOX_GRID;
    out.push(Object.freeze({
      kind: 'asset-scale' as const, layerId: layer.id, label: COPY.steerAssetSize,
      value: width, defaultValue: width,
      min: Math.min(ASSET_SCALE_MIN, width), max: ASSET_SCALE_MAX, step: 0.005 as const,
    }));
    out.push(Object.freeze({
      kind: 'asset-offset-x' as const, layerId: layer.id, label: COPY.steerAssetAcross,
      value: centerX, defaultValue: centerX, min: 0 as const, max: 1 as const, step: 0.005 as const,
    }));
    out.push(Object.freeze({
      kind: 'asset-offset-y' as const, layerId: layer.id, label: COPY.steerAssetDown,
      value: centerY, defaultValue: centerY, min: 0 as const, max: 1 as const, step: 0.005 as const,
    }));
  }
  out.push(Object.freeze({
    kind: 'asset-finish' as const, layerId: layer.id, label: COPY.steerAssetFinish,
    value: source.finish ?? 'print', defaultValue: 'print' as const,
    options: Object.freeze([
      Object.freeze({ value: 'print' as const, label: COPY.steerAssetFinishPrint }),
      Object.freeze({ value: 'decal' as const, label: COPY.steerAssetFinishDecal }),
    ]),
  }));
}

function collectLayerControls(
  layers: readonly Layer[],
  section: 'pre' | 'post',
  out: SteerableProgramControl[],
  placements?: AssetPlacementMap | null,
): void {
  for (const layer of layers) {
    collectAssetControls(layer, placements, out);
    if (layer.kind !== 'adjust' || !hasOp(layer.node.type)) continue;
    const def = getOpDefinition(layer.node.type);
    for (const spec of def.params) {
      // Only what the wire contract admits is offered: a steered value must survive the next follow-up or repair.
      const bounds = contractParamBounds(layer.node.type, spec);
      if (!bounds) continue;
      const raw = layer.node.params[spec.name] ?? spec.defaultValue;
      out.push(Object.freeze({
        kind: 'adjust-param' as const,
        section,
        layerId: layer.id,
        opType: layer.node.type,
        paramName: spec.name,
        label: spec.label,
        paramKind: spec.kind,
        value: cloneParamValue(raw),
        defaultValue: cloneParamValue(spec.defaultValue),
        ...(spec.kind === 'slider' || spec.kind === 'angle'
          ? { min: bounds.min, max: bounds.max, step: spec.step, ...(spec.suffix ? { suffix: spec.suffix } : {}) }
          : {}),
        ...(spec.kind === 'choice' ? { options: Object.freeze((bounds.options ?? spec.options).map(option => Object.freeze({ ...option }))) } : {}),
      }));
    }
    out.push(Object.freeze({
      kind: 'adjust-opacity' as const,
      section,
      layerId: layer.id,
      opType: layer.node.type,
      label: 'Strength',
      value: layer.node.opacity ?? 1,
      defaultValue: 1,
      min: 0 as const,
      max: 1 as const,
      step: 0.01 as const,
    }));
  }
}

/**
 * Introspects every zero-token steerable control in a `LayerProgram` against the editor's op registry.
 * Placed graphics (`mark`, or `contain` with a box) get size, position and finish controls; a box-less
 * mark shows its position only when `context.assetPlacements` reports the placement its draft used.
 */
export function listSteerableControls(program: LayerProgram, context?: ProgramSteerContext): readonly SteerableProgramControl[] {
  const placements = context?.assetPlacements;
  const controls: SteerableProgramControl[] = [];
  collectLayerControls(program.pre, 'pre', controls, placements);
  if (program.reframe?.kind === 'frame' && !program.reframe.expand) {
    controls.push(Object.freeze({
      kind: 'reframe-margin' as const,
      label: 'Margin',
      value: program.reframe.margin ?? 0.075,
      defaultValue: 0.075,
      min: 0 as const,
      max: 0.45 as const,
      step: 0.005 as const,
    }));
  } else if (program.reframe?.kind === 'straighten') {
    controls.push(Object.freeze({
      kind: 'reframe-rotation' as const,
      label: 'Angle',
      value: program.reframe.rotationDegrees ?? 0,
      defaultValue: 0,
      min: -GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES,
      max: GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES,
      step: 0.1 as const,
      suffix: '°' as const,
    }));
  }
  collectLayerControls(program.post, 'post', controls, placements);
  return Object.freeze(controls);
}

function clampNumberInt(value: number, min: number, max: number): number {
  return Math.round(clampNumber(value, min, max));
}

/** Places a `width × height` box centred at `(cx, cy)`, shifting it inside and clamping it to the `0..10000` grid. */
function placeAssetBox(cx: number, cy: number, width: number, height: number): NormRect {
  const w = clampNumberInt(width, ASSET_BOX_MIN_SPAN, ASSET_BOX_GRID);
  const h = clampNumberInt(height, ASSET_BOX_MIN_SPAN, ASSET_BOX_GRID);
  const left = clampNumberInt(cx - w / 2, 0, ASSET_BOX_GRID - w);
  const top = clampNumberInt(cy - h / 2, 0, ASSET_BOX_GRID - h);
  return Object.freeze({ left, top, right: left + w, bottom: top + h });
}

function steeredAssetBox(base: NormRect, edit: Exclude<AssetSteerEdit, { kind: 'asset-finish' }>): NormRect | null {
  const baseW = base.right - base.left;
  const baseH = base.bottom - base.top;
  const cx = (base.left + base.right) / 2;
  const cy = (base.top + base.bottom) / 2;
  if (edit.kind === 'asset-scale') {
    if (!Number.isFinite(edit.width) || edit.width < Math.min(ASSET_SCALE_MIN, baseW / ASSET_BOX_GRID) || edit.width > ASSET_SCALE_MAX) return null;
    // Keep the placement's aspect: the widest box is the one whose taller side still fits the frame.
    const maxW = Math.min(ASSET_BOX_GRID, ASSET_BOX_GRID * baseW / baseH);
    const w = Math.min(edit.width * ASSET_BOX_GRID, maxW);
    return placeAssetBox(cx, cy, w, baseH * w / baseW);
  }
  if (edit.kind === 'asset-offset-x') {
    if (!Number.isFinite(edit.centerX) || edit.centerX < 0 || edit.centerX > 1) return null;
    return placeAssetBox(edit.centerX * ASSET_BOX_GRID, cy, baseW, baseH);
  }
  if (!Number.isFinite(edit.centerY) || edit.centerY < 0 || edit.centerY > 1) return null;
  return placeAssetBox(cx, edit.centerY * ASSET_BOX_GRID, baseW, baseH);
}

function steerAssetLayer(program: LayerProgram, edit: AssetSteerEdit, context?: ProgramSteerContext): LayerProgram | null {
  const section = program.pre.some(layer => layer.id === edit.layerId) ? 'pre' as const
    : program.post.some(layer => layer.id === edit.layerId) ? 'post' as const : null;
  if (!section) return null;
  const layers = program[section];
  const index = layers.findIndex(layer => layer.id === edit.layerId);
  const layer = layers[index]!;
  const source = steerableAssetSource(layer);
  if (!source || layer.kind !== 'patch') return null;
  let nextSource: SteerableAssetSource;
  if (edit.kind === 'asset-finish') {
    if (edit.finish !== 'print' && edit.finish !== 'decal') return null;
    nextSource = Object.freeze({ ...source, finish: edit.finish });
  } else {
    if (!assetGeometrySteerable(source)) return null;
    // A box-less mark starts from the placement its draft actually used; without that report there is nothing to move.
    const base = source.box ?? context?.assetPlacements?.[layer.id];
    if (!validNormRect(base)) return null;
    const box = steeredAssetBox(base, edit);
    if (!box) return null;
    nextSource = Object.freeze({ ...source, box });
  }
  const nextLayers = layers.slice();
  nextLayers[index] = Object.freeze({ ...layer, source: nextSource });
  return Object.freeze({ ...program, steerEpoch: program.steerEpoch + 1, [section]: Object.freeze(nextLayers) });
}

/** Reads the placement rect each placed-asset layer used from an execution's retained patches. */
export function collectExecutedAssetPlacements(
  patches: readonly Readonly<{ layerId: string; nativeReplay?: LayerEdgeReplay }>[],
): AssetPlacementMap {
  const out: Record<string, NormRect> = {};
  for (const patch of patches) {
    const replay = patch.nativeReplay;
    if ((replay?.kind === 'surface-asset' || replay?.kind === 'flat-asset') && validNormRect(replay.placedBox)) {
      out[patch.layerId] = Object.freeze({ ...replay.placedBox });
    }
  }
  return Object.freeze(out);
}

/**
 * True when a placement lands where the person put the box: at least half of the placed graphic lies inside it.
 * The obstacle fitter may nudge or shrink a graphic near the box, but a steer that it moved elsewhere is refused.
 */
export function assetPlacementHonoursBox(requested: NormRect, placed: NormRect | null | undefined): boolean {
  if (!validNormRect(placed) || !validNormRect(requested)) return false;
  const iw = Math.min(requested.right, placed.right) - Math.max(requested.left, placed.left);
  const ih = Math.min(requested.bottom, placed.bottom) - Math.max(requested.top, placed.top);
  if (iw <= 0 || ih <= 0) return false;
  return iw * ih >= 0.5 * (placed.right - placed.left) * (placed.bottom - placed.top);
}

/** The requested box of the asset layer an edit steered, read from the steered program. */
export function steeredAssetBoxOf(program: LayerProgram, layerId: string): NormRect | null {
  const layer = [...program.pre, ...program.post].find(entry => entry.id === layerId);
  const source = layer ? steerableAssetSource(layer) : null;
  return source?.box ?? null;
}

function updateAdjustLayer(
  layers: readonly Layer[],
  layerId: string,
  updater: (node: AdjustmentNodeValue) => AdjustmentNodeValue | null,
): { readonly found: boolean; readonly layers: readonly Layer[] } {
  const index = layers.findIndex(layer => layer.id === layerId);
  if (index === -1) return { found: false, layers };
  const target = layers[index]!;
  if (target.kind !== 'adjust') return { found: false, layers };
  const nextNode = updater(target.node);
  if (!nextNode) return { found: false, layers };
  const nextLayers = layers.slice();
  nextLayers[index] = Object.freeze({ ...target, node: nextNode });
  return { found: true, layers: Object.freeze(nextLayers) };
}

/**
 * Applies one parametric slider edit to `program` without calling any model, returning an
 * immutable program with `steerEpoch + 1` or `null` when the edit is invalid or unknown.
 * Upstream layers before the edited layer remain structurally identical and hit cache on replay.
 * A placed-graphic edit rewrites only that layer's `source.box` (clamped to `0..10000`) or `source.finish`.
 */
export function steerProgramParam(
  program: LayerProgram,
  edit: ProgramParameterSteerEdit,
  context?: ProgramSteerContext,
): LayerProgram | null {
  if (isAssetSteerEdit(edit)) return steerAssetLayer(program, edit, context);
  if (edit.kind === 'reframe-margin') {
    if (program.reframe?.kind !== 'frame' || program.reframe.expand || !Number.isFinite(edit.margin) || edit.margin < 0 || edit.margin > 0.45) {
      return null;
    }
    const nextReframe: ReframeSpec = Object.freeze({
      ...program.reframe,
      margin: edit.margin,
      marginPixels: null,
    });
    return Object.freeze({ ...program, steerEpoch: program.steerEpoch + 1, reframe: nextReframe });
  }

  if (edit.kind === 'reframe-rotation') {
    if (program.reframe?.kind !== 'straighten' || !Number.isFinite(edit.rotationDegrees) || edit.rotationDegrees < -GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES || edit.rotationDegrees > GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES) {
      return null;
    }
    const nextReframe: ReframeSpec = Object.freeze({
      ...program.reframe,
      rotationDegrees: edit.rotationDegrees,
    });
    return Object.freeze({ ...program, steerEpoch: program.steerEpoch + 1, reframe: nextReframe });
  }

  const updater = (node: AdjustmentNodeValue): AdjustmentNodeValue | null => {
    if (!hasOp(node.type)) return null;
    if (edit.kind === 'adjust-opacity') {
      if (!Number.isFinite(edit.opacity) || edit.opacity < 0 || edit.opacity > 1) return null;
      return Object.freeze({ ...node, opacity: edit.opacity });
    }
    const def = getOpDefinition(node.type);
    const spec = def.params.find(item => item.name === edit.paramName);
    if (!spec) return null;
    const validated = validateParamValue(node.type, spec, edit.value);
    if (validated === null) return null;
    return Object.freeze({
      ...node,
      params: Object.freeze({ ...node.params, [edit.paramName]: validated }),
    });
  };

  const preResult = updateAdjustLayer(program.pre, edit.layerId, updater);
  if (preResult.found) {
    return Object.freeze({ ...program, steerEpoch: program.steerEpoch + 1, pre: preResult.layers });
  }
  const postResult = updateAdjustLayer(program.post, edit.layerId, updater);
  if (postResult.found) {
    return Object.freeze({ ...program, steerEpoch: program.steerEpoch + 1, post: postResult.layers });
  }
  return null;
}

function scaleAdjustmentNode(node: AdjustmentNodeValue, factor: number): AdjustmentNodeValue {
  if (!hasOp(node.type)) return node;
  const def = getOpDefinition(node.type);
  const nextParams: Record<string, AdjustmentParamValue> = { ...node.params };
  let scaledAnySlider = false;

  for (const spec of def.params) {
    if (spec.kind !== 'slider' && spec.kind !== 'angle') continue;
    const current = node.params[spec.name];
    if (current === undefined) continue;
    // Scale inside the contract's range; a parameter the contract does not admit keeps the registry's clamp.
    const bounds = contractParamBounds(node.type, spec) ?? { min: spec.min, max: spec.max, integer: false, options: null };
    if (Array.isArray(spec.defaultValue) && Array.isArray(current)) {
      const defaults = spec.defaultValue;
      const scaled = current.map((val, idx) => {
        const base = defaults[idx] ?? 0;
        const next = base + (val - base) * factor;
        return clampToBounds(next, bounds);
      });
      nextParams[spec.name] = scaled;
      if (current.some((val, idx) => val !== defaults[idx])) scaledAnySlider = true;
    } else if (typeof spec.defaultValue === 'number' && typeof current === 'number') {
      nextParams[spec.name] = clampToBounds(spec.defaultValue + (current - spec.defaultValue) * factor, bounds);
      if (current !== spec.defaultValue) scaledAnySlider = true;
    }
  }

  const nextOpacity = scaledAnySlider
    ? node.opacity
    : clampNumber((node.opacity ?? 1) * factor, 0, 1);

  return Object.freeze({
    ...node,
    params: Object.freeze(nextParams),
    ...(nextOpacity !== undefined ? { opacity: nextOpacity } : {}),
  });
}

/**
 * Scales numeric slider parameters of one or all `adjust` layers relative to `baseProgram`'s
 * neutral defaults so dragging a strength slider back and forth never compounds rounding drift.
 */
export function steerProgramStrengthFromBase(
  baseProgram: LayerProgram,
  currentEpoch: number,
  factor: number,
  layerId?: string,
): LayerProgram | null {
  if (!Number.isFinite(factor) || factor < 0 || factor > 3 || !Number.isSafeInteger(currentEpoch) || currentEpoch < 0) {
    return null;
  }
  let matched = false;
  const mapLayers = (layers: readonly Layer[]): readonly Layer[] =>
    Object.freeze(layers.map(layer => {
      if (layer.kind !== 'adjust') return layer;
      if (layerId !== undefined && layer.id !== layerId) return layer;
      matched = true;
      return Object.freeze({ ...layer, node: scaleAdjustmentNode(layer.node, factor) });
    }));

  const pre = mapLayers(baseProgram.pre);
  const post = mapLayers(baseProgram.post);
  if (!matched) return null;
  return Object.freeze({
    ...baseProgram,
    steerEpoch: currentEpoch + 1,
    pre,
    post,
  });
}

/** Convenience wrapper scaling directly from the current program when no separate drag base is held. */
export function steerProgramStrength(
  program: LayerProgram,
  factor: number,
  layerId?: string,
): LayerProgram | null {
  return steerProgramStrengthFromBase(program, program.steerEpoch, factor, layerId);
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalStringify(record[key])}`).join(',')}}`;
}

/** Computes the minimal structural diff between two `LayerProgram` versions for cache-preserving replay. */
export function diffLayerPrograms(before: LayerProgram, after: LayerProgram): LayerProgramDiff {
  const changedLayerIds: string[] = [];
  let earliestStage: LayerProgramDiff['earliestStage'] = 'none';
  let earliestLayerIndex = -1;

  const maxPre = Math.max(before.pre.length, after.pre.length);
  for (let i = 0; i < maxPre; i += 1) {
    const a = before.pre[i];
    const b = after.pre[i];
    if (!a || !b || canonicalStringify(a) !== canonicalStringify(b)) {
      if (earliestStage === 'none') {
        earliestStage = 'pre';
        earliestLayerIndex = i;
      }
      if (b) changedLayerIds.push(b.id);
      else if (a) changedLayerIds.push(a.id);
    }
  }

  const reframeChanged = canonicalStringify(before.reframe) !== canonicalStringify(after.reframe);
  if (reframeChanged && earliestStage === 'none') {
    earliestStage = 'reframe';
    earliestLayerIndex = 0;
  }

  const maxPost = Math.max(before.post.length, after.post.length);
  for (let i = 0; i < maxPost; i += 1) {
    const a = before.post[i];
    const b = after.post[i];
    if (!a || !b || canonicalStringify(a) !== canonicalStringify(b)) {
      if (earliestStage === 'none') {
        earliestStage = 'post';
        earliestLayerIndex = i;
      }
      if (b) changedLayerIds.push(b.id);
      else if (a) changedLayerIds.push(a.id);
    }
  }

  return Object.freeze({
    earliestStage,
    earliestLayerIndex,
    changedLayerIds: Object.freeze(changedLayerIds),
    reframeChanged,
    steerEpochDelta: after.steerEpoch - before.steerEpoch,
  });
}
