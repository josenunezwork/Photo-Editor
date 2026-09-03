import type { CanvasAnchor } from '@/model/EditorValueTypes';
import { AI_TREATMENT_PORTABLE_LOOK_IDS } from '@/lib/automation/project/aiTreatmentPlan';

/**
 * Closed one-step action DTOs for the Agent recipe surface.  These are not a
 * recipe language: they deliberately contain neither action identifiers nor
 * provider-controlled document coordinates/identifiers.
 */
export const AGENT_RECIPE_ACTION_LIMITS_V1 = Object.freeze({
  maxCanvasEdge: 16_384,
  maxCanvasPixels: 64_000_000,
  // RGBA16F source plus a conservative compositor working set allowance.
  maxEstimatedGpuBytes: 1_073_741_824,
  maxTextCharacters: 1_024,
  minFontSize: 6,
  maxFontSize: 400,
  minFontWeight: 1,
  maxFontWeight: 1_000,
  minFontStretch: 50,
  maxFontStretch: 200,
  minLetterSpacing: -20,
  maxLetterSpacing: 80,
  minLineHeight: 0.5,
  maxLineHeight: 3,
});

export interface AgentResizeCanvasV1 {
  readonly width: number;
  readonly height: number;
  readonly anchor: CanvasAnchor;
}

export const AGENT_DOCUMENT_GEOMETRY_OPERATIONS_V1 = [
  'flip-horizontal',
  'flip-vertical',
  'rotate-90-cw',
  'rotate-90-ccw',
] as const;
export const AGENT_RESIZE_CANVAS_OPERATIONS_V1 = [
  'resize-canvas',
  ...AGENT_DOCUMENT_GEOMETRY_OPERATIONS_V1,
] as const;
export type AgentDocumentGeometryOperationV1 = typeof AGENT_DOCUMENT_GEOMETRY_OPERATIONS_V1[number];
export interface AgentDocumentGeometryV1 { readonly operation: AgentDocumentGeometryOperationV1; }
const DOCUMENT_GEOMETRY_OPERATIONS = new Set<string>(AGENT_DOCUMENT_GEOMETRY_OPERATIONS_V1);

export interface AgentApplyPortableLookV1 {
  readonly layer: string;
  readonly presetId: typeof AI_TREATMENT_PORTABLE_LOOK_IDS[number];
}

export interface AgentAddTextLayerV1 {
  readonly content: string;
  readonly align?: 'left' | 'center' | 'right';
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly color?: string;
  /** A closed local stack, never arbitrary provider-controlled CSS. */
  readonly fontFamily?: AgentTextFontFamilyV1;
  readonly fontSize?: number;
  readonly fontWeight?: number;
  readonly fontStretch?: number;
  readonly letterSpacing?: number;
  readonly lineHeight?: number;
}

/** Closed safe CSS stacks from the editor's text menu; installed-font discovery is user-only. */
export const AGENT_TEXT_FONT_FAMILIES_V1 = [
  'Inter, system-ui, sans-serif',
  'Georgia, "Times New Roman", serif',
  '"JetBrains Mono", ui-monospace, monospace',
  'Impact, "Arial Black", sans-serif',
] as const;

export type AgentTextFontFamilyV1 = (typeof AGENT_TEXT_FONT_FAMILIES_V1)[number];

const OWN = Object.prototype.hasOwnProperty;
const ANCHORS = new Set<CanvasAnchor>(['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right']);
const LOOKS = new Set<AgentApplyPortableLookV1['presetId']>(AI_TREATMENT_PORTABLE_LOOK_IDS);
const HANDLE = /^layer-(?:[1-9][0-9]{0,2})$/;
const HEX = /^#[0-9a-f]{6}$/i;
const TEXT_FONT_FAMILIES = new Set<string>(AGENT_TEXT_FONT_FAMILIES_V1);
// Exact reviewed text may contain ordinary CR/LF line endings, but never a
// control or invisible format character that can make the review UI and the
// stored text disagree.  The provider's string must already be NFKC-canonical:
// accepting something the editor might later normalize would break the quoted
// goal fence's exact-content promise.
const UNSAFE_TEXT = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\p{Cf}\p{Cs}\p{Co}\p{Cn}]/u;

type UnknownRecord = Record<string, unknown>;

function plain(value: unknown): UnknownRecord | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? value as UnknownRecord : null;
}

function exact(value: unknown, keys: readonly string[], min = keys.length): UnknownRecord | null {
  const record = plain(value);
  if (!record || Object.getOwnPropertySymbols(record).length !== 0) return null;
  const actual = Object.keys(record);
  if (actual.length < min || actual.length > keys.length || !actual.every((key) => keys.includes(key))) return null;
  for (const key of actual) {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (!descriptor || !descriptor.enumerable || !OWN.call(descriptor, 'value')) return null;
  }
  return record;
}

function value(record: UnknownRecord | null, key: string): unknown {
  if (!record || !OWN.call(record, key)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor && OWN.call(descriptor, 'value') ? descriptor.value : undefined;
}

function integer(input: unknown, minimum: number, maximum: number): number | null {
  return typeof input === 'number' && Number.isSafeInteger(input) && input >= minimum && input <= maximum ? input : null;
}

/** Keep Agent values identical to the store's persisted one/two-decimal precision. */
function decimal(input: unknown, minimum: number, maximum: number, precision: number): number | null {
  return typeof input === 'number' && Number.isFinite(input) && input >= minimum && input <= maximum
    && Number.isSafeInteger(input * precision) ? input : null;
}

function frozen<T extends object>(properties: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), properties)) as Readonly<T>;
}

/** Estimated RGBA16F compositor source + accumulator pressure, checked before local mutation. */
export function agentResizeCanvasFitsBudgetV1(width: number, height: number): boolean {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return false;
  const pixels = width * height;
  return width >= 1 && height >= 1
    && width <= AGENT_RECIPE_ACTION_LIMITS_V1.maxCanvasEdge
    && height <= AGENT_RECIPE_ACTION_LIMITS_V1.maxCanvasEdge
    && pixels <= AGENT_RECIPE_ACTION_LIMITS_V1.maxCanvasPixels
    && pixels * 16 <= AGENT_RECIPE_ACTION_LIMITS_V1.maxEstimatedGpuBytes;
}

/** Canvas bounds and whole-document geometry deliberately share one closed tool. */
export function parseAgentResizeCanvasV1(input: unknown): AgentResizeCanvasV1 | AgentDocumentGeometryV1 | null {
  try {
    const geometry = exact(input, ['operation']);
    const operation = value(geometry, 'operation');
    if (geometry && typeof operation === 'string' && DOCUMENT_GEOMETRY_OPERATIONS.has(operation)) {
      return frozen({ operation: operation as AgentDocumentGeometryOperationV1 });
    }
    const record = exact(input, ['width', 'height', 'anchor']);
    const width = integer(value(record, 'width'), 1, AGENT_RECIPE_ACTION_LIMITS_V1.maxCanvasEdge);
    const height = integer(value(record, 'height'), 1, AGENT_RECIPE_ACTION_LIMITS_V1.maxCanvasEdge);
    const anchor = value(record, 'anchor');
    if (!record || width === null || height === null || typeof anchor !== 'string' || !ANCHORS.has(anchor as CanvasAnchor) || !agentResizeCanvasFitsBudgetV1(width, height)) return null;
    return frozen({ width, height, anchor: anchor as CanvasAnchor });
  } catch { return null; }
}

export function parseAgentApplyPortableLookV1(input: unknown): AgentApplyPortableLookV1 | null {
  try {
    const record = exact(input, ['layer', 'presetId']);
    const layer = value(record, 'layer');
    const presetId = value(record, 'presetId');
    if (!record || typeof layer !== 'string' || !HANDLE.test(layer) || typeof presetId !== 'string' || !LOOKS.has(presetId as AgentApplyPortableLookV1['presetId'])) return null;
    return frozen({ layer, presetId: presetId as AgentApplyPortableLookV1['presetId'] });
  } catch { return null; }
}

export function parseAgentAddTextLayerV1(input: unknown): AgentAddTextLayerV1 | null {
  try {
    const record = exact(input, ['content', 'align', 'bold', 'italic', 'color', 'fontFamily', 'fontSize', 'fontWeight', 'fontStretch', 'letterSpacing', 'lineHeight'], 1);
    const content = value(record, 'content');
    const align = value(record, 'align');
    const bold = value(record, 'bold');
    const italic = value(record, 'italic');
    const color = value(record, 'color');
    const fontFamily = value(record, 'fontFamily');
    const fontSize = value(record, 'fontSize');
    const fontWeight = value(record, 'fontWeight');
    const fontStretch = value(record, 'fontStretch');
    const letterSpacing = value(record, 'letterSpacing');
    const lineHeight = value(record, 'lineHeight');
    const parsedFontSize = fontSize === undefined ? undefined : integer(fontSize, AGENT_RECIPE_ACTION_LIMITS_V1.minFontSize, AGENT_RECIPE_ACTION_LIMITS_V1.maxFontSize);
    const parsedFontWeight = fontWeight === undefined ? undefined : integer(fontWeight, AGENT_RECIPE_ACTION_LIMITS_V1.minFontWeight, AGENT_RECIPE_ACTION_LIMITS_V1.maxFontWeight);
    const parsedFontStretch = fontStretch === undefined ? undefined : integer(fontStretch, AGENT_RECIPE_ACTION_LIMITS_V1.minFontStretch, AGENT_RECIPE_ACTION_LIMITS_V1.maxFontStretch);
    const parsedLetterSpacing = letterSpacing === undefined ? undefined : decimal(letterSpacing, AGENT_RECIPE_ACTION_LIMITS_V1.minLetterSpacing, AGENT_RECIPE_ACTION_LIMITS_V1.maxLetterSpacing, 10);
    const parsedLineHeight = lineHeight === undefined ? undefined : decimal(lineHeight, AGENT_RECIPE_ACTION_LIMITS_V1.minLineHeight, AGENT_RECIPE_ACTION_LIMITS_V1.maxLineHeight, 100);
    if (!record || typeof content !== 'string' || content.length < 1 || content.length > AGENT_RECIPE_ACTION_LIMITS_V1.maxTextCharacters
      // `addTextLayer` substitutes its local default for a blank value. Never
      // allow that fallback through an approved Agent action.
      || content.trim().length === 0 || content !== content.normalize('NFKC') || UNSAFE_TEXT.test(content)
      || (align !== undefined && align !== 'left' && align !== 'center' && align !== 'right')
      || (bold !== undefined && typeof bold !== 'boolean') || (italic !== undefined && typeof italic !== 'boolean')
      // Do not let a single approved action carry two conflicting weight
      // authorities. Numeric weight is the richer successor to legacy bold.
      || (bold !== undefined && fontWeight !== undefined)
      || (color !== undefined && (typeof color !== 'string' || !HEX.test(color)))
      || (fontFamily !== undefined && (typeof fontFamily !== 'string' || !TEXT_FONT_FAMILIES.has(fontFamily)))
      || parsedFontSize === null || parsedFontWeight === null || parsedFontStretch === null || parsedLetterSpacing === null || parsedLineHeight === null) return null;
    return frozen({ content, ...(align !== undefined ? { align } : {}), ...(bold !== undefined ? { bold } : {}), ...(italic !== undefined ? { italic } : {}), ...(color !== undefined ? { color: color.toLowerCase() } : {}), ...(fontFamily !== undefined ? { fontFamily: fontFamily as AgentTextFontFamilyV1 } : {}), ...(parsedFontSize !== undefined ? { fontSize: parsedFontSize } : {}), ...(parsedFontWeight !== undefined ? { fontWeight: parsedFontWeight } : {}), ...(parsedFontStretch !== undefined ? { fontStretch: parsedFontStretch } : {}), ...(parsedLetterSpacing !== undefined ? { letterSpacing: parsedLetterSpacing } : {}), ...(parsedLineHeight !== undefined ? { lineHeight: parsedLineHeight } : {}) });
  } catch { return null; }
}
