/**
 * Closed, audit-only Procedure V3 import/compiler boundary.  It deliberately
 * has no binding, execution, preview, job, or provider authority.
 */
import {
  parseAgentProcedureV2,
  type AgentProcedureV2Step,
} from './agentProcedureV2';
import {
  type AgentImageInspectionMetric,
  type AgentImageInspectionRequest,
  type AgentImageInspectionScope,
} from '@/lib/automation/agent/agentImageInspection';
import { AGENT_LAYER_BLEND_MODE_IDS } from '@/lib/automation/agent/agentDocumentGraph';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Limits and Canonicalization Primitives — Closed bounds, vocabularies, materialization, and canonical JSON define admission.
//   2. Public Procedure and IR Contracts      — Roles, targets, AST nodes, budgets, instructions, and links form the V3 wire model.
//   3. Structural Parsing Helpers             — Exact records, arrays, bindings, operands, conditions, and targets share parser state.
//   4. AST Parsing and Procedure Admission    — Recursive nodes and the public parser enforce depth, cardinality, and mutation limits.
//   5. V2 Oracle and Cost Compilation         — Node lowering and source-cost accounting preserve the reviewed V2 execution oracle.
//   6. Digest and Primitive Normalization     — Digests, oracle input, templates, and links produce stable review artifacts.
//   7. Compile Entry Point                    — The public compiler binds normalized IR, budgets, costs, and digest in one result.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Limits and Canonicalization Primitives ─────────────────────────────────

export const AGENT_PROCEDURE_V3_VERSION = 'agent-procedure-v3' as const;
export const AGENT_PROCEDURE_V3_IR_VERSION =
  'agent-procedure-v3-ir-v1' as const;
export const MAX_AGENT_PROCEDURE_V3_JSON_BYTES = 262_144;
export const MAX_AGENT_PROCEDURE_V3_TRAVERSAL_NODES = 8_192;
export const MAX_AGENT_PROCEDURE_V3_TEXT = 131_072;
export const MAX_AGENT_PROCEDURE_V3_ROLES = 16;
export const MAX_AGENT_PROCEDURE_V3_TARGET_SETS = 16;
export const MAX_AGENT_PROCEDURE_V3_TARGET_SET_MEMBERS = 16;
export const MAX_AGENT_PROCEDURE_V3_AST_NODES = 64;
export const MAX_AGENT_PROCEDURE_V3_CONTROL_DEPTH = 4;
export const MAX_AGENT_PROCEDURE_V3_FOREACH_DEPTH = 1;
export const MAX_AGENT_PROCEDURE_V3_PRIMITIVES = 32;
export const MAX_AGENT_PROCEDURE_V3_WORST_CASE_EXECUTIONS = 32;
export const MAX_AGENT_PROCEDURE_V3_MUTATIONS = 16;
export const MAX_AGENT_PROCEDURE_V3_INSPECTIONS = 16;
export const MAX_AGENT_PROCEDURE_V3_ASSERTIONS = 16;
export const MAX_AGENT_PROCEDURE_V3_INSTRUCTIONS = 64;

const OWN = Object.prototype.hasOwnProperty;
const KEY = /^[a-z][a-z0-9-]{0,31}$/;
const TEXT = /^[A-Za-z0-9][A-Za-z0-9 .:_-]{0,95}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\p{Cf}\p{Cs}\p{Co}\p{Cn}]/u;
const HASH = /^[a-f0-9]{64}$/;
const LAYER_TYPES = new Set(['raster', 'text', 'group', 'adjustment']);
const SCOPES = new Set<AgentImageInspectionScope>([
  'document',
  'active-layer',
  'selection',
]);
const METRICS = new Set<AgentImageInspectionMetric>([
  'luminance-percentiles',
  'channel-means',
  'clipping',
  'contrast',
  'noise',
  'edge-sharpness',
  'alpha-coverage',
]);
const BLEND_MODES = new Set<string>(AGENT_LAYER_BLEND_MODE_IDS);
const FIELD_BY_METRIC: Readonly<
  Record<AgentImageInspectionMetric, readonly string[]>
> = Object.freeze({
  'luminance-percentiles': Object.freeze(['p01', 'p50', 'p99']),
  'channel-means': Object.freeze(['red', 'green', 'blue']),
  clipping: Object.freeze(['shadows', 'highlights']),
  contrast: Object.freeze(['p01ToP99']),
  noise: Object.freeze(['localResidual']),
  'edge-sharpness': Object.freeze(['adjacentRgbDelta']),
  'alpha-coverage': Object.freeze(['meanOpacity', 'nonTransparent']),
  // Deliberate change (ADR 0031/0033): the inspection union widened; the V3
  // METRICS grammar set is unchanged, so these rows become reachable only if
  // a future ADR admits the new metrics into procedures.
  'luminance-histogram': Object.freeze([
    'bin00', 'bin01', 'bin02', 'bin03', 'bin04', 'bin05', 'bin06', 'bin07',
    'bin08', 'bin09', 'bin10', 'bin11', 'bin12', 'bin13', 'bin14', 'bin15',
  ]),
  'zone-stats': Object.freeze([
    'shadowsMean', 'shadowsClippedLo', 'shadowsClippedHi',
    'midtonesMean', 'midtonesClippedLo', 'midtonesClippedHi',
    'highlightsMean', 'highlightsClippedLo', 'highlightsClippedHi',
  ]),
  'white-balance': Object.freeze(['redGreen', 'blueGreen']),
  saturation: Object.freeze(['meanChroma', 'p95Chroma', 'gamutClipped']),
  'selection-coverage': Object.freeze(['coverageOfBounds', 'coverageOfDocument']),
});
const IDENTITY =
  /^(?:layer|document|project|run|provider|call|action|user|account|handle|binding|local|identity)(?:[-_:].*)?$/iu;
const CONCRETE_IDENTITY =
  /(?:^|[^a-z0-9])(?:(?:layer|document|project|run|provider|call|action|user|account|handle|binding)-(?:0|[1-9][0-9]*)|(?:layer|doc|document|group|adjustment|style|selection|action|run|provider|node|call)-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?![a-z0-9])/iu;

// A legal source reaches fourteen value edges at four nested controls with a
// postcondition (root → body → if/then … → call → postcondition → assertion).
// Keep two grammar-derived edges for the enclosing root and a future closed
// leaf field; do not inherit the V2 protocol's unrelated depth-12 cap.
const V3_CANONICAL_MAX_DEPTH = MAX_AGENT_PROCEDURE_V3_CONTROL_DEPTH + 12;
const V3_CANONICAL_MAX_ITEMS = MAX_AGENT_PROCEDURE_V3_TRAVERSAL_NODES;
const V3_ENCODER = new TextEncoder();

type DataRecord = Record<string, unknown>;

/**
 * Reads untrusted input once through reflective data descriptors and returns a
 * detached, plain representation.  All parser reads are consequently local
 * data reads: a Proxy `get` trap (or an accessor) can never run after this
 * admission boundary.  Raw identities remain in `seen` so aliases/cycles are
 * rejected even though the returned graph is detached.
 */
function materializeProcedureInput(value: unknown): unknown | null {
  const seen = new WeakSet<object>();
  let items = 0;
  let textBytes = 0;
  // Count a conservative JSON-escaped UTF-8 representation without building
  // one. This stops a raw 32 MiB string before canonicalization can allocate a
  // second, escaped copy; parser-valid V3 text is far below this envelope.
  const consumeText = (text: string): boolean => {
    if (text.length > MAX_AGENT_PROCEDURE_V3_JSON_BYTES) return false;
    let bytes = 2; // JSON quotes
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      if (code <= 0x1f) bytes += 6;
      else if (code === 0x22 || code === 0x5c) bytes += 2;
      else if (code <= 0x7f) bytes += 1;
      else if (code >= 0xd800 && code <= 0xdbff) {
        const next = text.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          index += 1;
        } else bytes += 6;
      } else if (code >= 0xdc00 && code <= 0xdfff) bytes += 6;
      else if (code <= 0x7ff) bytes += 2;
      else bytes += 3;
      if (bytes > MAX_AGENT_PROCEDURE_V3_JSON_BYTES - textBytes) return false;
    }
    textBytes += bytes;
    return true;
  };
  const sameNames = (left: readonly string[], right: readonly string[]) => {
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1)
      if (left[index] !== right[index]) return false;
    return true;
  };
  const read = (input: unknown, depth: number): unknown | null => {
    if (input === null || typeof input === 'boolean') return input;
    if (typeof input === 'string') return consumeText(input) ? input : null;
    if (typeof input === 'number')
      return Number.isFinite(input) ? (Object.is(input, -0) ? 0 : input) : null;
    if (typeof input !== 'object' || depth > V3_CANONICAL_MAX_DEPTH)
      return null;
    if (++items > V3_CANONICAL_MAX_ITEMS || seen.has(input)) return null;
    seen.add(input);
    try {
      const isArray = Array.isArray(input);
      if (
        isArray
          ? Object.getPrototypeOf(input) !== Array.prototype &&
            Object.getPrototypeOf(input) !== null
          : Object.getPrototypeOf(input) !== Object.prototype
      )
        return null;
      if (Object.getOwnPropertySymbols(input).length) return null;
      const names = Object.getOwnPropertyNames(input);
      if (names.length > (isArray ? MAX_AGENT_PROCEDURE_V3_AST_NODES + 1 : 8))
        return null;
      for (let index = 0; index < names.length; index += 1)
        if (!consumeText(names[index]!)) return null;
      // A Proxy cannot be identified when it behaves exactly like data, but a
      // changing reflective view is untrusted and must fail closed.
      if (!sameNames(names, Object.getOwnPropertyNames(input))) return null;
      if (isArray) {
        const length = Object.getOwnPropertyDescriptor(input, 'length');
        if (
          !length ||
          !OWN.call(length, 'value') ||
          typeof length.value !== 'number' ||
          !Number.isSafeInteger(length.value) ||
          length.value < 0 ||
          length.value > MAX_AGENT_PROCEDURE_V3_AST_NODES ||
          names.length !== length.value + 1
        )
          return null;
        for (let index = 0; index < length.value; index += 1)
          if (names[index] !== String(index)) return null;
        if (names[length.value] !== 'length') return null;
        const output: unknown[] = [];
        Object.setPrototypeOf(output, null);
        for (let index = 0; index < length.value; index += 1) {
          const name = String(index);
          const descriptor = Object.getOwnPropertyDescriptor(input, name);
          const repeat = Object.getOwnPropertyDescriptor(input, name);
          if (
            !descriptor ||
            !repeat ||
            descriptor.enumerable !== repeat.enumerable ||
            descriptor.value !== repeat.value ||
            !descriptor.enumerable ||
            !OWN.call(descriptor, 'value') ||
            !OWN.call(repeat, 'value')
          )
            return null;
          const child = read(descriptor.value, depth + 1);
          if (child === null && descriptor.value !== null) return null;
          Object.defineProperty(output, String(index), {
            configurable: false,
            enumerable: true,
            value: child,
            writable: false,
          });
        }
        return Object.freeze(output);
      }
      const output = Object.create(null) as DataRecord;
      for (let index = 0; index < names.length; index += 1) {
        const name = names[index]!;
        const descriptor = Object.getOwnPropertyDescriptor(input, name);
        const repeat = Object.getOwnPropertyDescriptor(input, name);
        if (
          !descriptor ||
          !repeat ||
          descriptor.enumerable !== repeat.enumerable ||
          descriptor.value !== repeat.value ||
          !descriptor.enumerable ||
          !OWN.call(descriptor, 'value') ||
          !OWN.call(repeat, 'value')
        )
          return null;
        const child = read(descriptor.value, depth + 1);
        if (child === null && descriptor.value !== null) return null;
        Object.defineProperty(output, name, {
          configurable: false,
          enumerable: true,
          value: child,
          writable: false,
        });
      }
      return Object.freeze(output);
    } catch {
      return null;
    }
  };
  return read(value, 0);
}

/** Canonical V3 JSON for admitted data only; never traverses through `get`. */
function canonicalAgentProcedureV3(value: unknown): string {
  let items = 0;
  const seen = new WeakSet<object>();
  const encode = (input: unknown, depth: number): string => {
    if (depth > V3_CANONICAL_MAX_DEPTH)
      throw new RangeError('Procedure V3 exceeds maximum canonical depth.');
    if (++items > V3_CANONICAL_MAX_ITEMS)
      throw new RangeError(
        'Procedure V3 exceeds maximum canonical item count.',
      );
    if (
      input === null ||
      typeof input === 'boolean' ||
      typeof input === 'string'
    )
      return JSON.stringify(input);
    if (typeof input === 'number') {
      if (!Number.isFinite(input))
        throw new TypeError('Procedure V3 contains a non-finite number.');
      return JSON.stringify(Object.is(input, -0) ? 0 : input);
    }
    if (typeof input !== 'object')
      throw new TypeError('Procedure V3 contains an unsupported value.');
    if (seen.has(input))
      throw new TypeError('Procedure V3 contains a repeated object.');
    seen.add(input);
    const isArray = Array.isArray(input);
    if (
      isArray
        ? Object.getPrototypeOf(input) !== Array.prototype &&
          Object.getPrototypeOf(input) !== null
        : Object.getPrototypeOf(input) !== Object.prototype &&
          Object.getPrototypeOf(input) !== null
    )
      throw new TypeError('Procedure V3 is not plain data.');
    if (Object.getOwnPropertySymbols(input).length)
      throw new TypeError('Procedure V3 contains symbol keys.');
    const names = Object.getOwnPropertyNames(input);
    if (isArray) {
      const length = Object.getOwnPropertyDescriptor(input, 'length');
      if (
        !length ||
        !OWN.call(length, 'value') ||
        typeof length.value !== 'number' ||
        names.length !== length.value + 1
      )
        throw new TypeError('Procedure V3 array is not dense data.');
      let output = '[';
      for (let index = 0; index < length.value; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(
          input,
          String(index),
        );
        if (
          !descriptor ||
          !descriptor.enumerable ||
          !OWN.call(descriptor, 'value')
        )
          throw new TypeError('Procedure V3 array is not dense data.');
        if (index) output += ',';
        output += encode(descriptor.value, depth + 1);
      }
      return `${output}]`;
    }
    for (let index = 0; index < names.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(input, names[index]!);
      if (
        !descriptor ||
        !descriptor.enumerable ||
        !OWN.call(descriptor, 'value')
      )
        throw new TypeError('Procedure V3 object is not data-only.');
    }
    const keys = [...names];
    for (let index = 1; index < keys.length; index += 1) {
      const current = keys[index]!;
      let cursor = index - 1;
      while (cursor >= 0 && keys[cursor]! > current) {
        keys[cursor + 1] = keys[cursor]!;
        cursor -= 1;
      }
      keys[cursor + 1] = current;
    }
    let output = '{';
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]!;
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (!descriptor || !OWN.call(descriptor, 'value'))
        throw new TypeError(
          'Procedure V3 object changed during serialization.',
        );
      if (index) output += ',';
      output += `${JSON.stringify(key)}:${encode(descriptor.value, depth + 1)}`;
    }
    return `${output}}`;
  };
  const output = encode(value, 0);
  if (V3_ENCODER.encode(output).byteLength > MAX_AGENT_PROCEDURE_V3_JSON_BYTES)
    throw new RangeError('Procedure V3 JSON exceeds byte limit.');
  return output;
}

// ── 2. Public Procedure and IR Contracts ──────────────────────────────────────

type LayerKind = 'raster' | 'text' | 'group' | 'adjustment';
export interface AgentProcedureV3Role {
  readonly key: string;
  readonly label: string;
  readonly accepts: readonly LayerKind[];
}
export interface AgentProcedureV3TargetSet {
  readonly key: string;
  readonly label: string;
  readonly roles: readonly string[];
}
export interface AgentProcedureV3InspectionValue {
  readonly kind: 'inspection-value';
  readonly variable: string;
  readonly metric: AgentImageInspectionMetric;
  readonly field: string;
}
export interface AgentProcedureV3BasisPoints {
  readonly kind: 'basis-points';
  readonly value: number;
}
export type AgentProcedureV3Operand =
  AgentProcedureV3InspectionValue | AgentProcedureV3BasisPoints;
export interface AgentProcedureV3Comparison {
  readonly op: 'lt' | 'lte' | 'eq' | 'gte' | 'gt';
  readonly left: AgentProcedureV3Operand;
  readonly right: AgentProcedureV3Operand;
}
export type AgentProcedureV3Condition =
  | AgentProcedureV3Comparison
  | Readonly<{
      readonly op: 'all' | 'any';
      readonly conditions: readonly AgentProcedureV3Comparison[];
    }>;
export interface AgentProcedureV3InspectNode {
  readonly kind: 'inspect';
  readonly id: string;
  readonly title: string;
  readonly bind: string;
  readonly tool: 'gimpshop.inspect_image';
  readonly args: AgentImageInspectionRequest;
}
export interface AgentProcedureV3CallNode {
  readonly kind: 'call';
  readonly id: string;
  readonly title: string;
  readonly tool: 'gimpshop.set_layer_properties';
  readonly target: Readonly<
    | { readonly kind: 'role'; readonly role: string }
    | { readonly kind: 'loop-target'; readonly variable: string }
  >;
  readonly args: Readonly<{
    readonly visible?: boolean;
    readonly opacityBps?: number;
    readonly blendMode?: string;
  }>;
  readonly postcondition?: Readonly<{
    readonly id: string;
    readonly bind: string;
    readonly inspect: AgentImageInspectionRequest;
    readonly assert: AgentProcedureV3Condition;
    readonly onFailure: 'stop-for-review';
  }>;
}
export interface AgentProcedureV3IfNode {
  readonly kind: 'if';
  readonly id: string;
  readonly title: string;
  readonly when: AgentProcedureV3Condition;
  readonly then: readonly AgentProcedureV3Node[];
  readonly else: readonly AgentProcedureV3Node[];
}
export interface AgentProcedureV3ForEachNode {
  readonly kind: 'foreach';
  readonly id: string;
  readonly title: string;
  readonly targetSet: string;
  readonly as: string;
  readonly body: readonly AgentProcedureV3Node[];
}
export type AgentProcedureV3Node =
  | AgentProcedureV3InspectNode
  | AgentProcedureV3CallNode
  | AgentProcedureV3IfNode
  | AgentProcedureV3ForEachNode;
export interface AgentProcedureV3 {
  readonly version: typeof AGENT_PROCEDURE_V3_VERSION;
  readonly title: string;
  readonly policy: Readonly<{
    /** A source policy is a proposal. Workspace activation stays local. */
    readonly review:
      | 'after-every-mutation'
      | 'human-approved-checked-local-milestones';
    readonly assertionFailure: 'stop-for-review';
  }>;
  readonly roles: readonly AgentProcedureV3Role[];
  readonly targetSets: readonly AgentProcedureV3TargetSet[];
  readonly body: readonly AgentProcedureV3Node[];
}
export interface AgentProcedureV3Budget {
  readonly nodes: number;
  readonly text: number;
  readonly primitiveTemplates: number;
  readonly worstCaseExecutions: number;
  readonly mutations: number;
  readonly inspections: number;
  readonly assertions: number;
  readonly instructions: number;
}
export interface AgentProcedureV3Instruction {
  readonly kind: 'inspect' | 'call' | 'if' | 'foreach';
  readonly id: string;
  readonly iterations?: readonly string[];
  readonly thenInstructions?: readonly AgentProcedureV3Instruction[];
  readonly elseInstructions?: readonly AgentProcedureV3Instruction[];
  readonly bind?: string;
  readonly args?:
    AgentImageInspectionRequest | AgentProcedureV3CallNode['args'];
  readonly target?: AgentProcedureV3CallNode['target'];
  readonly postcondition?: AgentProcedureV3CallNode['postcondition'];
  readonly when?: AgentProcedureV3Condition;
  readonly targetSet?: string;
  readonly as?: string;
}
export interface AgentProcedureV3PrimitiveLink {
  readonly primitiveIndex: number;
  readonly templateId: string;
  readonly sourceNodeId: string;
  readonly kind: 'inspect' | 'call' | 'postcondition';
  readonly targetRole?: string;
  readonly foreachIterationRole?: string;
  readonly foreachIterationOrdinal?: number;
  readonly postconditionParentId?: string;
}
export interface AgentProcedureV3Ir {
  readonly version: typeof AGENT_PROCEDURE_V3_IR_VERSION;
  readonly sourceDigest: string;
  readonly executionDigest: string;
  readonly roles: readonly AgentProcedureV3Role[];
  /** Closed source AST retained for audit; this is not an executable program. */
  readonly procedure: AgentProcedureV3;
  readonly primitiveTemplates: readonly AgentProcedureV2Step[];
  /** One audit link per normalized primitive template, in template order. */
  readonly primitiveLinks: readonly AgentProcedureV3PrimitiveLink[];
  readonly instructions: readonly AgentProcedureV3Instruction[];
  readonly budget: AgentProcedureV3Budget;
}

// ── 3. Structural Parsing Helpers ─────────────────────────────────────────────

function record(value: unknown): Record<string, unknown> | null {
  try {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype &&
        Object.getPrototypeOf(value) !== null) ||
      Object.getOwnPropertySymbols(value).length
    )
      return null;
    const names = Object.getOwnPropertyNames(value);
    for (let index = 0; index < names.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, names[index]!);
      if (
        !descriptor ||
        !descriptor.enumerable ||
        !OWN.call(descriptor, 'value')
      )
        return null;
    }
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}
function array(value: unknown, maximum: number): readonly unknown[] | null {
  try {
    if (
      !Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Array.prototype &&
        Object.getPrototypeOf(value) !== null) ||
      value.length > maximum ||
      Object.getOwnPropertySymbols(value).length
    )
      return null;
    const names = Object.getOwnPropertyNames(value);
    if (names.length !== value.length + 1 || !OWN.call(value, 'length'))
      return null;
    const out: unknown[] = [];
    Object.setPrototypeOf(out, null);
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (
        !descriptor ||
        !descriptor.enumerable ||
        !OWN.call(descriptor, 'value')
      )
        return null;
      Object.defineProperty(out, String(index), {
        configurable: true,
        enumerable: true,
        value: descriptor.value,
        writable: true,
      });
    }
    return Object.freeze(out);
  } catch {
    return null;
  }
}
function frozen<T>(items: readonly T[]): readonly T[] {
  const out: T[] = [];
  Object.setPrototypeOf(out, null);
  for (let index = 0; index < items.length; index += 1)
    Object.defineProperty(out, String(index), {
      configurable: true,
      enumerable: true,
      value: items[index],
      writable: true,
    });
  return Object.freeze(out);
}
function safeText(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 96 &&
    value === value.normalize('NFKC') &&
    TEXT.test(value) &&
    !CONTROL.test(value) &&
    !CONCRETE_IDENTITY.test(value)
    ? value
    : null;
}
function key(value: unknown): string | null {
  return typeof value === 'string' && KEY.test(value) && !IDENTITY.test(value)
    ? value
    : null;
}
function exact(
  source: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(source);
  if (actual.length !== keys.length) return false;
  for (let index = 0; index < keys.length; index += 1)
    if (!OWN.call(source, keys[index]!)) return false;
  return true;
}
function has(items: readonly string[], item: string): boolean {
  for (let index = 0; index < items.length; index += 1)
    if (items[index] === item) return true;
  return false;
}
function roleExists(
  items: readonly AgentProcedureV3Role[],
  item: string,
): boolean {
  for (let index = 0; index < items.length; index += 1)
    if (items[index]!.key === item) return true;
  return false;
}
function setExists(
  items: readonly AgentProcedureV3TargetSet[],
  item: string,
): boolean {
  for (let index = 0; index < items.length; index += 1)
    if (items[index]!.key === item) return true;
  return false;
}
function targetSetFor(
  items: readonly AgentProcedureV3TargetSet[],
  item: string,
): AgentProcedureV3TargetSet | null {
  for (let index = 0; index < items.length; index += 1)
    if (items[index]!.key === item) return items[index]!;
  return null;
}

interface ParseState {
  roles: readonly AgentProcedureV3Role[];
  sets: readonly AgentProcedureV3TargetSet[];
  readonly ids: Set<string>;
  readonly budget: { traversal: number; text: number; ast: number };
}
function takeText(state: ParseState, value: string): boolean {
  state.budget.text += value.length;
  return state.budget.text <= MAX_AGENT_PROCEDURE_V3_TEXT;
}
function parseInspection(
  value: unknown,
  _state: ParseState,
): AgentImageInspectionRequest | null {
  const source = record(value),
    metricsRaw = source && array(source.metrics, METRICS.size);
  if (
    !source ||
    !exact(source, ['scope', 'metrics']) ||
    typeof source.scope !== 'string' ||
    !SCOPES.has(source.scope as AgentImageInspectionScope) ||
    !metricsRaw?.length
  )
    return null;
  const metrics: AgentImageInspectionMetric[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < metricsRaw.length; index += 1) {
    const item = metricsRaw[index];
    if (
      typeof item !== 'string' ||
      !METRICS.has(item as AgentImageInspectionMetric) ||
      seen.has(item)
    )
      return null;
    seen.add(item);
    metrics.push(item as AgentImageInspectionMetric);
  }
  return Object.freeze({
    scope: source.scope as AgentImageInspectionScope,
    metrics: frozen(metrics),
  });
}
type BindingEnv = ReadonlyMap<string, readonly AgentImageInspectionMetric[]>;
function parseOperand(
  value: unknown,
  known: BindingEnv,
): AgentProcedureV3Operand | null {
  const source = record(value);
  if (!source) return null;
  if (
    source.kind === 'basis-points' &&
    exact(source, ['kind', 'value']) &&
    typeof source.value === 'number' &&
    Number.isSafeInteger(source.value) &&
    source.value >= 0 &&
    source.value <= 10_000
  )
    return Object.freeze({
      kind: 'basis-points' as const,
      value: Object.is(source.value, -0) ? 0 : source.value,
    });
  if (
    source.kind !== 'inspection-value' ||
    !exact(source, ['kind', 'variable', 'metric', 'field'])
  )
    return null;
  const variable = key(source.variable);
  if (
    !variable ||
    !known.has(variable) ||
    typeof source.metric !== 'string' ||
    !METRICS.has(source.metric as AgentImageInspectionMetric) ||
    typeof source.field !== 'string' ||
    !has(
      known.get(variable) ?? [],
      source.metric as AgentImageInspectionMetric,
    ) ||
    !has(
      FIELD_BY_METRIC[source.metric as AgentImageInspectionMetric],
      source.field,
    )
  )
    return null;
  return Object.freeze({
    kind: 'inspection-value' as const,
    variable,
    metric: source.metric as AgentImageInspectionMetric,
    field: source.field,
  });
}
function parseComparison(
  value: unknown,
  known: BindingEnv,
): AgentProcedureV3Comparison | null {
  const source = record(value);
  if (
    !source ||
    !exact(source, ['op', 'left', 'right']) ||
    (source.op !== 'lt' &&
      source.op !== 'lte' &&
      source.op !== 'eq' &&
      source.op !== 'gte' &&
      source.op !== 'gt')
  )
    return null;
  const left = parseOperand(source.left, known),
    right = parseOperand(source.right, known);
  return left && right ? Object.freeze({ op: source.op, left, right }) : null;
}
function parseCondition(
  value: unknown,
  known: BindingEnv,
): AgentProcedureV3Condition | null {
  const source = record(value);
  if (!source) return null;
  if (OWN.call(source, 'left')) return parseComparison(source, known);
  if (
    (source.op !== 'all' && source.op !== 'any') ||
    !exact(source, ['op', 'conditions'])
  )
    return null;
  const raw = array(source.conditions, 8);
  if (!raw?.length) return null;
  const conditions: AgentProcedureV3Comparison[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const parsed = parseComparison(raw[index], known);
    if (!parsed) return null;
    conditions.push(parsed);
  }
  return Object.freeze({ op: source.op, conditions: frozen(conditions) });
}
function parseArgs(value: unknown): AgentProcedureV3CallNode['args'] | null {
  const source = record(value);
  if (!source) return null;
  const keys = Object.keys(source);
  if (!keys.length || keys.length > 3) return null;
  let valid = false;
  for (let index = 0; index < keys.length; index += 1) {
    const item = keys[index]!;
    if (item === 'visible' && typeof source.visible === 'boolean') {
      valid = true;
      continue;
    }
    if (
      item === 'opacityBps' &&
      typeof source.opacityBps === 'number' &&
      Number.isSafeInteger(source.opacityBps) &&
      source.opacityBps >= 0 &&
      source.opacityBps <= 10_000
    ) {
      valid = true;
      continue;
    }
    if (
      item === 'blendMode' &&
      typeof source.blendMode === 'string' &&
      BLEND_MODES.has(source.blendMode)
    ) {
      valid = true;
      continue;
    }
    return null;
  }
  return valid
    ? Object.freeze({
        ...(OWN.call(source, 'visible')
          ? { visible: source.visible as boolean }
          : {}),
        ...(OWN.call(source, 'opacityBps')
          ? {
              opacityBps: Object.is(source.opacityBps, -0)
                ? 0
                : (source.opacityBps as number),
            }
          : {}),
        ...(OWN.call(source, 'blendMode')
          ? { blendMode: source.blendMode as string }
          : {}),
      })
    : null;
}
function parseTarget(
  value: unknown,
  state: ParseState,
  loopVariable?: string,
): AgentProcedureV3CallNode['target'] | null {
  const source = record(value);
  if (!source) return null;
  if (source.kind === 'role' && exact(source, ['kind', 'role'])) {
    const role = key(source.role);
    return role && roleExists(state.roles, role)
      ? Object.freeze({ kind: 'role' as const, role })
      : null;
  }
  if (source.kind === 'loop-target' && exact(source, ['kind', 'variable'])) {
    const variable = key(source.variable);
    return variable && variable === loopVariable
      ? Object.freeze({ kind: 'loop-target' as const, variable })
      : null;
  }
  return null;
}
function cloneKnown(
  known: BindingEnv,
): Map<string, readonly AgentImageInspectionMetric[]> {
  const result = new Map<string, readonly AgentImageInspectionMetric[]>();
  known.forEach((metrics, bind) => result.set(bind, metrics));
  return result;
}
function mayMutate(nodes: readonly AgentProcedureV3Node[]): boolean {
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    if (node.kind === 'call') return true;
    if (
      (node.kind === 'if' && (mayMutate(node.then) || mayMutate(node.else))) ||
      (node.kind === 'foreach' && mayMutate(node.body))
    )
      return true;
  }
  return false;
}
// ── 4. AST Parsing and Procedure Admission ────────────────────────────────────

function parseNodes(
  raw: readonly unknown[],
  state: ParseState,
  known: Map<string, readonly AgentImageInspectionMetric[]>,
  controlDepth: number,
  foreachDepth: number,
  loopVariable?: string,
): readonly AgentProcedureV3Node[] | null {
  const nodes: AgentProcedureV3Node[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    if (
      ++state.budget.traversal > MAX_AGENT_PROCEDURE_V3_TRAVERSAL_NODES ||
      ++state.budget.ast > MAX_AGENT_PROCEDURE_V3_AST_NODES
    )
      return null;
    const source = record(raw[index]);
    if (!source || typeof source.kind !== 'string') return null;
    const id = key(source.id),
      title = safeText(source.title);
    if (
      !id ||
      !title ||
      state.ids.has(id) ||
      !takeText(state, id) ||
      !takeText(state, title)
    )
      return null;
    state.ids.add(id);
    if (source.kind === 'inspect') {
      if (
        !exact(source, ['kind', 'id', 'title', 'bind', 'tool', 'args']) ||
        source.tool !== 'gimpshop.inspect_image'
      )
        return null;
      const bind = key(source.bind),
        args = parseInspection(source.args, state);
      if (!bind || bind === loopVariable || known.has(bind) || !args)
        return null;
      known.set(bind, args.metrics);
      nodes.push(
        Object.freeze({
          kind: 'inspect',
          id,
          title,
          bind,
          tool: 'gimpshop.inspect_image',
          args,
        }),
      );
      continue;
    }
    if (source.kind === 'call') {
      if (!(
        exact(source, ['kind', 'id', 'title', 'tool', 'target', 'args']) ||
        exact(source, [
          'kind',
          'id',
          'title',
          'tool',
          'target',
          'args',
          'postcondition',
        ])
      ))
        return null;
      if (source.tool !== 'gimpshop.set_layer_properties') return null;
      const target = parseTarget(source.target, state, loopVariable),
        args = parseArgs(source.args);
      if (!target || !args) return null;
      let postcondition: AgentProcedureV3CallNode['postcondition'];
      if (OWN.call(source, 'postcondition')) {
        const post = record(source.postcondition);
        if (
          !post ||
          !exact(post, ['id', 'bind', 'inspect', 'assert', 'onFailure']) ||
          post.onFailure !== 'stop-for-review'
        )
          return null;
        const postId = key(post.id),
          bind = key(post.bind),
          inspect = parseInspection(post.inspect, state);
        if (
          !postId ||
          !bind ||
          bind === loopVariable ||
          known.has(bind) ||
          state.ids.has(postId) ||
          !inspect
        )
          return null;
        state.ids.add(postId);
        if (!takeText(state, postId)) return null;
        const onlyPost = new Map<
          string,
          readonly AgentImageInspectionMetric[]
        >();
        onlyPost.set(bind, inspect.metrics);
        const assertion = parseCondition(post.assert, onlyPost);
        if (!assertion) return null;
        postcondition = Object.freeze({
          id: postId,
          bind,
          inspect,
          assert: assertion,
          onFailure: 'stop-for-review' as const,
        });
      }
      known.clear();
      nodes.push(
        Object.freeze({
          kind: 'call',
          id,
          title,
          tool: 'gimpshop.set_layer_properties',
          target,
          args,
          ...(postcondition ? { postcondition } : {}),
        }),
      );
      continue;
    }
    if (source.kind === 'if') {
      if (
        controlDepth >= MAX_AGENT_PROCEDURE_V3_CONTROL_DEPTH ||
        !exact(source, ['kind', 'id', 'title', 'when', 'then', 'else'])
      )
        return null;
      const when = parseCondition(source.when, known),
        thenRaw = array(source.then, MAX_AGENT_PROCEDURE_V3_AST_NODES),
        elseRaw = array(source.else, MAX_AGENT_PROCEDURE_V3_AST_NODES);
      if (!when || !thenRaw || !elseRaw) return null;
      const thenKnown = cloneKnown(known),
        elseKnown = cloneKnown(known),
        then = parseNodes(
          thenRaw,
          state,
          thenKnown,
          controlDepth + 1,
          foreachDepth,
          loopVariable,
        ),
        otherwise = parseNodes(
          elseRaw,
          state,
          elseKnown,
          controlDepth + 1,
          foreachDepth,
          loopVariable,
        );
      if (!then || !otherwise) return null;
      if (mayMutate(then) || mayMutate(otherwise)) known.clear();
      nodes.push(
        Object.freeze({ kind: 'if', id, title, when, then, else: otherwise }),
      );
      continue;
    }
    if (source.kind === 'foreach') {
      if (
        foreachDepth >= MAX_AGENT_PROCEDURE_V3_FOREACH_DEPTH ||
        !exact(source, ['kind', 'id', 'title', 'targetSet', 'as', 'body'])
      )
        return null;
      const targetSet = key(source.targetSet),
        as = key(source.as),
        bodyRaw = array(source.body, MAX_AGENT_PROCEDURE_V3_AST_NODES);
      if (
        !targetSet ||
        !as ||
        !bodyRaw ||
        known.has(as) ||
        !setExists(state.sets, targetSet)
      )
        return null;
      const body = parseNodes(
        bodyRaw,
        state,
        cloneKnown(known),
        controlDepth + 1,
        foreachDepth + 1,
        as,
      );
      if (!body) return null;
      if (mayMutate(body)) known.clear();
      nodes.push(
        Object.freeze({ kind: 'foreach', id, title, targetSet, as, body }),
      );
      continue;
    }
    return null;
  }
  return frozen(nodes);
}

export function parseAgentProcedureV3(value: unknown): AgentProcedureV3 | null {
  try {
    const admitted = materializeProcedureInput(value);
    if (admitted === null) return null;
    canonicalAgentProcedureV3(admitted);
    const root = record(admitted);
    if (
      !root ||
      !exact(root, [
        'version',
        'title',
        'policy',
        'roles',
        'targetSets',
        'body',
      ]) ||
      root.version !== AGENT_PROCEDURE_V3_VERSION
    )
      return null;
    const title = safeText(root.title),
      policy = record(root.policy),
      rolesRaw = array(root.roles, MAX_AGENT_PROCEDURE_V3_ROLES),
      setsRaw = array(root.targetSets, MAX_AGENT_PROCEDURE_V3_TARGET_SETS),
      bodyRaw = array(root.body, MAX_AGENT_PROCEDURE_V3_AST_NODES);
    if (
      !title ||
      !policy ||
      !exact(policy, ['review', 'assertionFailure']) ||
      (policy.review !== 'after-every-mutation' &&
        policy.review !== 'human-approved-checked-local-milestones') ||
      policy.assertionFailure !== 'stop-for-review' ||
      !rolesRaw?.length ||
      !setsRaw ||
      !bodyRaw?.length
    )
      return null;
    const state: ParseState = {
      roles: [],
      sets: [],
      ids: new Set<string>(),
      budget: { traversal: 0, text: title.length, ast: 0 },
    };
    const roles: AgentProcedureV3Role[] = [];
    for (let index = 0; index < rolesRaw.length; index += 1) {
      const source = record(rolesRaw[index]),
        acceptsRaw = source && array(source.accepts, 4);
      if (
        !source ||
        !exact(source, ['key', 'label', 'accepts']) ||
        !acceptsRaw?.length
      )
        return null;
      const roleKey = key(source.key),
        label = safeText(source.label);
      if (
        !roleKey ||
        !label ||
        roles.some(
          (candidate) =>
            candidate.key === roleKey ||
            candidate.label.toLowerCase() === label.toLowerCase(),
        ) ||
        !takeText(state, roleKey) ||
        !takeText(state, label)
      )
        return null;
      const accepts: LayerKind[] = [];
      for (let item = 0; item < acceptsRaw.length; item += 1)
        if (
          typeof acceptsRaw[item] !== 'string' ||
          !LAYER_TYPES.has(acceptsRaw[item] as string) ||
          accepts.includes(acceptsRaw[item] as LayerKind)
        )
          return null;
        else accepts.push(acceptsRaw[item] as LayerKind);
      roles.push(
        Object.freeze({ key: roleKey, label, accepts: frozen(accepts) }),
      );
    }
    state.roles = frozen(roles);
    const sets: AgentProcedureV3TargetSet[] = [];
    for (let index = 0; index < setsRaw.length; index += 1) {
      const source = record(setsRaw[index]),
        members =
          source &&
          array(source.roles, MAX_AGENT_PROCEDURE_V3_TARGET_SET_MEMBERS);
      if (
        !source ||
        !exact(source, ['key', 'label', 'roles']) ||
        !members?.length
      )
        return null;
      const setKey = key(source.key),
        label = safeText(source.label);
      if (
        !setKey ||
        !label ||
        sets.some(
          (candidate) =>
            candidate.key === setKey ||
            candidate.label.toLowerCase() === label.toLowerCase(),
        ) ||
        !takeText(state, setKey) ||
        !takeText(state, label)
      )
        return null;
      const selected: string[] = [];
      for (let member = 0; member < members.length; member += 1) {
        const role = key(members[member]);
        if (
          !role ||
          !roles.some((candidate) => candidate.key === role) ||
          selected.includes(role)
        )
          return null;
        selected.push(role);
      }
      sets.push(Object.freeze({ key: setKey, label, roles: frozen(selected) }));
    }
    state.sets = frozen(sets);
    const body = parseNodes(
      bodyRaw,
      state,
      new Map<string, readonly AgentImageInspectionMetric[]>(),
      0,
      0,
    );
    if (!body || state.budget.text > MAX_AGENT_PROCEDURE_V3_TEXT) return null;
    const result = Object.freeze({
      version: AGENT_PROCEDURE_V3_VERSION,
      title,
      policy: Object.freeze({
        review: policy.review,
        assertionFailure: 'stop-for-review' as const,
      }),
      roles: state.roles,
      targetSets: state.sets,
      body,
    });
    canonicalAgentProcedureV3(result);
    return result;
  } catch {
    return null;
  }
}

// ── 5. V2 Oracle and Cost Compilation ─────────────────────────────────────────

interface Counts {
  templates: AgentProcedureV2Step[];
  links: Omit<AgentProcedureV3PrimitiveLink, 'primitiveIndex' | 'templateId'>[];
  executions: number;
  mutations: number;
  inspections: number;
  assertions: number;
  instructions: number;
}
function v2Step(
  id: string,
  title: string,
  tool: AgentProcedureV2Step['tool'],
  args: Readonly<Record<string, unknown>> | AgentImageInspectionRequest,
  target?: AgentProcedureV2Step['target'],
): AgentProcedureV2Step {
  return Object.freeze({
    id,
    title,
    tool,
    args: args as Readonly<Record<string, unknown>>,
    ...(target ? { target } : {}),
  });
}
function compileNodes(
  nodes: readonly AgentProcedureV3Node[],
  roles: readonly AgentProcedureV3Role[],
  sets: readonly AgentProcedureV3TargetSet[],
  instructions: AgentProcedureV3Instruction[],
): Counts {
  const total: Counts = {
    templates: [],
    links: [],
    executions: 0,
    mutations: 0,
    inspections: 0,
    assertions: 0,
    instructions: 0,
  };
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    total.instructions += 1;
    if (node.kind === 'inspect') {
      total.templates.push(v2Step(node.id, node.title, node.tool, node.args));
      total.links.push(
        Object.freeze({ sourceNodeId: node.id, kind: 'inspect' as const }),
      );
      total.executions += 1;
      total.inspections += 1;
      instructions.push(
        Object.freeze({
          kind: 'inspect',
          id: node.id,
          bind: node.bind,
          args: node.args,
        }),
      );
      continue;
    }
    if (node.kind === 'call') {
      const role =
        node.target.kind === 'role' ? node.target.role : node.target.variable;
      total.templates.push(
        v2Step(
          node.id,
          node.title,
          node.tool,
          node.args,
          Object.freeze({ kind: 'layer-role', role }),
        ),
      );
      total.links.push(
        Object.freeze({
          sourceNodeId: node.id,
          kind: 'call' as const,
          targetRole:
            node.target.kind === 'role'
              ? node.target.role
              : node.target.variable,
        }),
      );
      total.executions += 1;
      total.mutations += 1;
      if (node.postcondition) {
        total.templates.push(
          v2Step(
            node.postcondition.id,
            node.postcondition.id,
            'gimpshop.inspect_image',
            node.postcondition.inspect,
          ),
        );
        total.links.push(
          Object.freeze({
            sourceNodeId: node.postcondition.id,
            kind: 'postcondition' as const,
            targetRole:
              node.target.kind === 'role'
                ? node.target.role
                : node.target.variable,
            postconditionParentId: node.id,
          }),
        );
        total.executions += 1;
        total.inspections += 1;
        total.assertions += 1;
      }
      instructions.push(
        Object.freeze({
          kind: 'call',
          id: node.id,
          target: node.target,
          args: node.args,
          ...(node.postcondition ? { postcondition: node.postcondition } : {}),
        }),
      );
      continue;
    }
    if (node.kind === 'if') {
      const thenInstructions: AgentProcedureV3Instruction[] = [],
        elseInstructions: AgentProcedureV3Instruction[] = [];
      const thenCount = compileNodes(node.then, roles, sets, thenInstructions),
        elseCount = compileNodes(node.else, roles, sets, elseInstructions);
      for (let t = 0; t < thenCount.templates.length; t += 1)
        total.templates.push(thenCount.templates[t]!);
      for (let t = 0; t < elseCount.templates.length; t += 1)
        total.templates.push(elseCount.templates[t]!);
      for (let t = 0; t < thenCount.links.length; t += 1)
        total.links.push(thenCount.links[t]!);
      for (let t = 0; t < elseCount.links.length; t += 1)
        total.links.push(elseCount.links[t]!);
      total.executions += Math.max(thenCount.executions, elseCount.executions);
      total.mutations += Math.max(thenCount.mutations, elseCount.mutations);
      total.inspections += Math.max(
        thenCount.inspections,
        elseCount.inspections,
      );
      total.assertions += Math.max(thenCount.assertions, elseCount.assertions);
      total.instructions += thenCount.instructions + elseCount.instructions;
      instructions.push(
        Object.freeze({
          kind: 'if',
          id: node.id,
          when: node.when,
          thenInstructions: frozen(thenInstructions),
          elseInstructions: frozen(elseInstructions),
        }),
      );
      continue;
    }
    const set = targetSetFor(sets, node.targetSet);
    if (!set) throw new Error('Validated target set is unavailable.');
    const childInstructions: AgentProcedureV3Instruction[] = [];
    const child = compileNodes(node.body, roles, sets, childInstructions);
    for (let member = 0; member < set.roles.length; member += 1)
      for (
        let primitive = 0;
        primitive < child.templates.length;
        primitive += 1
      ) {
        const source = child.templates[primitive]!;
        const target =
          source.target?.role === node.as
            ? Object.freeze({
                kind: 'layer-role' as const,
                role: set.roles[member]!,
              })
            : source.target;
        total.templates.push(
          v2Step(
            `${source.id}-${member + 1}`,
            source.title,
            source.tool,
            source.args,
            target,
          ),
        );
        const link = child.links[primitive]!;
        total.links.push(
          Object.freeze({
            ...link,
            ...(link.targetRole === node.as
              ? { targetRole: set.roles[member]! }
              : {}),
            foreachIterationRole: set.roles[member]!,
            foreachIterationOrdinal: member,
          }),
        );
      }
    total.executions += child.executions * set.roles.length;
    total.mutations += child.mutations * set.roles.length;
    total.inspections += child.inspections * set.roles.length;
    total.assertions += child.assertions * set.roles.length;
    total.instructions += child.instructions * set.roles.length;
    instructions.push(
      Object.freeze({
        kind: 'foreach',
        id: node.id,
        targetSet: node.targetSet,
        as: node.as,
        iterations: frozen(set.roles),
        thenInstructions: frozen(childInstructions),
      }),
    );
  }
  return total;
}
async function sha256(canonical: string): Promise<string> {
  const digest = new Uint8Array(
    await globalThis.crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(canonical),
    ),
  );
  let output = '';
  for (let index = 0; index < digest.length; index += 1)
    output += digest[index]!.toString(16).padStart(2, '0');
  return output;
}
function sourceCosts(
  procedure: AgentProcedureV3,
): Readonly<{ nodes: number; text: number }> {
  let nodes = 0;
  let text = procedure.title.length;
  for (let index = 0; index < procedure.roles.length; index += 1) {
    text +=
      procedure.roles[index]!.key.length + procedure.roles[index]!.label.length;
  }
  for (let index = 0; index < procedure.targetSets.length; index += 1) {
    text +=
      procedure.targetSets[index]!.key.length +
      procedure.targetSets[index]!.label.length;
    for (
      let member = 0;
      member < procedure.targetSets[index]!.roles.length;
      member += 1
    )
      text += procedure.targetSets[index]!.roles[member]!.length;
  }
  const count = (items: readonly AgentProcedureV3Node[]): void => {
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index]!;
      nodes += 1;
      text += item.id.length + item.title.length;
      if (item.kind === 'inspect') text += item.bind.length;
      if (item.kind === 'call' && item.postcondition)
        text += item.postcondition.id.length + item.postcondition.bind.length;
      if (item.kind === 'if') {
        count(item.then);
        count(item.else);
      }
      if (item.kind === 'foreach') {
        text += item.targetSet.length + item.as.length;
        count(item.body);
      }
    }
  };
  count(procedure.body);
  return Object.freeze({ nodes, text });
}
// ── 6. Digest and Primitive Normalization ─────────────────────────────────────

export async function digestAgentProcedureV3(
  procedure: AgentProcedureV3,
  hash: (canonical: string) => Promise<string> = sha256,
): Promise<string> {
  const digest = await hash(canonicalAgentProcedureV3(procedure));
  if (!HASH.test(digest))
    throw new Error('Agent procedure V3 digest is invalid.');
  return digest;
}
function v2OracleInput(
  procedure: AgentProcedureV3,
  steps: readonly AgentProcedureV2Step[],
): unknown {
  const roles: unknown[] = [];
  for (let index = 0; index < procedure.roles.length; index += 1) {
    const role = procedure.roles[index]!;
    const accepts: string[] = [];
    for (let type = 0; type < role.accepts.length; type += 1)
      accepts.push(role.accepts[type]!);
    roles.push({ key: role.key, label: role.label, accepts });
  }
  const outputSteps: unknown[] = [];
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]!;
    outputSteps.push({
      id: step.id,
      title: step.title,
      tool: step.tool,
      args: JSON.parse(canonicalAgentProcedureV3(step.args)) as unknown,
      ...(step.target
        ? { target: { kind: 'layer-role', role: step.target.role } }
        : {}),
    });
  }
  return {
    version: 'agent-procedure-v2',
    title: procedure.title,
    roles,
    steps: outputSteps,
  };
}
function normalizedPrimitiveTemplates(
  steps: readonly AgentProcedureV2Step[],
): readonly AgentProcedureV2Step[] {
  const output: AgentProcedureV2Step[] = [];
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]!;
    output.push(
      v2Step(
        `v3step-${index + 1}`,
        step.title,
        step.tool,
        step.args,
        step.target,
      ),
    );
  }
  return frozen(output);
}
function normalizedPrimitiveLinks(
  links: readonly Omit<
    AgentProcedureV3PrimitiveLink,
    'primitiveIndex' | 'templateId'
  >[],
  templates: readonly AgentProcedureV2Step[],
): readonly AgentProcedureV3PrimitiveLink[] {
  if (links.length !== templates.length)
    throw new Error(
      'Procedure V3 primitive links are not parallel to templates.',
    );
  const output: AgentProcedureV3PrimitiveLink[] = [];
  for (let index = 0; index < templates.length; index += 1)
    output.push(
      Object.freeze({
        primitiveIndex: index,
        templateId: templates[index]!.id,
        ...links[index]!,
      }),
    );
  return frozen(output);
}
// ── 7. Compile Entry Point ─────────────────────────────────────────────────────

export async function compileAgentProcedureV3(
  procedure: AgentProcedureV3,
  hash: (canonical: string) => Promise<string> = sha256,
): Promise<AgentProcedureV3Ir | null> {
  try {
    const parsed = parseAgentProcedureV3(procedure);
    if (!parsed) return null;
    const instructions: AgentProcedureV3Instruction[] = [];
    const counts = compileNodes(
      parsed.body,
      parsed.roles,
      parsed.targetSets,
      instructions,
    );
    if (
      counts.templates.length > MAX_AGENT_PROCEDURE_V3_PRIMITIVES ||
      counts.executions > MAX_AGENT_PROCEDURE_V3_WORST_CASE_EXECUTIONS ||
      counts.mutations > MAX_AGENT_PROCEDURE_V3_MUTATIONS ||
      counts.inspections > MAX_AGENT_PROCEDURE_V3_INSPECTIONS ||
      counts.assertions > MAX_AGENT_PROCEDURE_V3_ASSERTIONS ||
      counts.instructions > MAX_AGENT_PROCEDURE_V3_INSTRUCTIONS
    )
      return null;
    const templates = normalizedPrimitiveTemplates(counts.templates);
    const primitiveLinks = normalizedPrimitiveLinks(counts.links, templates);
    const v2 = parseAgentProcedureV2(v2OracleInput(parsed, templates));
    if (!v2) return null;
    const source = sourceCosts(parsed);
    const budget: AgentProcedureV3Budget = Object.freeze({
      nodes: source.nodes,
      text: source.text,
      primitiveTemplates: counts.templates.length,
      worstCaseExecutions: counts.executions,
      mutations: counts.mutations,
      inspections: counts.inspections,
      assertions: counts.assertions,
      instructions: counts.instructions,
    });
    const sourceDigest = await digestAgentProcedureV3(parsed, hash);
    const executionDigest = await hash(
      canonicalAgentProcedureV3({
        version: AGENT_PROCEDURE_V3_IR_VERSION,
        sourceDigest,
        policy: parsed.policy,
        roles: parsed.roles,
        steps: v2.steps,
        primitiveLinks,
        instructions,
        budget,
      }),
    );
    if (!HASH.test(executionDigest)) return null;
    return Object.freeze({
      version: AGENT_PROCEDURE_V3_IR_VERSION,
      sourceDigest,
      executionDigest,
      roles: parsed.roles,
      procedure: parsed,
      primitiveTemplates: v2.steps,
      primitiveLinks,
      instructions: frozen(instructions),
      budget,
    });
  } catch {
    return null;
  }
}
