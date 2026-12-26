/**
 * Closed, fail-closed parsers for `RecordedAutomationV1`.
 *
 * Two entry points, mirroring the recipe library's split (ADR 0030):
 * - `parseStoredRecordedAutomationV1` is the trusted device-local parse used by
 *   storage. It keeps a `minted-*` document step only when the step's recorded
 *   producer is one the local mint uses for that step type.
 * - `importRecordedAutomationFileV1` is the ingestion parse for Open File. A
 *   file cannot prove the local mint produced it (it carries no signature), so
 *   a file with any `minted-*` or captured-look document step is refused with
 *   the ADR 0030 code, and the stored compile result is dropped. The caller
 *   must have the person try an imported automation on 3 photos before Save
 *   (`requiresTrialBeforeSave`).
 *
 * Role-tier payloads go through `parseRoleProgram` and document-tier payloads
 * through `validateAutomationRecipe`, each wrapped in a minimal carrier, so this
 * module never re-implements their grammars.
 */

import { canonicalStableJson, hasNoDuplicateJsonKeys, type CanonicalJsonBudget } from '@/lib/automation/core/canonicalJson';
import { parseRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { isPlainRecord } from '@/lib/automation/guards';
import { ROLE_NAMES, ROLE_PROGRAM_LIMITS, ROLE_PROGRAM_SCHEMA, type RoleLayer, type RoleMatteExpr, type RoleProgram, type RoleReframeSpec } from '@/lib/automation/generalImage/roleProgramTypes';
import type { AutomationCanvasAnchor, AutomationRecipe, AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import {
  AUTOMATION_MINTED_RECIPE_TAG,
  automationRecipeMintedStepIngestionErrors,
  cloneAutomationRecipe,
  isAutomationMintedStepType,
  validateAutomationRecipe,
} from '@/lib/automation/recipe/recipeValidation';
import type { CanvasSideAsk, Rgb } from '@/lib/document/canvasFrame';
import { normalizeTextParagraphs, normalizeTextRuns, parseTextTypographyDefaults, sanitizeCssFontFamily, TEXT_TYPOGRAPHY_DEFAULT_FIELDS, type LayerStyleType } from '@/model/Layer';
import type { BlendMode } from '@/model/types';
import { MAX_STRAIGHTEN } from '@/tools/cropGeometry';
import {
  RECORDED_AUTOMATION_LIMITS as LIMITS,
  RECORDED_AUTOMATION_SCHEMA,
  RECORDED_NOUN_PATTERN,
  RECORDED_STEP_PRODUCERS,
  type CompileAnswerV1,
  type RecordedAutomationV1,
  type RecordedBindingV1,
  type RecordedCanvasV1,
  type RecordedCompiledV1,
  type RecordedConstraintV1,
  type RecordedCropV1,
  type RecordedDocumentStepV1,
  type RecordedFindQueryV1,
  type RecordedLetteringV1,
  type RecordedLookCopyNodeV1,
  type RecordedLookCopyV1,
  type RecordedLookLeftV1,
  type RecordedLookPartV1,
  type RecordedPlaceV1,
  type RecordedPutOnV1,
  type RecordedReferenceV1,
  type RecordedRoleNameV1,
  type RecordedShapeV1,
  type RecordedSteerV1,
  type RecordedStepKindV1,
  type RecordedStepProducerV1,
  type RecordedStepV1,
} from './recordedAutomationTypes';
import { recordedShapeCellsV1 } from './recordedShape';

/** One automation, as `canonicalStableJson` sees it (200 KB, decision 1). */
export const RECORDED_AUTOMATION_JSON_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 32,
  maxNodes: 50_000,
  maxStringCodeUnits: LIMITS.maxJsonBytes,
  maxUtf8Bytes: LIMITS.maxJsonBytes,
});

/** Refusal code shared with the recipe ingestion paths (ADR 0030). */
export const RECORDED_MINTED_STEP_REFUSAL_CODE = 'minted-step-not-ingestible';

export type RecordedAutomationParseResult =
  | { readonly ok: true; readonly automation: RecordedAutomationV1 }
  | { readonly ok: false; readonly errors: readonly string[] };

export type RecordedAutomationImportResult =
  | { readonly status: 'imported'; readonly automation: RecordedAutomationV1; readonly requiresTrialBeforeSave: true }
  | { readonly status: 'refused'; readonly errors: readonly string[] };

type ParseMode = 'stored' | 'import';

const PRODUCER_SET = new Set<string>(RECORDED_STEP_PRODUCERS);
const ROLE_SET = new Set<string>(ROLE_NAMES.filter((role) => role !== 'capability-mask'));
const ANCHORS = new Set<AutomationCanvasAnchor>([
  'top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right',
]);
const LAYER_STYLES = ['drop-shadow', 'inner-shadow', 'outer-glow', 'inner-glow', 'bevel-emboss', 'stroke', 'color-overlay', 'gradient-overlay'] as const satisfies readonly LayerStyleType[];
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
// C0, DEL and C1 controls. Line breaks in steering text are normalised to spaces before storage.
// eslint-disable-next-line no-control-regex -- the pattern exists to find control characters
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
// eslint-disable-next-line no-control-regex -- the pattern exists to find control characters
const CONTROL_CHARACTERS_GLOBAL = /[\u0000-\u001f\u007f-\u009f]/g;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
const ANSWER_VALUE_KEY = /^[a-zA-Z][a-zA-Z0-9]{0,31}$/;

/** Which binding kinds each step kind may carry (a frame only reframes, an anchor only places a document step). */
const BINDINGS_FOR_KIND: Readonly<Record<RecordedStepKindV1, ReadonlySet<RecordedBindingV1['kind']>>> = {
  'role-layer': new Set(['role', 'relative-box', 'literal']),
  reframe: new Set(['frame', 'relative-box', 'literal']),
  document: new Set(['anchor', 'relative-box', 'literal']),
  crop: new Set(['literal']),
  canvas: new Set(['literal']),
};

class Refusal extends Error {}

function refuse(path: string, message: string): never {
  throw new Refusal(path + ': ' + message);
}

function exact(value: unknown, path: string, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!isPlainRecord(value)) refuse(path, 'must be an object.');
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) refuse(path, 'has an unknown field "' + key + '".');
  }
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) refuse(path, 'is missing "' + key + '".');
  }
  return value;
}

function list(value: unknown, path: string, max: number): readonly unknown[] {
  if (!Array.isArray(value)) refuse(path, 'must be a list.');
  if (value.length > max) refuse(path, 'has more than ' + max.toString() + ' entries.');
  return value;
}

function id(value: unknown, path: string): string {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) refuse(path, 'must be a short id.');
  return value;
}

function text(value: unknown, path: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string') refuse(path, 'must be text.');
  if (value.length > max) refuse(path, 'is longer than ' + max.toString() + ' characters.');
  if (CONTROL_CHARACTERS.test(value)) refuse(path, 'contains control characters.');
  if (!allowEmpty && value.trim().length === 0) refuse(path, 'must not be empty.');
  return value;
}

function int(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    refuse(path, 'must be a whole number from ' + min.toString() + ' to ' + max.toString() + '.');
  }
  return value;
}

function finite(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    refuse(path, 'must be a number from ' + min.toString() + ' to ' + max.toString() + '.');
  }
  return value;
}

function fraction(value: unknown, path: string): number {
  return finite(value, path, LIMITS.minFraction, LIMITS.maxFraction);
}

function oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    refuse(path, 'must be one of ' + allowed.join(', ') + '.');
  }
  return value as T;
}

/**
 * Line breaks and tabs become spaces; every other control character is
 * removed. Length is not cut: the caller refuses text over 500 characters
 * rather than silently dropping the person's words.
 */
export function normalizeRecordedSteerTextV1(value: string): string {
  return value.replace(/[\t\n\r]/g, ' ').replace(CONTROL_CHARACTERS_GLOBAL, '');
}

// ── Role-tier carriers (parsed by parseRoleProgram) ─────────────────────

function carrierProgram(pre: readonly unknown[], reframe: unknown): unknown {
  return {
    schema: ROLE_PROGRAM_SCHEMA,
    templateId: 'recorded-step',
    name: 'Recorded step',
    description: '',
    execution: 'device-local',
    parameters: [],
    pre,
    reframe,
    post: [],
    policies: { personProtection: 'fail-closed', browserFallback: 'degrade' },
  };
}

function parseRoleLayerLiteral(value: unknown, path: string): RoleLayer {
  const program = parseRoleProgram(carrierProgram([value], null));
  const layer = program?.pre[0];
  if (!layer) refuse(path, 'is not a valid layer step.');
  return layer;
}

function parseReframeLiteral(value: unknown, path: string): RoleReframeSpec {
  const reframe = parseRoleProgram(carrierProgram([], value))?.reframe;
  if (!reframe) refuse(path, 'is not a valid framing step.');
  return reframe;
}

function parseMatteExpr(value: unknown, path: string): RoleMatteExpr {
  // A frame's `subject` is a RoleMatteExpr; the 16 px square is only the carrier.
  const reframe = parseRoleProgram(carrierProgram([], {
    kind: 'frame', width: 16, height: 16, square: true, margin: null, marginPixels: null, padding: 'auto', subject: value,
  }))?.reframe;
  if (!reframe || reframe.kind !== 'frame' || !reframe.subject) refuse(path, 'is not a valid area.');
  return reframe.subject;
}

// ── Document-tier literals (validated by validateAutomationRecipe) ──────

function isCapturedLookStep(step: Record<string, unknown>): boolean {
  return step.type === 'apply-look-preset'
    && (Object.prototype.hasOwnProperty.call(step, 'snapshot') || Object.prototype.hasOwnProperty.call(step, 'snapshotDigest'));
}

/**
 * Copy of `producerAllowsStep` (`historyRecipeMintWitness.ts`) for the step
 * types ADR 0030 reserves to the local mint. A stored minted step whose
 * producer the mint never pairs with that type is refused.
 */
function producerMayCarryReservedStep(producer: RecordedStepProducerV1, step: Record<string, unknown>): boolean {
  return (producer === 'agent-add-effect' || producer === 'minted-recipe-replay' || producer === 'operator-add-effect') && step.type === 'minted-effect-add'
    || (producer === 'agent-add-adjustment' || producer === 'minted-recipe-replay' || producer === 'operator-add-adjustment') && step.type === 'minted-adjustment-add'
    || (producer === 'agent-layer-properties' || producer === 'minted-recipe-replay' || producer === 'operator-layer-properties') && step.type === 'minted-layer-property'
    || producer === 'agent-portable-look' && isCapturedLookStep(step)
      && Object.prototype.hasOwnProperty.call(step, 'snapshot') && Object.prototype.hasOwnProperty.call(step, 'snapshotDigest');
}

function parseDocumentLiteral(value: unknown, path: string, producer: RecordedStepProducerV1, mode: ParseMode): AutomationRecipeStep {
  if (!isPlainRecord(value) || typeof value.type !== 'string') refuse(path, 'is not a valid document step.');
  if (mode === 'import') {
    const ingestion = automationRecipeMintedStepIngestionErrors({ steps: [value] });
    if (ingestion.length > 0) {
      refuse(path, RECORDED_MINTED_STEP_REFUSAL_CODE + ': this step can only come from a recording made in this app, not from a file.');
    }
  }
  const minted = isAutomationMintedStepType(value.type);
  const reserved = minted || isCapturedLookStep(value);
  if (reserved && !producerMayCarryReservedStep(producer, value)) {
    refuse(path, RECORDED_MINTED_STEP_REFUSAL_CODE + ': producer "' + producer + '" does not mint "' + value.type + '" steps.');
  }
  const carrier = {
    id: 'recorded-step',
    name: 'Recorded step',
    description: 'Recorded step',
    loop: 'product-cleanup',
    tags: minted ? [AUTOMATION_MINTED_RECIPE_TAG] : [],
    steps: [value],
  };
  const validation = validateAutomationRecipe(carrier);
  if (!validation.ok) refuse(path, 'is not a valid document step (' + validation.errors.join(' ') + ')');
  const cloned = cloneAutomationRecipe(carrier as AutomationRecipe).steps[0];
  if (!cloned) refuse(path, 'is not a valid document step.');
  return cloned;
}

function parseCropLiteral(value: unknown, path: string): RecordedCropV1 {
  const rec = exact(value, path, ['x', 'y', 'width', 'height', 'of'], ['angle']);
  const of = exact(rec.of, path + '.of', ['width', 'height']);
  const photo = {
    width: int(of.width, path + '.of.width', 1, ROLE_PROGRAM_LIMITS.maxDimension),
    height: int(of.height, path + '.of.height', 1, ROLE_PROGRAM_LIMITS.maxDimension),
  };
  const x = int(rec.x, path + '.x', 0, photo.width - 1), y = int(rec.y, path + '.y', 0, photo.height - 1);
  return {
    x, y,
    width: int(rec.width, path + '.width', 1, photo.width - x),
    height: int(rec.height, path + '.height', 1, photo.height - y),
    ...(rec.angle !== undefined ? { angle: finite(rec.angle, path + '.angle', -MAX_STRAIGHTEN, MAX_STRAIGHTEN) } : {}),
    of: photo,
  };
}

function parseCanvasSide(value: unknown, path: string): CanvasSideAsk {
  const rec = exact(value, path, [], ['px', 'share', 'add', 'addShare', 'follows']), max = ROLE_PROGRAM_LIMITS.maxDimension;
  if (Object.keys(rec).length !== 1) refuse(path, 'must ask for one thing.');
  if (rec.px !== undefined) return { px: int(rec.px, path + '.px', 1, max) };
  if (rec.share !== undefined) return { share: finite(rec.share, path + '.share', 1 / max, max) };
  if (rec.add !== undefined) return { add: int(rec.add, path + '.add', 0, max) };
  if (rec.addShare !== undefined) return { addShare: finite(rec.addShare, path + '.addShare', 0, max) };
  if (rec.follows !== true) refuse(path + '.follows', 'must be true.');
  return { follows: true };
}

function parseRgb(value: unknown, path: string): Rgb {
  const rgb = list(value, path, 3);
  if (rgb.length !== 3) refuse(path, 'must have three channels.');
  return [int(rgb[0], path + '[0]', 0, 255), int(rgb[1], path + '[1]', 0, 255), int(rgb[2], path + '[2]', 0, 255)];
}

function parseCanvasLiteral(value: unknown, path: string): RecordedCanvasV1 {
  const rec = exact(value, path, ['width', 'height', 'of', 'anchor', 'asked']);
  const of = exact(rec.of, path + '.of', ['width', 'height']), asked = exact(rec.asked, path + '.asked', ['width', 'height'], ['shape', 'fill']);
  const side = (size: unknown, at: string) => int(size, path + at, 1, ROLE_PROGRAM_LIMITS.maxDimension);
  if (typeof rec.anchor !== 'string' || !ANCHORS.has(rec.anchor as AutomationCanvasAnchor)) refuse(path + '.anchor', 'is not one of the nine anchor points.');
  const width = parseCanvasSide(asked.width, path + '.asked.width'), height = parseCanvasSide(asked.height, path + '.asked.height');
  if ('follows' in width && 'follows' in height) refuse(path + '.asked', 'must say a size.');
  const shape = asked.shape === undefined ? null : list(asked.shape, path + '.asked.shape', 2).map((part) => int(part, path + '.asked.shape', 1, 100));
  if (shape && shape.length !== 2) refuse(path + '.asked.shape', 'must have two sides.');
  return {
    width: side(rec.width, '.width'), height: side(rec.height, '.height'),
    of: { width: side(of.width, '.of.width'), height: side(of.height, '.of.height') },
    anchor: rec.anchor as AutomationCanvasAnchor,
    asked: { width, height, ...(shape ? { shape: [shape[0]!, shape[1]!] as const } : {}),
      ...(asked.fill !== undefined ? { fill: asked.fill === 'edge' ? 'edge' as const : parseRgb(asked.fill, path + '.asked.fill') } : {}) },
  };
}

/** What a place holds beside the parts of its own kind. */
const PLACE_KEYS = ['angle', 'opacity', 'blendMode', 'styles'] as const;

function parsePlace(rec: Record<string, unknown>, path: string): RecordedPlaceV1 {
  const max = LIMITS.maxCanvasPx, of = exact(rec.of, path + '.of', ['width', 'height']), box = exact(rec.box, path + '.box', ['x', 'y', 'width', 'height']);
  const styles = rec.styles === undefined ? null : list(rec.styles, path + '.styles', LIMITS.maxLayerStyles).map((entry, index) => {
    const at = path + '.styles[' + index.toString() + ']', style = exact(entry, at, ['type', 'params']);
    if (!isPlainRecord(style.params) || Object.keys(style.params).length > 32) refuse(at + '.params', 'is not a list of settings.');
    const params = Object.fromEntries(Object.entries(style.params).map(([key, value]) => [text(key, at + '.params', 40),
      typeof value === 'number' ? finite(value, at + '.params.' + key, -1e6, 1e6) : typeof value === 'boolean' ? value : text(value, at + '.params.' + key, 256, true)]));
    return { type: oneOf(style.type, at + '.type', LAYER_STYLES), params };
  });
  if (rec.blendMode !== undefined && (typeof rec.blendMode !== 'string' || !/^[a-z][a-z-]{0,31}$/.test(rec.blendMode))) refuse(path + '.blendMode', 'is not a blend mode.');
  return {
    of: { width: int(of.width, path + '.of.width', 1, max), height: int(of.height, path + '.of.height', 1, max) },
    box: { x: finite(box.x, path + '.box.x', -max, max), y: finite(box.y, path + '.box.y', -max, max),
      width: finite(box.width, path + '.box.width', 1, 2 * max), height: finite(box.height, path + '.box.height', 1, 2 * max) },
    ...(rec.angle !== undefined ? { angle: finite(rec.angle, path + '.angle', -7, 7) } : {}),
    ...(rec.opacity !== undefined ? { opacity: finite(rec.opacity, path + '.opacity', 0, 1) } : {}),
    ...(rec.blendMode !== undefined ? { blendMode: rec.blendMode as BlendMode } : {}),
    ...(styles ? { styles } : {}),
  };
}

/** As the editor's own readers of a saved text: what they would drop or change is refused here. */
function parseLettering(value: unknown, path: string, content: string): RecordedLetteringV1 {
  const rec = exact(value, path, ['fontFamily', 'fontSize', 'letterSpacing', 'lineHeight'],
    ['align', 'fontWeight', 'fontStretch', 'boxWidth', 'boxHeight', 'overflow', 'runs', 'paragraphs', ...TEXT_TYPOGRAPHY_DEFAULT_FIELDS]);
  const max = LIMITS.maxCanvasPx, fontFamily = sanitizeCssFontFamily(rec.fontFamily), typography = parseTextTypographyDefaults(rec);
  if (!fontFamily || fontFamily !== rec.fontFamily) refuse(path + '.fontFamily', 'is not a list of fonts.');
  for (const key of TEXT_TYPOGRAPHY_DEFAULT_FIELDS) if (rec[key] !== undefined && typography[key] === undefined) refuse(path + '.' + key, 'is not valid.');
  const plain = (part: unknown) => canonicalStableJson(part, RECORDED_AUTOMATION_JSON_BUDGET);
  const asKept = <T>(kept: T | undefined, own: unknown, at: string): T | undefined => {
    if (own !== undefined && (kept === undefined || plain(kept) !== plain(own))) refuse(path + at, 'does not belong to these words.');
    return kept;
  };
  const runs = asKept(normalizeTextRuns(content, rec.runs), rec.runs, '.runs'), paragraphs = asKept(normalizeTextParagraphs(content, rec.paragraphs), rec.paragraphs, '.paragraphs');
  const optional = <K extends string>(key: K, parse: (own: unknown, at: string) => unknown) => (rec[key] === undefined ? {} : { [key]: parse(rec[key], path + '.' + key) });
  return {
    fontFamily,
    fontSize: finite(rec.fontSize, path + '.fontSize', 1, 2_000),
    letterSpacing: finite(rec.letterSpacing, path + '.letterSpacing', -1_000, 1_000),
    lineHeight: finite(rec.lineHeight, path + '.lineHeight', 0.1, 10),
    ...typography,
    ...optional('align', (own, at) => oneOf(own, at, ['justify'] as const)),
    ...optional('fontWeight', (own, at) => finite(own, at, 1, 1_000)),
    ...optional('fontStretch', (own, at) => finite(own, at, 50, 200)),
    ...optional('boxWidth', (own, at) => finite(own, at, 1, max)),
    ...optional('boxHeight', (own, at) => finite(own, at, 1, max)),
    ...optional('overflow', (own, at) => oneOf(own, at, ['visible', 'clip', 'auto-fit'] as const)),
    ...(runs ? { runs } : {}),
    ...(paragraphs ? { paragraphs } : {}),
  };
}

/** A PNG file in base64, from its first bytes on. */
const PNG_BASE64 = /^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/;

function parsePutOn(value: unknown, path: string, step: AutomationRecipeStep): RecordedPutOnV1 {
  const max = LIMITS.maxCanvasPx;
  if (step.type === 'operator-note') {
    const rec = exact(value, path, ['of', 'box', 'png', 'size'], PLACE_KEYS), size = exact(rec.size, path + '.size', ['width', 'height']);
    if (typeof rec.png !== 'string' || rec.png.length > LIMITS.maxPictureChars || rec.png.length % 4 !== 0 || !PNG_BASE64.test(rec.png)) refuse(path + '.png', 'is not a picture.');
    return { ...parsePlace(rec, path), png: rec.png, size: { width: finite(size.width, path + '.size.width', 1, 2 * max), height: finite(size.height, path + '.size.height', 1, 2 * max) } };
  }
  if (step.type !== 'add-text-layer') refuse(path, 'belongs to a text or a picture.');
  const rec = exact(value, path, ['of', 'box', 'at', 'lettering'], PLACE_KEYS), at = exact(rec.at, path + '.at', ['x', 'y']);
  return {
    ...parsePlace(rec, path),
    at: { x: finite(at.x, path + '.at.x', -max, max), y: finite(at.y, path + '.at.y', -max, max) },
    lettering: parseLettering(rec.lettering, path + '.lettering', step.text.content),
  };
}

function parseLookCopy(value: unknown, path: string): RecordedLookCopyV1 {
  const rec = exact(value, path, ['name', 'nodes']);
  const name = text(rec.name, path + '.name', LIMITS.maxNameChars);
  const rawNodes = list(rec.nodes, path + '.nodes', LIMITS.maxLookParts);
  if (rawNodes.length === 0) refuse(path + '.nodes', 'must have at least one adjustment.');
  const nodes = rawNodes.map((entry, index): RecordedLookCopyNodeV1 => {
    const here = path + '.nodes[' + index.toString() + ']';
    const item = exact(entry, here, ['type', 'params'], ['opacity', 'enabled']);
    if (item.enabled !== undefined && typeof item.enabled !== 'boolean') refuse(here + '.enabled', 'must be true or false.');
    const layer = parseRoleLayerLiteral({
      id: 'part', kind: 'adjust', intent: 'Part of a Look', where: { role: 'full-frame' },
      node: { type: item.type, params: item.params, ...(item.opacity !== undefined ? { opacity: item.opacity } : {}) },
    }, here);
    if (layer.kind !== 'adjust' || layer.node.type === '3d-lut') refuse(here, 'is not a supported Look adjustment.');
    return { ...layer.node, ...(item.enabled !== undefined ? { enabled: item.enabled } : {}) };
  });
  return { name, nodes };
}

function parseLookLeft(value: unknown, path: string, step: AutomationRecipeStep): RecordedLookLeftV1 {
  if (step.type !== 'apply-look-preset' || step.snapshot !== undefined) refuse(path, 'belongs to a Look.');
  const rec = exact(value, path, [], ['strength', 'parts', 'preset']);
  const parts = rec.parts === undefined ? null : list(rec.parts, path + '.parts', LIMITS.maxLookParts).map((entry, index): RecordedLookPartV1 => {
    const here = path + '.parts[' + index.toString() + ']', part = exact(entry, here, ['at', 'node']), at = int(part.at, here + '.at', 0, LIMITS.maxLookParts - 1);
    if (part.node === null) return { at, node: null };
    const layer = parseRoleLayerLiteral({ id: 'part', kind: 'adjust', intent: 'Part of a Look', where: { role: 'full-frame' }, node: part.node }, here + '.node');
    return { at, node: layer.kind === 'adjust' ? layer.node : null };
  });
  const preset = rec.preset === undefined ? null : parseLookCopy(rec.preset, path + '.preset');
  return {
    ...(rec.strength !== undefined ? { strength: finite(rec.strength, path + '.strength', 0, 1) } : {}),
    ...(parts ? { parts } : {}),
    ...(preset ? { preset } : {}),
  };
}

function parseShape(value: unknown, path: string): RecordedShapeV1 {
  const rec = exact(value, path, ['columns', 'rows', 'runs'], ['sharp']);
  if (typeof rec.runs !== 'string' || rec.runs.length > LIMITS.maxShapeChars) refuse(path + '.runs', 'is not a shape.');
  if (rec.sharp !== undefined && rec.sharp !== true) refuse(path + '.sharp', 'must be true.');
  const shape = { columns: int(rec.columns, path + '.columns', 1, LIMITS.maxShapeCells), rows: int(rec.rows, path + '.rows', 1, LIMITS.maxShapeCells), runs: rec.runs,
    ...(rec.sharp === true ? { sharp: true as const } : {}) };
  if (!recordedShapeCellsV1(shape)) refuse(path + '.runs', 'is not a shape.');
  return shape;
}

// ── Bindings ────────────────────────────────────────────────────────────

function parseReference(value: unknown, path: string): RecordedReferenceV1 {
  if (value === 'canvas') return 'canvas';
  const rec = exact(value, path, ['role']);
  if (typeof rec.role !== 'string' || !ROLE_SET.has(rec.role)) refuse(path + '.role', 'is not a known part of a photo.');
  return { role: rec.role as RecordedRoleNameV1 };
}

function parseFindQuery(value: Record<string, unknown>, path: string): RecordedFindQueryV1 {
  if (value.kind !== 'find') refuse(path + '.kind', 'must be "find".');
  const rec = exact(value, path, ['kind', 'noun', 'count']);
  if (typeof rec.noun !== 'string' || !RECORDED_NOUN_PATTERN.test(rec.noun)) refuse(path + '.noun', 'must be a short lower-case name.');
  if (rec.noun.trim().split(/\s+/).length > LIMITS.maxNounWords) refuse(path + '.noun', 'must be at most three words.');
  return { kind: 'find', noun: rec.noun, count: oneOf(rec.count, path + '.count', ['one', 'all'] as const) };
}

export function parseRecordedBindingV1(value: unknown, path: string, stepKind: RecordedStepKindV1): RecordedBindingV1 {
  if (!isPlainRecord(value)) refuse(path, 'must be an object.');
  const kind = oneOf(value.kind, path + '.kind', ['role', 'relative-box', 'anchor', 'frame', 'literal'] as const);
  if (!BINDINGS_FOR_KIND[stepKind].has(kind)) refuse(path, '"' + kind + '" cannot place a ' + stepKind + ' step.');
  switch (kind) {
    case 'role': {
      const rec = exact(value, path, ['kind', 'where']);
      const where = isPlainRecord(rec.where) && Object.prototype.hasOwnProperty.call(rec.where, 'kind')
        ? parseFindQuery(rec.where, path + '.where')
        : parseMatteExpr(rec.where, path + '.where');
      return { kind: 'role', where };
    }
    case 'relative-box': {
      const rec = exact(value, path, ['kind', 'of', 'x0', 'y0', 'x1', 'y1']);
      const box = {
        kind: 'relative-box' as const,
        of: parseReference(rec.of, path + '.of'),
        x0: fraction(rec.x0, path + '.x0'),
        y0: fraction(rec.y0, path + '.y0'),
        x1: fraction(rec.x1, path + '.x1'),
        y1: fraction(rec.y1, path + '.y1'),
      };
      if (box.x1 <= box.x0 || box.y1 <= box.y0) refuse(path, 'must have a positive width and height.');
      return box;
    }
    case 'anchor': {
      const rec = exact(value, path, ['kind', 'of', 'anchor', 'offsetX', 'offsetY', 'size']);
      if (typeof rec.anchor !== 'string' || !ANCHORS.has(rec.anchor as AutomationCanvasAnchor)) refuse(path + '.anchor', 'is not one of the nine anchor points.');
      const size = fraction(rec.size, path + '.size');
      if (size <= 0) refuse(path + '.size', 'must be larger than 0.');
      return {
        kind: 'anchor',
        of: parseReference(rec.of, path + '.of'),
        anchor: rec.anchor as AutomationCanvasAnchor,
        offsetX: fraction(rec.offsetX, path + '.offsetX'),
        offsetY: fraction(rec.offsetY, path + '.offsetY'),
        size,
      };
    }
    case 'frame': {
      const rec = exact(value, path, ['kind', 'frame']);
      const frame = parseReframeLiteral(rec.frame, path + '.frame');
      if (frame.kind !== 'frame') refuse(path + '.frame', 'must be a frame around the subject.');
      return { kind: 'frame', frame };
    }
    case 'literal':
      exact(value, path, ['kind']);
      return { kind: 'literal' };
  }
}

// ── Steps, steering, constraints, compiled ──────────────────────────────

function parseStep(value: unknown, path: string, mode: ParseMode): RecordedStepV1 {
  const rec = exact(value, path, ['id', 'say', 'from', 'kind', 'literal', 'binding', 'status'], ['candidates', 'placed', 'look', 'shape']);
  const from = exact(rec.from, path + '.from', ['historyIndex', 'producer']);
  if (typeof from.producer !== 'string' || !PRODUCER_SET.has(from.producer)) refuse(path + '.from.producer', 'is not a known recorder.');
  const producer = from.producer as RecordedStepProducerV1;
  const kind = oneOf(rec.kind, path + '.kind', ['role-layer', 'reframe', 'document', 'crop', 'canvas'] as const);
  if (rec.placed !== undefined && kind !== 'document') refuse(path + '.placed', 'belongs to a text or a picture.');
  if (rec.look !== undefined && kind !== 'document') refuse(path + '.look', 'belongs to a Look.');
  if (rec.shape !== undefined && kind !== 'role-layer') refuse(path + '.shape', 'belongs to an adjustment.');
  const base = {
    id: id(rec.id, path + '.id'),
    say: text(rec.say, path + '.say', LIMITS.maxSayChars),
    from: { historyIndex: int(from.historyIndex, path + '.from.historyIndex', 0, LIMITS.maxHistoryIndex), producer },
    binding: parseRecordedBindingV1(rec.binding, path + '.binding', kind),
    ...(rec.candidates !== undefined
      ? { candidates: list(rec.candidates, path + '.candidates', LIMITS.maxCandidates).map((candidate, index) => parseRecordedBindingV1(candidate, path + '.candidates[' + index.toString() + ']', kind)) }
      : {}),
    status: oneOf(rec.status, path + '.status', ['decided', 'needs-decision', 'cannot-repeat'] as const),
  };
  switch (kind) {
    case 'role-layer': return { ...base, kind, literal: parseRoleLayerLiteral(rec.literal, path + '.literal'), ...(rec.shape !== undefined ? { shape: parseShape(rec.shape, path + '.shape') } : {}) };
    case 'reframe': return { ...base, kind, literal: parseReframeLiteral(rec.literal, path + '.literal') };
    case 'document': {
      const literal = parseDocumentLiteral(rec.literal, path + '.literal', producer, mode);
      return { ...base, kind, literal, ...(rec.placed !== undefined ? { placed: parsePutOn(rec.placed, path + '.placed', literal) } : {}),
        ...(rec.look !== undefined ? { look: parseLookLeft(rec.look, path + '.look', literal) } : {}) };
    }
    case 'crop': return { ...base, kind, literal: parseCropLiteral(rec.literal, path + '.literal') };
    case 'canvas': return { ...base, kind, literal: parseCanvasLiteral(rec.literal, path + '.literal') };
  }
}

function parseSteer(value: unknown, path: string): RecordedSteerV1 | null {
  if (value === null) return null;
  const rec = exact(value, path, ['text', 'history']);
  return {
    text: text(rec.text, path + '.text', LIMITS.maxSteerChars, true),
    history: list(rec.history, path + '.history', LIMITS.maxSteerHistory)
      .map((entry, index) => text(entry, path + '.history[' + index.toString() + ']', LIMITS.maxSteerChars)),
  };
}

function stepOfKind(steps: readonly RecordedStepV1[], stepId: unknown, path: string, kinds?: readonly RecordedStepKindV1[]): RecordedStepV1 {
  const step = steps.find((candidate) => candidate.id === stepId);
  if (!step) refuse(path, 'names a step that is not in this automation.');
  if (kinds && !kinds.includes(step.kind)) refuse(path, 'names a step of the wrong kind.');
  return step;
}

function parseConstraint(value: unknown, path: string, steps: readonly RecordedStepV1[]): RecordedConstraintV1 {
  if (!isPlainRecord(value)) refuse(path, 'must be an object.');
  const kind = oneOf(value.kind, path + '.kind', ['hold-if', 'policy', 'pin', 'frame', 'tone', 'unmapped'] as const);
  switch (kind) {
    case 'hold-if': {
      if (value.role === 'person') {
        const rec = exact(value, path, ['kind', 'role', 'present']);
        if (rec.present !== true) refuse(path + '.present', 'must be true.');
        return { kind: 'hold-if', role: 'person', present: true };
      }
      const rec = exact(value, path, ['kind', 'role', 'count']);
      if (rec.role !== 'subject' || rec.count !== 'more-than-one') refuse(path, 'is not a known hold rule.');
      return { kind: 'hold-if', role: 'subject', count: 'more-than-one' };
    }
    case 'policy': {
      const rec = exact(value, path, ['kind'], ['logos', 'shadow', 'maxEnlargement', 'whenTooSmall']);
      if (Object.keys(rec).length < 2) refuse(path, 'must set at least one rule.');
      return {
        kind: 'policy',
        ...(rec.logos !== undefined ? { logos: oneOf(rec.logos, path + '.logos', ['keep', 'remove'] as const) } : {}),
        ...(rec.shadow !== undefined ? { shadow: oneOf(rec.shadow, path + '.shadow', ['keep', 'remove', 'add'] as const) } : {}),
        ...(rec.maxEnlargement !== undefined
          ? { maxEnlargement: finite(rec.maxEnlargement, path + '.maxEnlargement', ROLE_PROGRAM_LIMITS.minEnlargement, ROLE_PROGRAM_LIMITS.maxEnlargement) }
          : {}),
        ...(rec.whenTooSmall !== undefined ? { whenTooSmall: oneOf(rec.whenTooSmall, path + '.whenTooSmall', ['needs-check', 'keep-size'] as const) } : {}),
      };
    }
    case 'pin': {
      if (Object.prototype.hasOwnProperty.call(value, 'color')) {
        const rec = exact(value, path, ['kind', 'stepId', 'color']);
        stepOfKind(steps, rec.stepId, path + '.stepId', ['role-layer']);
        const color = exact(rec.color, path + '.color', ['kind', 'rgb']);
        if (color.kind !== 'explicit') refuse(path + '.color.kind', 'must be "explicit".');
        return { kind: 'pin', stepId: rec.stepId as string, color: { kind: 'explicit', rgb: parseRgb(color.rgb, path + '.color.rgb') } };
      }
      const rec = exact(value, path, ['kind', 'stepId', 'binding']);
      const step = stepOfKind(steps, rec.stepId, path + '.stepId');
      const binding = parseRecordedBindingV1(rec.binding, path + '.binding', step.kind);
      // After a frame a box has only the output canvas to land on; a part box there would run at the part's old place.
      const frameAt = steps.findIndex((candidate) => candidate.kind === 'reframe' && candidate.status !== 'cannot-repeat');
      if (binding.kind === 'relative-box' && binding.of !== 'canvas' && frameAt >= 0 && steps.indexOf(step) > frameAt) {
        refuse(path + '.binding', 'cannot place a step after the frame on a part; place it on the canvas.');
      }
      return { kind: 'pin', stepId: step.id, binding };
    }
    case 'frame': {
      const rec = exact(value, path, ['kind', 'width', 'height', 'margin']);
      return {
        kind: 'frame',
        width: int(rec.width, path + '.width', 16, ROLE_PROGRAM_LIMITS.maxDimension),
        height: int(rec.height, path + '.height', 16, ROLE_PROGRAM_LIMITS.maxDimension),
        margin: finite(rec.margin, path + '.margin', ROLE_PROGRAM_LIMITS.minMargin, ROLE_PROGRAM_LIMITS.maxMargin),
      };
    }
    case 'tone': {
      const rec = exact(value, path, ['kind', 'toneSync'], ['stepId']);
      if (rec.toneSync !== 'set-median') refuse(path + '.toneSync', 'must be "set-median".');
      if (rec.stepId !== undefined) stepOfKind(steps, rec.stepId, path + '.stepId', ['role-layer']);
      return { kind: 'tone', toneSync: 'set-median', ...(rec.stepId !== undefined ? { stepId: rec.stepId as string } : {}) };
    }
    case 'unmapped': {
      const rec = exact(value, path, ['kind', 'text']);
      return { kind: 'unmapped', text: text(rec.text, path + '.text', LIMITS.maxSteerChars) };
    }
  }
}

function parseAnswer(value: unknown, path: string, steps: readonly RecordedStepV1[]): CompileAnswerV1 {
  const rec = exact(value, path, ['answers'], ['constraints']);
  const answers = list(rec.answers, path + '.answers', LIMITS.maxSteps).map((entry, index) => {
    const at = path + '.answers[' + index.toString() + ']';
    const answer = exact(entry, at, ['stepId', 'choice'], ['noun', 'say']);
    const step = stepOfKind(steps, answer.stepId, at + '.stepId');
    if (answer.noun !== undefined && (typeof answer.noun !== 'string' || !RECORDED_NOUN_PATTERN.test(answer.noun))) refuse(at + '.noun', 'must be a short lower-case name.');
    return {
      stepId: step.id,
      choice: int(answer.choice, at + '.choice', 0, LIMITS.maxCandidates - 1),
      ...(answer.noun !== undefined ? { noun: answer.noun as string } : {}),
      ...(answer.say !== undefined ? { say: text(answer.say, at + '.say', LIMITS.maxAnswerSayChars) } : {}),
    };
  });
  if (rec.constraints === undefined) return { answers };
  const constraints = list(rec.constraints, path + '.constraints', LIMITS.maxConstraints).map((entry, index) => {
    const at = path + '.constraints[' + index.toString() + ']';
    const item = exact(entry, at, ['phraseIndex', 'template', 'values']);
    if (!isPlainRecord(item.values)) refuse(at + '.values', 'must be an object.');
    const keys = Object.keys(item.values);
    if (keys.length > LIMITS.maxAnswerValueKeys) refuse(at + '.values', 'has too many entries.');
    const values: Record<string, number | string | boolean> = {};
    for (const key of keys) {
      if (!ANSWER_VALUE_KEY.test(key)) refuse(at + '.values', 'has an invalid name.');
      const entryValue = item.values[key];
      if (typeof entryValue === 'boolean') values[key] = entryValue;
      else if (typeof entryValue === 'number' && Number.isFinite(entryValue)) values[key] = entryValue;
      else values[key] = text(entryValue, at + '.values.' + key, LIMITS.maxAnswerSayChars);
    }
    return {
      phraseIndex: int(item.phraseIndex, at + '.phraseIndex', 0, LIMITS.maxConstraints - 1),
      template: int(item.template, at + '.template', 0, 31),
      values,
    };
  });
  return { answers, constraints };
}

function parseCompiled(value: unknown, path: string, steps: readonly RecordedStepV1[], mode: ParseMode): RecordedCompiledV1 {
  const rec = exact(value, path, ['roleProgram', 'documentSteps'], ['cacheKey', 'answer']);
  let roleProgram = null as RoleProgram | null;
  if (rec.roleProgram !== null) {
    roleProgram = parseRoleProgram(rec.roleProgram);
    if (!roleProgram) refuse(path + '.roleProgram', 'is not a valid program.');
  }
  const documentSteps = list(rec.documentSteps, path + '.documentSteps', LIMITS.maxSteps).map((entry, index): RecordedDocumentStepV1 => {
    const at = path + '.documentSteps[' + index.toString() + ']';
    const item = exact(entry, at, ['stepId', 'step', 'binding'], ['placed', 'look']);
    const step = stepOfKind(steps, item.stepId, at + '.stepId', ['document']), literal = parseDocumentLiteral(item.step, at + '.step', step.from.producer, mode);
    return {
      stepId: step.id,
      step: literal,
      binding: parseRecordedBindingV1(item.binding, at + '.binding', 'document'),
      ...(item.placed !== undefined ? { placed: parsePutOn(item.placed, at + '.placed', literal) } : {}),
      ...(item.look !== undefined ? { look: parseLookLeft(item.look, at + '.look', literal) } : {}),
    };
  });
  if (rec.cacheKey !== undefined && (typeof rec.cacheKey !== 'string' || !SHA256_HEX.test(rec.cacheKey))) refuse(path + '.cacheKey', 'must be a sha256 digest.');
  return {
    roleProgram,
    documentSteps,
    ...(rec.cacheKey !== undefined ? { cacheKey: rec.cacheKey as string } : {}),
    ...(rec.answer !== undefined ? { answer: parseAnswer(rec.answer, path + '.answer', steps) } : {}),
  };
}

const MAX_ROLE_LAYER_ID_LENGTH = 80;

function nextUniqueLayerId(base: string, used: ReadonlySet<string>): string {
  for (let suffixNumber = 2; ; suffixNumber += 1) {
    const suffix = '-' + suffixNumber.toString();
    const candidate = base.slice(0, MAX_ROLE_LAYER_ID_LENGTH - suffix.length) + suffix;
    if (!used.has(candidate)) return candidate;
  }
}

/**
 * Multi-keep recordings from `generalizeKeptLayerProgramStepsV1` can carry two
 * `role-layer` steps with the same `literal.id`, which later causes
 * `parseRoleProgram` to drop the entire compiled program. Rename duplicates
 * deterministically at parse (preserving every existing saved file) and keep
 * `patch.over` pointed at a renamed parent from the same recorded History entry.
 */
function dedupeRoleLayerIds(steps: readonly RecordedStepV1[]): readonly RecordedStepV1[] {
  const reserved = new Set<string>();
  let hasDuplicate = false;
  for (const step of steps) {
    if (step.kind !== 'role-layer') continue;
    if (reserved.has(step.literal.id)) hasDuplicate = true;
    reserved.add(step.literal.id);
  }
  if (!hasDuplicate) return steps;

  const seen = new Set<string>();
  const groupRenames = new Map<string, Map<string, string>>();
  return steps.map((step) => {
    if (step.kind !== 'role-layer') return step;
    const originalId = step.literal.id;
    let assignedId = originalId;
    if (seen.has(originalId)) {
      assignedId = nextUniqueLayerId(originalId, reserved);
      reserved.add(assignedId);
    }
    seen.add(assignedId);

    const groupKey = step.from.historyIndex.toString() + ':' + step.from.producer;
    let groupMap = groupRenames.get(groupKey);
    const nextOver = step.literal.kind === 'patch' && step.literal.over !== undefined
      ? (groupMap?.get(step.literal.over) ?? step.literal.over)
      : undefined;
    if (assignedId !== originalId) {
      if (!groupMap) {
        groupMap = new Map<string, string>();
        groupRenames.set(groupKey, groupMap);
      }
      groupMap.set(originalId, assignedId);
    }
    if (assignedId === originalId && (step.literal.kind !== 'patch' || nextOver === step.literal.over)) {
      return step;
    }
    const literal: RoleLayer = step.literal.kind === 'patch'
      ? { ...step.literal, id: assignedId, ...(nextOver !== undefined ? { over: nextOver } : {}) }
      : { ...step.literal, id: assignedId };
    return { ...step, literal };
  });
}

function parseAutomation(value: unknown, mode: ParseMode): RecordedAutomationV1 {
  // Bound the walk before anything else reads the value.
  try {
    canonicalStableJson(value, RECORDED_AUTOMATION_JSON_BUDGET);
  } catch {
    refuse('automation', 'is larger than 200 KB or is not plain data.');
  }
  const rec = exact(value, 'automation', ['schema', 'id', 'name', 'createdAt', 'steer', 'constraints', 'steps'], ['compiled']);
  if (rec.schema !== RECORDED_AUTOMATION_SCHEMA) refuse('automation.schema', 'must be "' + RECORDED_AUTOMATION_SCHEMA + '".');
  if (typeof rec.createdAt !== 'string' || !ISO_UTC.test(rec.createdAt) || Number.isNaN(Date.parse(rec.createdAt))) {
    refuse('automation.createdAt', 'must be an ISO-8601 UTC time.');
  }
  const rawSteps = list(rec.steps, 'automation.steps', LIMITS.maxSteps);
  if (rawSteps.length === 0) refuse('automation.steps', 'must have at least one step.');
  const parsedSteps = rawSteps.map((step, index) => parseStep(step, 'automation.steps[' + index.toString() + ']', mode));
  if (new Set(parsedSteps.map((step) => step.id)).size !== parsedSteps.length) refuse('automation.steps', 'has two steps with the same id.');
  const steps = dedupeRoleLayerIds(parsedSteps);
  const constraints = list(rec.constraints, 'automation.constraints', LIMITS.maxConstraints)
    .map((constraint, index) => parseConstraint(constraint, 'automation.constraints[' + index.toString() + ']', steps));
  const automation: RecordedAutomationV1 = {
    schema: RECORDED_AUTOMATION_SCHEMA,
    id: id(rec.id, 'automation.id'),
    name: text(rec.name, 'automation.name', LIMITS.maxNameChars),
    createdAt: rec.createdAt,
    steer: parseSteer(rec.steer, 'automation.steer'),
    constraints,
    steps,
    ...(rec.compiled !== undefined ? { compiled: parseCompiled(rec.compiled, 'automation.compiled', steps, mode) } : {}),
  };
  try {
    canonicalStableJson(automation, RECORDED_AUTOMATION_JSON_BUDGET);
    return automation;
  } catch {
    if (steps !== parsedSteps) {
      // Renaming duplicate literal.ids added bytes past the 200 KB budget; keep
      // the un-renamed steps so a previously readable stored row stays readable.
      const unrenamed: RecordedAutomationV1 = { ...automation, steps: parsedSteps };
      try {
        canonicalStableJson(unrenamed, RECORDED_AUTOMATION_JSON_BUDGET);
        return unrenamed;
      } catch {
        // Fall through to the standard 200 KB refusal.
      }
    }
    refuse('automation', 'is larger than 200 KB.');
  }
}

function run(value: unknown, mode: ParseMode): RecordedAutomationParseResult {
  try {
    return { ok: true, automation: parseAutomation(value, mode) };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, errors: [error.message] };
    return { ok: false, errors: ['automation: could not be read.'] };
  }
}

/** Trusted device-local parse (storage). Never call it on a file or provider output. */
export function parseStoredRecordedAutomationV1(value: unknown): RecordedAutomationParseResult {
  return run(value, 'stored');
}

/**
 * Open File. Refuses duplicate JSON keys, anything over 200 KB, and any
 * mint-reserved document step (ADR 0030). The stored compile result is
 * dropped: it is derived data and is rebuilt on this device.
 */
export function importRecordedAutomationFileV1(fileText: string): RecordedAutomationImportResult {
  if (fileText.length > LIMITS.maxJsonBytes * 2 || !hasNoDuplicateJsonKeys(fileText, RECORDED_AUTOMATION_JSON_BUDGET.maxDepth)) {
    return { status: 'refused', errors: ['automation: the file is too large or is not valid JSON.'] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fileText);
  } catch {
    return { status: 'refused', errors: ['automation: the file is not valid JSON.'] };
  }
  const result = run(parsed, 'import');
  if (!result.ok) return { status: 'refused', errors: result.errors };
  const { schema, name, createdAt, steer, constraints, steps } = result.automation;
  // A file's id is never trusted: saving it must not replace a local automation that happens to share it.
  const freshId = 'opened-' + Math.random().toString(36).slice(2, 12).padEnd(10, '0');
  return { status: 'imported', automation: { schema, id: freshId, name, createdAt, steer, constraints, steps }, requiresTrialBeforeSave: true };
}

/** Canonical bytes of a valid automation; null when it does not validate. */
export function canonicalRecordedAutomationJsonV1(automation: RecordedAutomationV1): string | null {
  const result = parseStoredRecordedAutomationV1(automation);
  if (!result.ok) return null;
  return canonicalStableJson(result.automation, RECORDED_AUTOMATION_JSON_BUDGET);
}

/**
 * Save to File. The text holds only schema fields: no paths, no account or
 * person names, no pixels. `name` is the one label the person typed.
 */
export function recordedAutomationFileTextV1(automation: RecordedAutomationV1): string | null {
  return canonicalRecordedAutomationJsonV1(automation);
}
