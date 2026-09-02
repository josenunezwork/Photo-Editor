import { applyFeatherRadius, type Selection } from '@/model/Selection';
import type { SelectCriterion } from '@/model/ToolValueTypes';
import { clampColorRangeFeather, clampColorRangeThreshold, colorRangeReference } from '@/lib/color/colorRange';
import { selectByColor, type PixelBuffer } from '@/tools/select/fuzzy';

/** A provider may choose only which colour the person already established. */
export const AGENT_COLOR_RANGE_REFERENCES_V1 = ['foreground', 'background', 'last-picked'] as const;
export type AgentColorRangeReferenceV1 = typeof AGENT_COLOR_RANGE_REFERENCES_V1[number];
export interface AgentColorRangeSelectionV1 {
  readonly reference: AgentColorRangeReferenceV1;
  readonly threshold: number;
  readonly feather: number;
  readonly criterion: SelectCriterion;
  readonly combine: 'replace' | 'add' | 'subtract' | 'intersect';
}
const criteria = new Set<SelectCriterion>(['composite', 'red', 'green', 'blue', 'alpha', 'hue', 'saturation', 'value']);
const references = new Set<string>(AGENT_COLOR_RANGE_REFERENCES_V1);
const combines = new Set<string>(['replace', 'add', 'subtract', 'intersect']);
const own = Object.prototype.hasOwnProperty;

function value(record: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor && own.call(descriptor, 'value') && descriptor.enumerable ? descriptor.value : undefined;
}

/** Strict DTO parser; rejected values are never clamped into an executable request. */
export function parseAgentColorRangeSelectionV1(source: unknown): AgentColorRangeSelectionV1 | null {
  try {
    if (!source || typeof source !== 'object' || Array.isArray(source) || (Object.getPrototypeOf(source) !== Object.prototype && Object.getPrototypeOf(source) !== null) || Object.getOwnPropertySymbols(source).length) return null;
    const record = source as Record<string, unknown>; const keys = Object.keys(record);
    if (keys.length < 2 || keys.length > 5 || !keys.every((key) => ['reference', 'threshold', 'feather', 'criterion', 'combine'].includes(key))) return null;
    if (!keys.every((key) => { const d = Object.getOwnPropertyDescriptor(record, key); return !!d && d.enumerable && own.call(d, 'value'); })) return null;
    const reference = value(record, 'reference'); const threshold = value(record, 'threshold'); const feather = value(record, 'feather'); const criterion = value(record, 'criterion'); const combine = value(record, 'combine');
    if (typeof reference !== 'string' || !references.has(reference) || typeof threshold !== 'number' || !Number.isSafeInteger(threshold) || threshold < 0 || threshold > 255) return null;
    if (feather !== undefined && (typeof feather !== 'number' || !Number.isSafeInteger(feather) || feather < 0 || feather > 256)) return null;
    if (criterion !== undefined && (typeof criterion !== 'string' || !criteria.has(criterion as SelectCriterion))) return null;
    if (combine !== undefined && (typeof combine !== 'string' || !combines.has(combine))) return null;
    return Object.freeze(Object.assign(Object.create(null), { reference: reference as AgentColorRangeReferenceV1, threshold, feather: feather ?? 0, criterion: (criterion ?? 'composite') as SelectCriterion, combine: (combine ?? 'replace') as AgentColorRangeSelectionV1['combine'] }));
  } catch { return null; }
}

/** Browser-local only: pixels enter and leave this call without reaching an agent result. */
export function computeAgentColorRangeSelectionV1(pixels: PixelBuffer, request: AgentColorRangeSelectionV1, humanColor: string): Selection {
  const selection = selectByColor(pixels, colorRangeReference(humanColor), { antialias: true, criterion: request.criterion, threshold: clampColorRangeThreshold(request.threshold) });
  return applyFeatherRadius(selection, clampColorRangeFeather(request.feather), true);
}
