import { describe, expect, it } from 'vitest';
import { createAdjustmentNode, getOpDefinition, type ParamSpec } from '@/engine/ops/registry';
import type { AdjustmentParamValue } from '@/model/AdjustmentNode';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import {
  LAYER_PROGRAM_ADJUST_PARAM_RULES,
  LAYER_PROGRAM_PARSED_ADJUST_OPS,
  parseLayerProgram,
  type LayerProgramAdjustOp,
} from './layerProgramContract';
import type { AdjustmentNodeValue, Raster } from './layerProgramTypes';

/*
 * Parity sweep: planner contract vs editor registry vs the CPU draft, for every adjust op the contract parses.
 *
 * Leg 1 (bounds) compares each contract rule with the registry param of the same name.
 * Leg 2 (response) builds every node through `parseLayerProgram`, renders it with `applyAdjustmentNodeToRaster`
 * and changes one parameter at a time with every sibling held at a non-neutral mid-range value.
 *
 * The generated rows must equal KNOWN_GAPS exactly: a new gap fails with its row, and a fixed gap fails until its
 * row is deleted. Any lane editing LAYER_PROGRAM_ADJUST_PARAM_RULES or the compiled adjust parsers in
 * layerProgramContract.ts, adjust params in src/engine/ops/registry.ts, or parameter reads in
 * layerProgramAdjustments.ts runs this file by path.
 */

type Rule =
  | Readonly<{ kind: 'number' | 'integer'; min: number; max: number }>
  | Readonly<{ kind: 'choice'; values: readonly string[] }>
  | Readonly<{ kind: 'boolean' }>;


interface KnownGap {
  readonly row: string;
  readonly cause: string;
  readonly at: string;
}

/** One entry per generated row: `<op>.<param> <kind>`, its cause and the line that causes it. */
const KNOWN_GAPS: readonly KnownGap[] = [
  // Leg 1: bounds.
  { row: 'clarity.radius range', cause: 'contract caps radius at 64; the registry slider runs to 100', at: 'src/lib/automation/generalImage/layerProgramContract.ts:217' },
  { row: 'vignette.roundness range', cause: 'contract admits -1..1; the registry roundness is 0..1', at: 'src/lib/automation/generalImage/layerProgramContract.ts:236' },
  { row: 'vignette.feather range', cause: 'contract admits feather 0; the registry minimum is 0.01', at: 'src/lib/automation/generalImage/layerProgramContract.ts:237' },
  { row: 'vignette.centerX registry-only', cause: 'registry centre X the contract does not admit (the CPU reads it at layerProgramAdjustments.ts:455)', at: 'src/engine/ops/registry.ts:452' },
  { row: 'vignette.centerY registry-only', cause: 'registry centre Y the contract does not admit (the CPU reads it at layerProgramAdjustments.ts:456)', at: 'src/engine/ops/registry.ts:453' },
  { row: 'vignette.radiusX registry-only', cause: 'registry horizontal radius the contract does not admit (the CPU reads it at layerProgramAdjustments.ts:457)', at: 'src/engine/ops/registry.ts:454' },
  { row: 'vignette.radiusY registry-only', cause: 'registry vertical radius the contract does not admit (the CPU reads it at layerProgramAdjustments.ts:458)', at: 'src/engine/ops/registry.ts:455' },
  // Leg 2: CPU draft response.
  { row: 'shadows-highlights.radius ignored', cause: 'the CPU shadows-highlights case reads shadows and highlights only, never radius', at: 'src/lib/automation/generalImage/layerProgramAdjustments.ts:548' },
  { row: 'hue-saturation.overlap ignored', cause: 'the CPU hue-saturation case uses hard sectors and never reads overlap', at: 'src/lib/automation/generalImage/layerProgramAdjustments.ts:562' },
  { row: 'vignette.roundness ignored', cause: 'the CPU vignette reads midpoint, feather, centre and radii, never roundness', at: 'src/lib/automation/generalImage/layerProgramAdjustments.ts:752' },
];

// ---------------------------------------------------------------------------------------------------------------
// Stated exemption table: compiled ops.
//
// levels, hue-saturation and color-balance take flat planner scalars that the parser compiles into the editor's
// own params (`isCompiledAdjustParams`: levels has `levels`, hue-saturation has an array `hue`, color-balance has
// `cyanRed`). Flat scalars map onto the registry params named here and are not bounds-compared (a flat scalar is
// one cell of a registry array or map). Compiled params the parser keeps (`space`, `overlap`,
// `preserveLuminosity`) are contract params: bounds-compared against the registry, probed through the parser at
// their bounds, and swept through the compiled form.
// ---------------------------------------------------------------------------------------------------------------
type CompiledOp = 'levels' | 'hue-saturation' | 'color-balance';

const COMPILED: Readonly<Record<CompiledOp, {
  readonly flat: Readonly<Record<string, readonly string[]>>;
  readonly compiled: Readonly<Record<string, Rule>>;
  readonly base: Readonly<Record<string, AdjustmentParamValue>>;
}>> = {
  levels: {
    flat: { blackPoint: ['levels'], midtone: ['levels'], whitePoint: ['levels'] },
    compiled: { space: { kind: 'choice', values: ['perceptual', 'linear'] } },
    base: {
      levels: Object.fromEntries(['value', 'red', 'green', 'blue', 'alpha'].map((channel, i) => [channel, {
        lowInput: 0.05 + i * 0.01, highInput: 0.9 - i * 0.02, gamma: 1.3 + i * 0.1, lowOutput: 0.02, highOutput: 0.97,
        clampInput: false, clampOutput: false,
      }])) as unknown as AdjustmentParamValue,
      space: 'perceptual',
    },
  },
  'hue-saturation': {
    flat: { range: ['hue', 'saturation', 'lightness'], hue: ['hue'], saturation: ['saturation'], lightness: ['lightness'] },
    compiled: { overlap: { kind: 'number', min: 0, max: 1 } },
    base: {
      hue: [0.1, 0.2, -0.2, 0.15, -0.1, 0.25, -0.3],
      saturation: [0.2, -0.3, 0.4, -0.2, 0.3, -0.4, 0.25],
      lightness: [-0.1, 0.2, -0.25, 0.15, -0.2, 0.1, 0.3],
      overlap: 0.5,
    },
  },
  'color-balance': {
    flat: {
      shadowsTemp: ['cyanRed', 'yellowBlue'], midtonesTemp: ['cyanRed', 'yellowBlue'], highlightsTemp: ['cyanRed', 'yellowBlue'],
      shadowsTint: ['magentaGreen'], midtonesTint: ['magentaGreen'], highlightsTint: ['magentaGreen'],
    },
    compiled: { preserveLuminosity: { kind: 'boolean' } },
    base: {
      cyanRed: [0.3, -0.2, 0.25], magentaGreen: [-0.25, 0.3, -0.2], yellowBlue: [0.2, 0.35, -0.3], preserveLuminosity: true,
    },
  },
};

const isCompiled = (op: string): op is CompiledOp => Object.hasOwn(COMPILED, op);

/** Flat siblings: every contract param of every op at a non-neutral mid-range value (never the registry default). */
const FLAT_BASE: Readonly<Record<LayerProgramAdjustOp, Readonly<Record<string, string | number>>>> = {
  exposure: { exposure: 0.6, blackLevel: 0.04 },
  'brightness-contrast': { brightness: 0.3, contrast: 0.25 },
  'shadows-highlights': { shadows: 0.5, highlights: -0.5, radius: 30 },
  'color-temperature': { temperature: 0.3, tint: -0.2 },
  vibrance: { vibrance: 0.4, saturation: -0.2 },
  levels: { blackPoint: 0.1, midtone: 1.6, whitePoint: 0.85 },
  'hue-saturation': { range: 'yellows', hue: 0.2, saturation: 0.35, lightness: -0.2 },
  'color-balance': {
    shadowsTemp: 0.3, shadowsTint: -0.25, midtonesTemp: -0.2, midtonesTint: 0.3, highlightsTemp: 0.25, highlightsTint: -0.2,
  },
  clarity: { amount: 0.5, radius: 12 },
  sharpen: { stdDev: 1.5, scale: 1.2, threshold: 0.02 },
  'unsharp-mask': { stdDev: 4, scale: 2, threshold: 0.02 },
  'gaussian-blur': { stdDevX: 4, stdDevY: 6 },
  vignette: { amount: -0.6, midpoint: 0.35, roundness: 0.3, feather: 0.5 },
  'black-white': { red: 0.9, yellow: -0.3, green: 1.4, cyan: 0.1, blue: 1.1, magenta: -0.5 },
  desaturate: { mode: 'lightness' },
  sepia: { amount: 0.6 },
  posterize: { levels: 5 },
  threshold: { low: 0.3, high: 0.8 },
  'invert-perceptual': {},
};

/** Siblings for registry-only params swept on a `createAdjustmentNode` node (all non-default). */
const REGISTRY_ONLY_BASE: Readonly<Partial<Record<LayerProgramAdjustOp, Readonly<Record<string, number>>>>> = {
  vignette: { centerX: 0.42, centerY: 0.58, radiusX: 0.8, radiusY: 1.3 },
};

/**
 * Positive controls: a param the CPU demonstrably reads, which must move the output under this harness.
 * `opacity` is the node opacity (layerProgramAdjustments.ts:333) for the one op without params.
 */
const CONTROLS: Readonly<Record<LayerProgramAdjustOp, { readonly param: string; readonly at: string }>> = {
  exposure: { param: 'exposure', at: 'layerProgramAdjustments.ts:415' },
  'brightness-contrast': { param: 'brightness', at: 'layerProgramAdjustments.ts:423' },
  'shadows-highlights': { param: 'shadows', at: 'layerProgramAdjustments.ts:429' },
  'color-temperature': { param: 'temperature', at: 'layerProgramAdjustments.ts:425' },
  vibrance: { param: 'vibrance', at: 'layerProgramAdjustments.ts:427' },
  levels: { param: 'whitePoint', at: 'layerProgramAdjustments.ts:460' },
  'hue-saturation': { param: 'saturation', at: 'layerProgramAdjustments.ts:432' },
  'color-balance': { param: 'midtonesTemp', at: 'layerProgramAdjustments.ts:434' },
  clarity: { param: 'amount', at: 'layerProgramAdjustments.ts:364' },
  sharpen: { param: 'scale', at: 'layerProgramAdjustments.ts:363' },
  'unsharp-mask': { param: 'scale', at: 'layerProgramAdjustments.ts:363' },
  'gaussian-blur': { param: 'stdDevX', at: 'layerProgramAdjustments.ts:354' },
  vignette: { param: 'amount', at: 'layerProgramAdjustments.ts:757' },
  'black-white': { param: 'red', at: 'layerProgramAdjustments.ts:444' },
  desaturate: { param: 'mode', at: 'layerProgramAdjustments.ts:439' },
  sepia: { param: 'amount', at: 'layerProgramAdjustments.ts:438' },
  posterize: { param: 'levels', at: 'layerProgramAdjustments.ts:442' },
  threshold: { param: 'low', at: 'layerProgramAdjustments.ts:440' },
  'invert-perceptual': { param: 'opacity', at: 'layerProgramAdjustments.ts:333' },
};

/** Spatial params (radii in pixels): `saturated` is not computed for them, the raster is smaller than the range. */
const SPATIAL = new Set([
  'shadows-highlights.radius', 'clarity.radius', 'sharpen.stdDev', 'unsharp-mask.stdDev', 'gaussian-blur.stdDevX',
  'gaussian-blur.stdDevY',
]);

// ---------------------------------------------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------------------------------------------

/** Stated cap: 128 x 128. Spatial radii in the contract reach 1500 px, so spatial params get `ignored` rows only. */
const SIZE = 128;

function hsvToRgb8(h: number, s: number, v: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1)];
}

/** Seeded hue ramp (x) by value ramp (y) with an 8 px saturation checker, hashed noise, a dot patch and soft alpha. */
function sweepRaster(): Raster {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const p = (y * SIZE + x) * 4;
      const checker = ((x >> 3) + (y >> 3)) % 2 === 0;
      const [r, g, b] = hsvToRgb8((x / SIZE) * 360, checker ? 0.85 : 0.2, 0.04 + 0.96 * (y / (SIZE - 1)));
      const noise = (((x * 73856093) ^ (y * 19349663)) >>> 0) % 9 - 4;
      data[p] = Math.max(0, Math.min(255, r + noise));
      data[p + 1] = Math.max(0, Math.min(255, g - noise));
      data[p + 2] = Math.max(0, Math.min(255, b + noise));
      if (x >= 48 && x < 80 && y >= 16 && y < 32) {
        // A black patch with isolated near-white dots (240): detail above 0.75 that sharpening does not clamp away.
        data.fill(x % 4 === 1 && y % 4 === 1 ? 240 : 0, p, p + 3);
      }
      data[p + 3] = x >= 96 && y >= 96 ? 128 : (x < 4 && y < 4 ? 0 : 255);
    }
  }
  return { width: SIZE, height: SIZE, data };
}

/** Partial matte: full on the left, a ramp on the right, a hole near the top. */
function sweepMatte(): Uint8Array {
  const matte = new Uint8Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      matte[y * SIZE + x] = x >= 40 && x < 48 && y < 8 ? 0 : x < 80 ? 255 : Math.round(255 - (x - 80) * 4);
    }
  }
  return matte;
}

const SOURCE = sweepRaster();
const MATTE = sweepMatte();
const ROI = { x: 0, y: 0, width: SIZE, height: SIZE };

function render(node: AdjustmentNodeValue): Uint8Array {
  return applyAdjustmentNodeToRaster(SOURCE, ROI, MATTE, node).data;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

/** Builds one adjust node through the production parser; null when the parser rejects it. */
function parseNode(type: string, params: Record<string, unknown>, opacity?: number): AdjustmentNodeValue | null {
  const program = parseLayerProgram({
    programId: 'sweep', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [],
    pre: [{
      id: 'a-sweep', kind: 'adjust', where: { part: 'whole-photo' },
      node: { type, params, ...(opacity === undefined ? {} : { opacity }) },
    }],
  });
  const layer = program?.pre[0];
  return layer?.kind === 'adjust' ? layer.node : null;
}

function mustParse(type: string, params: Record<string, unknown>, opacity?: number): AdjustmentNodeValue {
  const node = parseNode(type, params, opacity);
  if (!node) throw new Error(`harness: parser rejected ${type} ${JSON.stringify(params)} (opacity ${String(opacity)})`);
  return node;
}

function samples(rule: Rule): { values: readonly unknown[]; numeric: boolean } {
  if (rule.kind === 'choice') return { values: rule.values, numeric: false };
  if (rule.kind === 'boolean') return { values: [false, true], numeric: false };
  const at = (f: number) => {
    const v = rule.min + f * (rule.max - rule.min);
    return rule.kind === 'integer' ? Math.round(v) : v;
  };
  // Order: 0%, 25%, 75%, 100%.
  return { values: [at(0), at(0.25), at(0.75), at(1)], numeric: true };
}

function registryRule(spec: ParamSpec): Rule | null {
  if (spec.kind === 'slider' || spec.kind === 'angle') {
    return spec.step === 1 && Number.isInteger(spec.min) && Number.isInteger(spec.max) && Number.isInteger(spec.defaultValue)
      ? { kind: 'integer', min: spec.min, max: spec.max }
      : { kind: 'number', min: spec.min, max: spec.max };
  }
  if (spec.kind === 'choice') return { kind: 'choice', values: spec.options.map(o => o.value) };
  if (spec.kind === 'checkbox') return { kind: 'boolean' };
  return null;
}

/** Contract `number` admits a registry integer slider too: the editor stores a number either way. */
function ruleDiff(contract: Rule, registry: Rule | null): string | null {
  if (!registry) return 'registry param has no scalar kind';
  if (contract.kind === 'choice' || registry.kind === 'choice') {
    if (contract.kind !== registry.kind) return `kind ${contract.kind} vs ${registry.kind}`;
    const a = [...(contract as { values: readonly string[] }).values].sort();
    const b = [...(registry as { values: readonly string[] }).values].sort();
    return JSON.stringify(a) === JSON.stringify(b) ? null : `values ${a.join('|')} vs ${b.join('|')}`;
  }
  if (contract.kind === 'boolean' || registry.kind === 'boolean') {
    return contract.kind === registry.kind ? null : `kind ${contract.kind} vs ${registry.kind}`;
  }
  if (contract.kind === 'integer' && registry.kind !== 'integer') return `kind integer vs ${registry.kind}`;
  return contract.min === registry.min && contract.max === registry.max
    ? null : `contract ${contract.min}..${contract.max} vs registry ${registry.min}..${registry.max}`;
}

interface Sweep {
  readonly op: LayerProgramAdjustOp;
  readonly param: string;
  readonly rule: Rule;
  readonly build: (value: unknown) => AdjustmentNodeValue;
}

interface Row {
  readonly row: string;
  readonly detail: string;
}

function sweepsFor(op: LayerProgramAdjustOp): Sweep[] {
  const sweeps: Sweep[] = [];
  const flatRules = LAYER_PROGRAM_ADJUST_PARAM_RULES[op] as Readonly<Record<string, Rule>>;
  for (const [param, rule] of Object.entries(flatRules)) {
    sweeps.push({ op, param, rule, build: value => mustParse(op, { ...FLAT_BASE[op], [param]: value }) });
  }
  if (isCompiled(op)) {
    for (const [param, rule] of Object.entries(COMPILED[op].compiled)) {
      sweeps.push({ op, param, rule, build: value => mustParse(op, { ...COMPILED[op].base, [param]: value }) });
    }
  }
  if (op === 'invert-perceptual') {
    sweeps.push({ op, param: 'opacity', rule: { kind: 'number', min: 0, max: 1 }, build: value => mustParse(op, {}, value as number) });
  }
  return sweeps;
}

function registryOnlyParams(op: LayerProgramAdjustOp): string[] {
  const contract = new Set(Object.keys(LAYER_PROGRAM_ADJUST_PARAM_RULES[op]));
  const covered = isCompiled(op)
    ? new Set([...Object.values(COMPILED[op].flat).flat(), ...Object.keys(COMPILED[op].compiled)])
    : contract;
  return getOpDefinition(op).params.map(spec => spec.name).filter(name => !covered.has(name));
}

function registrySweep(op: LayerProgramAdjustOp, param: string, rule: Rule): Sweep {
  const siblings = REGISTRY_ONLY_BASE[op];
  if (!siblings || !registryOnlyParams(op).every(name => Object.hasOwn(siblings, name))) {
    throw new Error(`harness: REGISTRY_ONLY_BASE must give ${op} a non-default value for every registry-only param`);
  }
  return {
    op, param, rule,
    build: value => {
      const node = createAdjustmentNode(op);
      return { type: op, params: { ...node.params, ...FLAT_BASE[op], ...siblings, [param]: value as AdjustmentParamValue } };
    },
  };
}

function boundsRows(): Row[] {
  const rows: Row[] = [];
  for (const op of LAYER_PROGRAM_PARSED_ADJUST_OPS) {
    const registry = new Map(getOpDefinition(op).params.map(spec => [spec.name, spec]));
    const contract: Array<[string, Rule]> = isCompiled(op)
      ? Object.entries(COMPILED[op].compiled)
      : Object.entries(LAYER_PROGRAM_ADJUST_PARAM_RULES[op] as Readonly<Record<string, Rule>>);
    if (isCompiled(op)) {
      for (const [flat, targets] of Object.entries(COMPILED[op].flat)) {
        if (!Object.hasOwn(LAYER_PROGRAM_ADJUST_PARAM_RULES[op], flat)) throw new Error(`harness: ${op}.${flat} is not a contract param`);
        for (const target of targets) if (!registry.has(target)) throw new Error(`harness: ${op}.${flat} maps to missing ${target}`);
      }
      const flatKeys = Object.keys(COMPILED[op].flat).sort();
      if (JSON.stringify(flatKeys) !== JSON.stringify(Object.keys(LAYER_PROGRAM_ADJUST_PARAM_RULES[op]).sort())) {
        throw new Error(`harness: ${op} exemption table does not cover every flat contract param`);
      }
    }
    for (const [param, rule] of contract) {
      const spec = registry.get(param);
      if (!spec) {
        rows.push({ row: `${op}.${param} contract-only`, detail: 'no registry param of this name' });
        continue;
      }
      const diff = ruleDiff(rule, registryRule(spec));
      if (diff) rows.push({ row: `${op}.${param} range`, detail: diff });
    }
    for (const param of registryOnlyParams(op)) {
      rows.push({ row: `${op}.${param} registry-only`, detail: 'registry param the contract does not admit' });
    }
  }
  return rows;
}

interface ResponseResult {
  readonly rows: Row[];
  readonly swept: Map<string, boolean>;
  readonly opsSwept: Set<string>;
}

function classify(sweep: Sweep, rows: Row[]): boolean {
  const key = `${sweep.op}.${sweep.param}`;
  const { values, numeric } = samples(sweep.rule);
  const nodes = values.map(value => sweep.build(value));
  const outs: Uint8Array[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    try {
      outs.push(render(nodes[i]!));
    } catch (error) {
      rows.push({ row: `${key} throws`, detail: `at ${JSON.stringify(values[i])}: ${String(error)}` });
      return false;
    }
  }
  if (!numeric) {
    const moved = outs.some(out => !same(out, outs[0]!));
    if (!moved) rows.push({ row: `${key} ignored`, detail: `identical over ${values.map(v => JSON.stringify(v)).join(', ')}` });
    return moved;
  }
  const [, q25, q75, q100] = outs;
  if (same(q25!, q75!)) {
    rows.push({ row: `${key} ignored`, detail: `identical at ${String(values[1])} and ${String(values[2])}` });
    return false;
  }
  if (!SPATIAL.has(key) && same(q75!, q100!)) {
    rows.push({ row: `${key} saturated`, detail: `identical at ${String(values[2])} and ${String(values[3])}` });
  }
  return true;
}

function responseRows(): ResponseResult {
  const rows: Row[] = [];
  const swept = new Map<string, boolean>();
  const opsSwept = new Set<string>();
  for (const op of LAYER_PROGRAM_PARSED_ADJUST_OPS) {
    const sweeps = sweepsFor(op);
    const registryOnly = registryOnlyParams(op);
    for (const param of registryOnly) {
      const rule = registryRule(getOpDefinition(op).params.find(spec => spec.name === param)!);
      if (!rule) throw new Error(`harness: registry-only ${op}.${param} has no scalar kind`);
      sweeps.push(registrySweep(op, param, rule));
    }
    for (const sweep of sweeps) swept.set(`${op}.${sweep.param}`, classify(sweep, rows));
    if (sweeps.length > 0) opsSwept.add(op);
  }
  return { rows, swept, opsSwept };
}

/** Every compiled param in the exemption table is accepted at its bounds and refused just past them. */
function probeCompiledBounds(): string[] {
  const failures: string[] = [];
  for (const op of Object.keys(COMPILED) as CompiledOp[]) {
    for (const [param, rule] of Object.entries(COMPILED[op].compiled)) {
      const accept = rule.kind === 'choice' ? rule.values : rule.kind === 'boolean' ? [true, false] : [rule.min, rule.max];
      const refuse = rule.kind === 'choice' ? ['not-a-choice'] : rule.kind === 'boolean' ? ['yes'] : [rule.min - 0.01, rule.max + 0.01];
      for (const value of accept) {
        const node = parseNode(op, { ...COMPILED[op].base, [param]: value });
        if (!node || node.params[param] !== value) failures.push(`${op}.${param}=${JSON.stringify(value)} not kept`);
      }
      for (const value of refuse) {
        if (parseNode(op, { ...COMPILED[op].base, [param]: value })) failures.push(`${op}.${param}=${JSON.stringify(value)} admitted`);
      }
    }
    // The compiled base must parse as the compiled shape, not as flat scalars.
    const node = parseNode(op, { ...COMPILED[op].base });
    if (!node || !Object.keys(COMPILED[op].base).every(key => Object.hasOwn(node.params, key))) failures.push(`${op} compiled base not kept`);
  }
  return failures;
}

// ---------------------------------------------------------------------------------------------------------------

describe('adjust parity sweep: contract vs registry vs CPU draft', () => {
  const bounds = boundsRows();
  const response = responseRows();
  const generated = [...bounds, ...response.rows];

  it('sweeps enough of the surface to mean something, and every positive control moves', () => {
    expect(response.opsSwept.size).toBeGreaterThanOrEqual(15);
    const params = [...response.swept.keys()].filter(key => !key.endsWith('.opacity'));
    expect(params.length).toBeGreaterThanOrEqual(40);
    const dead = LAYER_PROGRAM_PARSED_ADJUST_OPS.filter(op => response.swept.get(`${op}.${CONTROLS[op].param}`) !== true);
    expect(dead, 'positive controls that did not move (broken harness)').toEqual([]);
    for (const op of LAYER_PROGRAM_PARSED_ADJUST_OPS) {
      for (const [param, value] of Object.entries(FLAT_BASE[op])) {
        expect(Object.hasOwn(LAYER_PROGRAM_ADJUST_PARAM_RULES[op], param), `${op}.${param} sibling is a contract param`).toBe(true);
        const spec = getOpDefinition(op).params.find(s => s.name === param);
        if (spec) expect(value, `${op}.${param} sibling is not the registry default`).not.toEqual(spec.defaultValue);
      }
      expect(Object.keys(FLAT_BASE[op]).sort(), `${op} siblings cover every contract param`)
        .toEqual(Object.keys(LAYER_PROGRAM_ADJUST_PARAM_RULES[op]).sort());
    }
  });

  it('the compiled exemption table matches what the parser keeps', () => {
    expect(probeCompiledBounds()).toEqual([]);
  });

  it('generated gap rows equal KNOWN_GAPS exactly', () => {
    const rows = generated.map(r => r.row).sort();
    expect(new Set(rows).size, 'one row per gap').toBe(rows.length);
    for (const gap of KNOWN_GAPS) {
      expect(gap.cause.length, `${gap.row} has a cause`).toBeGreaterThan(0);
      expect(gap.at, `${gap.row} cites file:line`).toMatch(/^[\w./-]+\.ts:\d+/);
    }
    const unpinned = generated.filter(r => !KNOWN_GAPS.some(g => g.row === r.row)).map(r => `${r.row} (${r.detail})`);
    const fixed = KNOWN_GAPS.filter(g => !rows.includes(g.row)).map(g => g.row);
    expect({ unpinned, fixed }).toEqual({ unpinned: [], fixed: [] });
    expect(rows).toEqual(KNOWN_GAPS.map(g => g.row).sort());
  });
});
