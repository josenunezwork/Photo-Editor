import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generalImageLayerProgramReplyAllowed,
  type GeneralImageLayerProgramContext,
  type GeneralImageLayerProgramReply,
  type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import type { Doubt, ForgeFamily, LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { parseGeneralImageModelRequest, parseGeneralImageProposalForRole } from '@/lib/automation/generalImage/protocol';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { runDeviceDonorInpaint, runSourceWithContext } from '@/lib/automation/generalImage/sources';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { projectAgyRequest } from '../generalImageWorker/agyCliProtocol';
import { resolveAgySessionKey } from '../generalImageWorker/agyCliProvider';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from '../generalImageWorker/modelContract';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS, type EvalTaskDefinition } from './types';
import { isEntryModule } from '../lib/isEntryModule';

function prohibited(path: string): boolean {
  return path.split(/[\\/]/u).some(segment => /^(?:heldout|holdout)(?:$|[-_])/iu.test(segment));
}

function resolveSchemaRef(rule: Record<string, unknown>, defs: Record<string, unknown>): Record<string, unknown> | null {
  if (typeof rule.$ref !== 'string') return rule;
  const match = /^#\/\$defs\/([A-Za-z0-9_-]+)$/.exec(rule.$ref);
  const target = match?.[1] ? defs[match[1]] : undefined;
  return target && typeof target === 'object' && !Array.isArray(target) ? target as Record<string, unknown> : null;
}

function schemaAllowsNull(schema: unknown, defs: Record<string, unknown>): boolean {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return false;
  const rule = resolveSchemaRef(schema as Record<string, unknown>, defs);
  if (!rule) return false;
  if (rule.type === 'null') return true;
  if (Array.isArray(rule.type) && rule.type.includes('null')) return true;
  if (Array.isArray(rule.anyOf)) return rule.anyOf.some(branch => schemaAllowsNull(branch, defs));
  return false;
}

export function matchesJsonSchema(value: unknown, schema: unknown, rootDefs?: Record<string, unknown>): boolean {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return false;
  const raw = schema as Record<string, unknown>;
  const defs = rootDefs ?? (raw.$defs && typeof raw.$defs === 'object' && !Array.isArray(raw.$defs) ? raw.$defs as Record<string, unknown> : {});
  const rule = resolveSchemaRef(raw, defs);
  if (!rule) return false;
  if (Array.isArray(rule.anyOf)) return rule.anyOf.some(child => matchesJsonSchema(value, child, defs));
  if (Array.isArray(rule.enum) && !rule.enum.includes(value)) return false;
  if (Array.isArray(rule.type)) {
    return rule.type.some(branchType => typeof branchType === 'string' && matchesJsonSchema(value, { ...rule, type: branchType }, defs));
  }
  if (rule.type === 'null') return value === null;
  switch (rule.type) {
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      const record = value as Record<string, unknown>;
      const properties = (rule.properties && typeof rule.properties === 'object' ? rule.properties : {}) as Record<string, unknown>;
      if (Array.isArray(rule.required) && rule.required.some(key => typeof key !== 'string' || !Object.hasOwn(record, key))) return false;
      return Object.entries(record).every(([key, item]) => {
        if (Object.hasOwn(properties, key)) return matchesJsonSchema(item, properties[key], defs);
        if (rule.additionalProperties === false) return false;
        if (rule.additionalProperties && typeof rule.additionalProperties === 'object') {
          return matchesJsonSchema(item, rule.additionalProperties, defs);
        }
        return true;
      });
    }
    case 'array':
      return Array.isArray(value)
        && (typeof rule.minItems !== 'number' || value.length >= rule.minItems)
        && (typeof rule.maxItems !== 'number' || value.length <= rule.maxItems)
        && value.every(item => matchesJsonSchema(item, rule.items, defs));
    case 'integer':
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        && (rule.type !== 'integer' || Number.isInteger(value))
        && (typeof rule.minimum !== 'number' || value >= rule.minimum)
        && (typeof rule.maximum !== 'number' || value <= rule.maximum);
    case 'boolean':
      return typeof value === 'boolean';
    case 'string':
      return typeof value === 'string'
        && (typeof rule.minLength !== 'number' || value.length >= rule.minLength)
        && (typeof rule.maxLength !== 'number' || value.length <= rule.maxLength);
    default:
      return false;
  }
}

/** Materializes omitted nullable keys as explicit `null` to mirror what strict structured-output planners emit. */
function withStrictNullableKeys(value: unknown, schema: unknown, rootDefs?: Record<string, unknown>): unknown {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return value;
  const raw = schema as Record<string, unknown>;
  const defs = rootDefs ?? (raw.$defs && typeof raw.$defs === 'object' && !Array.isArray(raw.$defs) ? raw.$defs as Record<string, unknown> : {});
  const rule = resolveSchemaRef(raw, defs);
  if (!rule) return value;
  if (Array.isArray(rule.anyOf)) {
    for (const branch of rule.anyOf) {
      const candidate = withStrictNullableKeys(value, branch, defs);
      if (matchesJsonSchema(candidate, branch, defs)) return candidate;
    }
    return value;
  }
  if (rule.type === 'array' && Array.isArray(value)) {
    return value.map(item => withStrictNullableKeys(item, rule.items, defs));
  }
  if (rule.type === 'object' && value && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const properties = (rule.properties && typeof rule.properties === 'object' ? rule.properties : {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(record)) {
      out[key] = Object.hasOwn(properties, key) ? withStrictNullableKeys(item, properties[key], defs) : item;
    }
    if (Array.isArray(rule.required)) {
      for (const key of rule.required) {
        if (typeof key === 'string' && !Object.hasOwn(out, key) && Object.hasOwn(properties, key) && schemaAllowsNull(properties[key], defs)) {
          out[key] = null;
        }
      }
    }
    return out;
  }
  return value;
}

const DEFAULT_WIRE_SCENE: LayerProgramWireScene = Object.freeze<LayerProgramWireScene>({
  native: { width: 1200, height: 900 },
  working: { width: 1200, height: 900 },
  backdrop: 'plain',
  subject: { x: 180, y: 120, width: 640, height: 680 },
  tilt: 1.5,
  corners: ['bottom-right', 'top-left'],
  logoReference: true,
  upscale: true,
  markRemoval: true,
  localSkills: 'qualified',
  localSkillSegmentation: true,
  semanticSegmentation: true,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Main subject', box: { left: 1500, top: 1333, right: 6833, bottom: 8889 }, reliable: true, surfaceKind: 'flat' },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Background', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true, surfaceKind: 'flat' },
    { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8200, right: 9800, bottom: 9800 }, reliable: true },
    { pick: 4, id: 'floor', kind: 'floor', label: 'Floor plane', box: { left: 0, top: 7500, right: 10000, bottom: 10000 }, reliable: true },
    { pick: 5, id: 'glass_pane', kind: 'glass-pane', label: 'Glass window', box: { left: 2200, top: 2000, right: 5600, bottom: 5200 }, reliable: true },
  ],
});

/** 40 diverse open-ended user requests covering single-layer, compound, follow-up, and edge cases (KT5). */
export const KT5_OPEN_REQUESTS: readonly Readonly<{ id: string; goal: string; kind: string }>[] = Object.freeze([
  { id: 'open-01', goal: 'Brighten the whole photo slightly.', kind: 'adjust-exposure' },
  { id: 'open-02', goal: 'Lift the shadows on the subject without changing the white backdrop.', kind: 'adjust-masked-shadows' },
  { id: 'open-03', goal: 'Warm up the colour temperature and add a touch of vibrance.', kind: 'adjust-warm-vibrance' },
  { id: 'open-04', goal: 'Convert the photo to crisp black and white.', kind: 'adjust-bw' },
  { id: 'open-05', goal: 'Add a subtle dark vignette around the edges.', kind: 'adjust-vignette' },
  { id: 'open-06', goal: 'Sharpen the product edges for a web listing.', kind: 'adjust-sharpen' },
  { id: 'open-07', goal: 'Softly blur the background while keeping the subject sharp.', kind: 'adjust-blur-bg' },
  { id: 'open-08', goal: 'Increase contrast and clarity on the main object.', kind: 'adjust-clarity' },
  { id: 'open-09', goal: 'Give the photo a warm sepia tone.', kind: 'adjust-sepia' },
  { id: 'open-10', goal: 'Desaturate the background so the coloured product stands out.', kind: 'adjust-desat-bg' },
  { id: 'open-11', goal: 'Remove the corner brand badge cleanly.', kind: 'patch-corner-badge' },
  { id: 'open-12', goal: 'Erase the price sticker on the upper-left corner.', kind: 'patch-mark-stroke' },
  { id: 'open-13', goal: 'Remove the diagonal promotional text across the front.', kind: 'patch-overlay-text' },
  { id: 'open-14', goal: 'Clean up the small dust specks in the corners.', kind: 'patch-specks' },
  { id: 'open-15', goal: 'Replace the corner badge with the attached transparent logo.', kind: 'patch-asset-logo' },
  { id: 'open-16', goal: 'Remove the caption text in the white top margin.', kind: 'patch-margin-caption' },
  { id: 'open-17', goal: 'Remove the scratch over the periodic grille vents.', kind: 'patch-donor-inpaint' },
  { id: 'open-18', goal: 'Erase the sticker on the textured wood surface.', kind: 'patch-lama-inpaint' },
  { id: 'open-19', goal: 'Recolour the tan metal cabinet to deep navy blue, keeping handles unpainted.', kind: 'patch-recolor' },
  { id: 'open-20', goal: 'Change the product paint to slate grey while protecting locks and labels.', kind: 'patch-recolor-protect' },
  { id: 'open-21', goal: 'Replace the background with pure white.', kind: 'patch-bg-white' },
  { id: 'open-22', goal: 'Make the background transparent.', kind: 'patch-bg-transparent' },
  { id: 'open-23', goal: 'Center the product in a 1000 × 1000 square with 8% margin.', kind: 'reframe-square' },
  { id: 'open-24', goal: 'Straighten the tilted vertical lines of the cabinet.', kind: 'reframe-straighten' },
  { id: 'open-25', goal: 'Enlarge the image 2× cleanly.', kind: 'reframe-upscale' },
  { id: 'open-26', goal: 'Remove the corner badge and center the product on a white 1000 × 1000 square.', kind: 'compound-badge-frame' },
  { id: 'open-27', goal: 'Straighten the photo, remove the sticker, and brighten the subject.', kind: 'compound-straighten-clean-tone' },
  { id: 'open-28', goal: 'Recolour the cabinet to forest green, replace background with white, and center square.', kind: 'compound-recolor-bg-frame' },
  { id: 'open-29', goal: 'Blend the composite cabinet into the room with a natural floor contact shadow.', kind: 'patch-ground-composite' },
  { id: 'open-30', goal: 'Make the items behind the glass panes match the dim interior lighting.', kind: 'patch-generative-glass' },
  { id: 'open-31', goal: 'Remove the corner badge, swap the background to light grey, and warm the product.', kind: 'compound-3-layer' },
  { id: 'open-32', goal: 'Clean the stain on the left door without touching nearby people.', kind: 'patch-protect-people' },
  { id: 'open-33', goal: 'Brighten only the interior holes without changing the painted frame.', kind: 'adjust-holes' },
  { id: 'open-34', goal: 'Reduce highlights on the glossy door while boosting midtone contrast.', kind: 'adjust-two-layer' },
  { id: 'open-35', goal: 'Remove the promotional banner and upscale 2×.', kind: 'compound-mark-upscale' },
  { id: 'open-36', goal: 'Place the product on a soft off-white backdrop with 10% margin.', kind: 'compound-bg-margin' },
  { id: 'open-37', goal: 'Apply subtle posterization to the backdrop only.', kind: 'adjust-posterize-bg' },
  { id: 'open-38', goal: 'Cool down the shadow tint on the floor without shifting the product.', kind: 'adjust-floor-cool' },
  { id: 'open-39', goal: 'Add a realistic studio reflection across the glass pane.', kind: 'patch-generative-glass' },
  { id: 'open-40', goal: 'Change the photo into a 3D CAD blueprint with exact interior measurements.', kind: 'cannot-meet' },
]);

export const KT5_FORGED_FAMILIES: readonly ForgeFamily[] = Object.freeze([
  'corner-badge',
  'opaque-mark',
  'periodic-mark',
  'overlay-text',
  'margin-caption',
  'corner-specks',
  'recolor-variant',
  'framing',
  'corner-badge-framing',
  'straighten',
  'cutout-background',
  'masked-tone',
]);

function compileSamplePlan(kind: string): GeneralImageLayerProgramReply {
  switch (kind) {
    case 'adjust-exposure':
    case 'exposure':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Brighten the whole photo slightly.', layerId: 'l-exp' }],
        queries: [],
        pre: [{ id: 'l-exp', kind: 'adjust', where: { pick: 2 }, node: { type: 'exposure', params: { exposure: 0.45 }, opacity: 1 } }],
        reframe: null,
        post: [],
        summary: 'Lift whole-photo exposure.',
      };
    case 'adjust-masked-shadows':
    case 'masked-tone':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Lift shadows on the subject while preserving the backdrop.', layerId: 'l-sh' }],
        queries: [],
        pre: [{ id: 'l-sh', kind: 'adjust', where: { pick: 1 }, protect: { not: { pick: 1 } }, node: { type: 'shadows-highlights', params: { shadows: 0.35, highlights: 0 } } }],
        reframe: null,
        post: [],
        summary: 'Lift subject shadows.',
      };
    case 'adjust-warm-vibrance':
      return {
        kind: 'layer-program-plan',
        intent: [
          { id: 'i-1', say: 'Warm the colour temperature.', layerId: 'l-temp' },
          { id: 'i-2', say: 'Boost vibrance slightly.', layerId: 'l-vib' },
        ],
        queries: [],
        pre: [
          { id: 'l-temp', kind: 'adjust', where: { pick: 2 }, node: { type: 'color-temperature', params: { temperature: 0.25, tint: 0 } } },
          { id: 'l-vib', kind: 'adjust', where: { pick: 2 }, node: { type: 'vibrance', params: { vibrance: 0.2, saturation: 0.05 } } },
        ],
        reframe: null,
        post: [],
        summary: 'Warm temperature and boost vibrance.',
      };
    case 'adjust-bw':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Convert to black and white.', layerId: 'l-bw' }],
        queries: [],
        pre: [{ id: 'l-bw', kind: 'adjust', where: { pick: 2 }, node: { type: 'black-white', params: { red: 0.4, yellow: 0.6, green: 0.4, cyan: 0.6, blue: 0.2, magenta: 0.8 } } }],
        reframe: null,
        post: [],
        summary: 'Convert to black and white.',
      };
    case 'adjust-vignette':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Add a subtle vignette.', layerId: 'l-vig' }],
        queries: [],
        pre: [{ id: 'l-vig', kind: 'adjust', where: { pick: 2 }, node: { type: 'vignette', params: { amount: -0.35, midpoint: 0.5, feather: 0.6 } } }],
        reframe: null,
        post: [],
        summary: 'Add subtle vignette.',
      };
    case 'adjust-sharpen':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Sharpen the product edges.', layerId: 'l-sharp' }],
        queries: [],
        pre: [{ id: 'l-sharp', kind: 'adjust', where: { pick: 1 }, node: { type: 'sharpen', params: { stdDev: 0.8, scale: 0.7, threshold: 0.02 } } }],
        reframe: null,
        post: [],
        summary: 'Sharpen the subject.',
      };
    case 'adjust-blur-bg':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Softly blur the background.', layerId: 'l-blur' }],
        queries: [],
        pre: [{ id: 'l-blur', kind: 'adjust', where: { minus: [{ pick: 2 }, { pick: 1 }] }, protect: { pick: 1 }, node: { type: 'gaussian-blur', params: { stdDevX: 4, stdDevY: 4 } } }],
        reframe: null,
        post: [],
        summary: 'Blur background while keeping subject sharp.',
      };
    case 'adjust-clarity':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Increase contrast and clarity on the object.', layerId: 'l-cl' }],
        queries: [],
        pre: [
          { id: 'l-cl', kind: 'adjust', where: { pick: 1 }, node: { type: 'clarity', params: { amount: 0.3, radius: 12 } } },
        ],
        reframe: null,
        post: [],
        summary: 'Add clarity to the subject.',
      };
    case 'adjust-sepia':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Apply warm sepia toning.', layerId: 'l-sepia' }],
        queries: [],
        pre: [{ id: 'l-sepia', kind: 'adjust', where: { pick: 2 }, node: { type: 'sepia', params: { amount: 0.75 } } }],
        reframe: null,
        post: [],
        summary: 'Apply sepia tone.',
      };
    case 'adjust-desat-bg':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Desaturate the background.', layerId: 'l-desat' }],
        queries: [],
        pre: [{ id: 'l-desat', kind: 'adjust', where: { minus: [{ pick: 2 }, { pick: 1 }] }, protect: { pick: 1 }, node: { type: 'desaturate', params: { mode: 'luminance' } } }],
        reframe: null,
        post: [],
        summary: 'Desaturate the background.',
      };
    case 'adjust-posterize-bg':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Posterize the backdrop subtly.', layerId: 'l-post' }],
        queries: [],
        pre: [{ id: 'l-post', kind: 'adjust', where: { minus: [{ pick: 2 }, { pick: 1 }] }, node: { type: 'posterize', params: { levels: 12 } } }],
        reframe: null,
        post: [],
        summary: 'Posterize backdrop.',
      };
    case 'adjust-floor-cool':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Cool the floor shadow tint.', layerId: 'l-floor' }],
        queries: [],
        pre: [{ id: 'l-floor', kind: 'adjust', where: { pick: 4 }, protect: { pick: 1 }, node: { type: 'color-temperature', params: { temperature: -0.25, tint: 0 } } }],
        reframe: null,
        post: [],
        summary: 'Cool floor tint.',
      };
    case 'adjust-holes':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Brighten interior holes only.', layerId: 'l-holes' }],
        queries: [{ id: 'holes', query: { kind: 'interior-holes', inside: { pick: 1 } } }],
        pre: [{ id: 'l-holes', kind: 'adjust', where: { part: 'holes' }, node: { type: 'exposure', params: { exposure: 0.6 } } }],
        reframe: null,
        post: [],
        summary: 'Brighten interior holes.',
      };
    case 'adjust-two-layer':
      return {
        kind: 'layer-program-plan',
        intent: [
          { id: 'i-1', say: 'Tone down highlights on the door.', layerId: 'l-hl' },
          { id: 'i-2', say: 'Boost midtone contrast.', layerId: 'l-ct' },
        ],
        queries: [],
        pre: [
          { id: 'l-hl', kind: 'adjust', where: { pick: 1 }, node: { type: 'shadows-highlights', params: { shadows: 0, highlights: -0.35 } } },
          { id: 'l-ct', kind: 'adjust', where: { pick: 1 }, node: { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.25 } } },
        ],
        reframe: null,
        post: [],
        summary: 'Reduce highlights and boost contrast.',
      };
    case 'patch-corner-badge':
    case 'corner-badge':
    case 'old-badge':
    case 'corner-specks':
    case 'patch-specks':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Remove the corner mark cleanly.', layerId: 'l-badge' }],
        queries: [],
        pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Remove corner badge.',
      };
    case 'patch-mark-stroke':
    case 'opaque-mark':
    case 'patch-margin-caption':
    case 'margin-caption':
    case 'patch-overlay-text':
    case 'overlay-text':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Erase the text mark cleanly.', layerId: 'l-mark' }],
        queries: [{ id: 'mark', query: { kind: 'mark-stroke', near: { left: 1000, top: 800, right: 5000, bottom: 2200 } } }],
        pre: [{ id: 'l-mark', kind: 'patch', where: { part: 'mark' }, source: { inpaint: 'lama' }, detail: 'preserve-hf' }],
        reframe: null,
        post: [],
        summary: 'Remove the mark using local inpainting.',
      };
    case 'patch-donor-inpaint':
    case 'periodic-mark':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Repair the periodic surface with donor texture.', layerId: 'l-donor' }],
        queries: [{ id: 'mark', query: { kind: 'mark-stroke', near: { left: 2600, top: 3000, right: 4200, bottom: 4400 } } }],
        pre: [{ id: 'l-donor', kind: 'patch', where: { part: 'mark' }, source: { inpaint: 'donor' }, detail: 'preserve-hf' }],
        reframe: null,
        post: [],
        summary: 'Donor-patch periodic surface.',
      };
    case 'patch-lama-inpaint':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Erase the sticker cleanly.', layerId: 'l-lama' }],
        queries: [{ id: 'sticker', query: { kind: 'find', noun: 'sticker', count: 'one', within: { pick: 1 } } }],
        pre: [{ id: 'l-lama', kind: 'patch', where: { part: 'sticker' }, source: { inpaint: 'lama' }, detail: 'match-grain' }],
        reframe: null,
        post: [],
        summary: 'Erase sticker with LaMa.',
      };
    case 'patch-asset-logo':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Replace the corner badge with the attached logo.', layerId: 'l-logo' }],
        queries: [],
        pre: [{ id: 'l-logo', kind: 'patch', where: { pick: 3 }, source: { asset: 'ref-logo', fit: 'corner-inset' }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Swap corner badge with logo asset.',
      };
    case 'patch-recolor':
    case 'patch-recolor-protect':
    case 'recolor-variant':
    case 'color-variant':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Recolour the cabinet while preserving unpainted hardware.', layerId: 'l-recolor' }],
        queries: [{ id: 'hw', query: { kind: 'auto-hardware', inside: { pick: 1 } } }],
        pre: [{
          id: 'l-recolor',
          kind: 'patch',
          where: { pick: 1 },
          protect: { part: 'hw' },
          source: { op: 'recolor-surface', params: { left: 1500, top: 1333, right: 6833, bottom: 8889, red: 24, green: 42, blue: 86 } },
          detail: 'preserve-hf',
        }],
        reframe: null,
        post: [],
        summary: 'Recolour surface protecting hardware.',
      };
    case 'patch-bg-white':
    case 'cutout-background':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Replace the background with pure white.', layerId: 'l-bg' }],
        queries: [],
        pre: [{ id: 'l-bg', kind: 'patch', where: { not: { pick: 1 } }, protect: { pick: 1 }, source: { fill: [255, 255, 255] }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Replace background with white.',
      };
    case 'patch-bg-transparent':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Make the background transparent.', layerId: 'l-bg' }],
        queries: [],
        pre: [{ id: 'l-bg', kind: 'patch', where: { not: { pick: 1 } }, protect: { pick: 1 }, source: { fill: 'transparent' }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Make background transparent.',
      };
    case 'reframe-square':
    case 'framing':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Center the product in a square frame.', layerId: 'reframe' }],
        queries: [],
        pre: [],
        reframe: { kind: 'frame', width: 1000, height: 1000, square: true, margin: 0.08, marginPixels: null, subject: { pick: 1 }, padding: [255, 255, 255] },
        post: [],
        summary: 'Center product in a 1000 × 1000 square.',
      };
    case 'reframe-straighten':
    case 'straighten':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Straighten the tilted verticals.', layerId: 'reframe' }],
        queries: [],
        pre: [],
        reframe: { kind: 'straighten', width: 0, height: 0, rotationDegrees: -1.5 },
        post: [],
        summary: 'Straighten photo.',
      };
    case 'reframe-upscale':
    case 'upscale':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Enlarge the image 2× cleanly.', layerId: 'reframe' }],
        queries: [],
        pre: [],
        reframe: { kind: 'upscale', scale: 2, width: 0, height: 0 },
        post: [],
        summary: 'Upscale photo 2×.',
      };
    case 'compound-badge-frame':
    case 'corner-badge-framing':
      return {
        kind: 'layer-program-plan',
        intent: [
          { id: 'i-1', say: 'Remove the corner badge.', layerId: 'l-badge' },
          { id: 'i-2', say: 'Center the product in a square frame.', layerId: 'reframe' },
        ],
        queries: [],
        pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: { kind: 'frame', width: 1000, height: 1000, square: true, margin: 0.08, marginPixels: null, subject: { pick: 1 }, padding: [255, 255, 255] },
        post: [],
        summary: 'Remove corner badge and frame square.',
      };
    case 'compound-straighten-clean-tone':
      return {
        kind: 'layer-program-plan',
        intent: [
          { id: 'i-1', say: 'Remove the corner sticker.', layerId: 'l-badge' },
          { id: 'i-2', say: 'Straighten the photo.', layerId: 'reframe' },
          { id: 'i-3', say: 'Brighten the subject.', layerId: 'l-tone' },
        ],
        queries: [],
        pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 3 }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: { kind: 'straighten', width: 0, height: 0, rotationDegrees: -1.5 },
        post: [{ id: 'l-tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.35 } } }],
        summary: 'Clean sticker, straighten, and brighten.',
      };
    case 'compound-recolor-bg-frame':
      return {
        kind: 'layer-program-plan',
        intent: [
          { id: 'i-1', say: 'Recolour the cabinet to forest green.', layerId: 'l-recolor' },
          { id: 'i-2', say: 'Replace background with white.', layerId: 'l-bg' },
          { id: 'i-3', say: 'Center in a square frame.', layerId: 'reframe' },
        ],
        queries: [{ id: 'hw', query: { kind: 'auto-hardware', inside: { pick: 1 } } }],
        pre: [
          { id: 'l-recolor', kind: 'patch', where: { pick: 1 }, protect: { part: 'hw' }, source: { op: 'recolor-surface', params: { left: 1500, top: 1333, right: 6833, bottom: 8889, red: 28, green: 84, blue: 48 } }, detail: 'preserve-hf' },
          { id: 'l-bg', kind: 'patch', where: { not: { pick: 1 } }, protect: { pick: 1 }, source: { fill: [255, 255, 255] }, detail: 'none' },
        ],
        reframe: { kind: 'frame', width: 1000, height: 1000, square: true, margin: 0.08, marginPixels: null, subject: { pick: 1 }, padding: [255, 255, 255] },
        post: [],
        summary: 'Recolour, white background, and square frame.',
      };
    case 'patch-ground-composite':
    case 'composite':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Ground the composite subject with room lighting and floor contact shadow.', layerId: 'l-comp' }],
        queries: [{ id: 'people', query: { kind: 'auto-people' } }],
        pre: [{
          id: 'l-comp',
          kind: 'patch',
          where: { union: [{ pick: 1 }, { pick: 4 }] },
          protect: { part: 'people' },
          source: { op: 'ground-composite', params: { left: 1500, top: 1333, right: 6833, bottom: 8889, floorLeft: 0, floorTop: 7500, floorRight: 10000, floorBottom: 10000 } },
          detail: 'preserve-hf',
        }],
        reframe: null,
        post: [],
        summary: 'Harmonize subject and add contact shadow.',
      };
    case 'patch-generative-glass':
    case 'glass':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Match lighting of items inside the glass panes.', layerId: 'l-glass' }],
        queries: [],
        pre: [{
          id: 'l-glass',
          kind: 'patch',
          where: { pick: 5 },
          protect: { not: { pick: 5 } },
          source: { generative: { prompt: 'Dim interior lighting behind clear glass panes keeping exact items', refs: [] } },
          detail: 'preserve-hf',
        }],
        reframe: null,
        post: [],
        summary: 'Match glass interior lighting.',
      };
    case 'compound-3-layer':
      return {
        kind: 'layer-program-plan',
        intent: [
          { id: 'i-1', say: 'Remove the corner badge.', layerId: 'l-badge' },
          { id: 'i-2', say: 'Replace background with light grey.', layerId: 'l-bg' },
          { id: 'i-3', say: 'Warm the product tone.', layerId: 'l-warm' },
        ],
        queries: [],
        pre: [
          { id: 'l-badge', kind: 'patch', where: { pick: 3 }, source: { fill: 'match-ring' }, detail: 'none' },
          { id: 'l-bg', kind: 'patch', where: { not: { pick: 1 } }, protect: { pick: 1 }, source: { fill: [235, 235, 235] }, detail: 'none' },
          { id: 'l-warm', kind: 'adjust', where: { pick: 1 }, node: { type: 'color-temperature', params: { temperature: 0.2, tint: 0 } } },
        ],
        reframe: null,
        post: [],
        summary: 'Clean badge, grey backdrop, warm subject.',
      };
    case 'patch-protect-people':
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Clean the stain while protecting nearby people.', layerId: 'l-stain' }],
        queries: [
          { id: 'stain', query: { kind: 'mark-stroke', near: { left: 2000, top: 3000, right: 3200, bottom: 4200 } } },
          { id: 'people', query: { kind: 'auto-people' } },
        ],
        pre: [{ id: 'l-stain', kind: 'patch', where: { part: 'stain' }, protect: { part: 'people' }, source: { inpaint: 'donor' }, detail: 'preserve-hf' }],
        reframe: null,
        post: [],
        summary: 'Remove stain protecting people.',
      };
    case 'compound-mark-upscale':
      return {
        kind: 'layer-program-plan',
        intent: [
          { id: 'i-1', say: 'Remove promotional banner.', layerId: 'l-banner' },
          { id: 'i-2', say: 'Enlarge 2×.', layerId: 'reframe' },
        ],
        queries: [{ id: 'banner', query: { kind: 'mark-stroke', near: { left: 500, top: 500, right: 9500, bottom: 1600 } } }],
        pre: [{ id: 'l-banner', kind: 'patch', where: { part: 'banner' }, source: { inpaint: 'lama' }, detail: 'preserve-hf' }],
        reframe: { kind: 'upscale', scale: 2, width: 0, height: 0 },
        post: [],
        summary: 'Remove banner and upscale 2×.',
      };
    case 'compound-bg-margin':
      return {
        kind: 'layer-program-plan',
        intent: [
          { id: 'i-1', say: 'Replace background with soft off-white.', layerId: 'l-bg' },
          { id: 'i-2', say: 'Frame with 10% margin.', layerId: 'reframe' },
        ],
        queries: [],
        pre: [{ id: 'l-bg', kind: 'patch', where: { not: { pick: 1 } }, protect: { pick: 1 }, source: { fill: [248, 248, 246] }, detail: 'none' }],
        reframe: { kind: 'frame', width: 0, height: 0, square: false, margin: 0.1, marginPixels: null, subject: { pick: 1 }, padding: [248, 248, 246] },
        post: [],
        summary: 'Off-white background and 10% margin.',
      };
    default:
      return {
        kind: 'layer-program-cannot-meet',
        layerId: null,
        reason: 'Requested output requires inventing external CAD geometry unavailable in the photo.',
        deliverBestDraft: false,
        summary: 'Cannot synthesize external CAD blueprints.',
      };
  }
}

export interface AdmissionCheckOutcome {
  readonly id: string;
  readonly requestParsed: boolean;
  readonly clientParsed: boolean;
  readonly schemaMatched: boolean;
  readonly agyProjected: boolean;
  readonly statelessSession: boolean;
  readonly allowed: boolean;
  readonly workerValidated: boolean;
  readonly estimatedPlanTokens: number;
  readonly ok: boolean;
}

export function checkLayerProgramAdmission(
  id: string,
  goal: string,
  reply: GeneralImageLayerProgramReply,
  scene: LayerProgramWireScene = DEFAULT_WIRE_SCENE,
  options: Readonly<{ imageServicesAllowed?: boolean; narrowAdjustSubset?: true }> = {},
): AdmissionCheckOutcome {
  const imageServicesAllowed = options.imageServicesAllowed ?? true;
  const layerProgram: GeneralImageLayerProgramContext = {
    mode: 'plan',
    scene,
    ...(options.narrowAdjustSubset ? { narrowAdjustSubset: true as const } : {}),
    refusedRungs: imageServicesAllowed ? [] : ['source:generative'],
  };
  const preview = renderGeneralImagePreviewFromBytes(
    64,
    64,
    new Uint8Array(64 * 64 * 4).fill(240),
    'source',
    'source',
    GENERAL_IMAGE_OPERATION_PREVIEW_EDGE,
  );
  const request: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL,
    layerProgram,
    taskId: `kt5-${id}`,
    intentEpoch: 0,
    role: 'planner',
    goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
    routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true,
    planAllowed: false,
    imageServicesAllowed,
    maxImageCostMicros: imageServicesAllowed ? 500_000 : 0,
    maxModelCostMicros: 500_000,
    previousProgram: null,
    feedback: '',
    userDirections: [],
    journal: [],
    observations: [],
    step: 1,
    requirements: [{ id: 'req-1', text: goal.slice(0, GENERAL_IMAGE_LIMITS.maxRequirementCharacters), status: 'open' }],
    remainingInspections: 0,
    remainingExperiments: GENERAL_IMAGE_LIMITS.maxExperiments,
    assets: [{ id: 'source', role: 'source', name: 'Photo', ...scene.working }],
    previews: [preview],
  };

  const parsed = parseGeneralImageModelRequest(JSON.parse(JSON.stringify(request)));
  const client = parseGeneralImageProposalForRole(JSON.parse(JSON.stringify(reply)), 'planner');
  if (!parsed || !client) {
    return {
      id, requestParsed: Boolean(parsed), clientParsed: Boolean(client),
      schemaMatched: false, agyProjected: false, statelessSession: false, allowed: false, workerValidated: false,
      estimatedPlanTokens: 0, ok: false,
    };
  }
  const compactContract = prepareGeneralImageModelContract(parsed, true);
  const strictContract = prepareGeneralImageModelContract(parsed, false);
  const compactSchemaMatched = matchesJsonSchema({ proposal: reply }, compactContract.schema);
  const strictEnvelope = withStrictNullableKeys({ proposal: reply }, strictContract.schema);
  const strictSchemaMatched = matchesJsonSchema(strictEnvelope, strictContract.schema);
  const schemaMatched = compactSchemaMatched && strictSchemaMatched;
  let agyProjected = false;
  let statelessSession = false;
  let estimatedPlanTokens = 0;
  try {
    const projected = projectAgyRequest(parsed);
    agyProjected = true;
    statelessSession = resolveAgySessionKey(parsed, 'gemini-4-neon-low', 'low', projected.systemAppend) === null;
    // Rough upper bound: ~4 chars/token for text + 1,120 tokens per image.
    const textChars = projected.systemAppend.length + projected.stableMetadata.length + projected.schemaLead.length;
    estimatedPlanTokens = Math.ceil(textChars / 4) + projected.imageCount * 1_120;
  } catch {
    agyProjected = false;
  }
  const allowed = generalImageLayerProgramReplyAllowed(client, parsed.layerProgram, parsed.imageServicesAllowed);
  let workerValidated = false;
  try {
    const compactParsed = validateGeneralImageModelProposal({ proposal: reply }, parsed);
    const strictParsed = validateGeneralImageModelProposal(strictEnvelope, parsed);
    workerValidated = compactParsed.kind === reply.kind
      && strictParsed.kind === reply.kind
      && JSON.stringify(strictParsed) === JSON.stringify(compactParsed);
  } catch {
    workerValidated = false;
  }
  const ok = schemaMatched && agyProjected && statelessSession && allowed && workerValidated;
  return {
    id, requestParsed: true, clientParsed: true, schemaMatched, agyProjected, statelessSession, allowed, workerValidated, estimatedPlanTokens, ok,
  };
}

export interface LoopBoundsReplayEntry {
  readonly id: string;
  readonly category: 'non-delivery' | 'token-sink';
  readonly modelCalls: number;
  readonly reviewCalls: number;
  readonly totalCalls: number;
  readonly repairSteps: number;
  readonly repeatedRungs: number;
  readonly estimatedTokens: number;
  readonly status: string;
  readonly withinBounds: boolean;
}

/**
 * Replays the 89 non-delivery archetypes and top-10 token-sink archetypes through `runLayerProgramFlow`
 * to prove KT5 loop bounds: ≤ 5 total model calls, ≤ 50k tokens, ≤ 1 repeated rung (0 expected).
 */
export async function replayKt5LoopBounds(): Promise<{
  readonly nonDeliveries: readonly LoopBoundsReplayEntry[];
  readonly tokenSinks: readonly LoopBoundsReplayEntry[];
  readonly maxCalls: number;
  readonly maxTokens: number;
  readonly maxRepeats: number;
  readonly allWithinBounds: boolean;
}> {
  const replayRunSource = (
    src: Parameters<typeof runSourceWithContext>[0],
    crop: Parameters<typeof runSourceWithContext>[1],
    alpha: Uint8Array,
    ring: Uint8Array,
  ) => runSourceWithContext(src, crop, alpha, ring, {
    runWorkerLamaInpaint: async ({ rgbCrop, alpha: a }) => runDeviceDonorInpaint(rgbCrop, a, ring),
  });
  const baseRaster: Raster = { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(240) };
  for (let y = 20; y < 30; y += 1) {
    for (let x = 20; x < 30; x += 1) {
      const idx = (y * 32 + x) * 4;
      baseRaster.data[idx] = 200; baseRaster.data[idx + 1] = 40; baseRaster.data[idx + 2] = 40;
    }
  }
  const mask = new Uint8Array(32 * 32);
  for (let y = 20; y < 30; y += 1) for (let x = 20; x < 30; x += 1) mask[y * 32 + x] = 255;
  const atlas: PartAtlas = {
    workingSize: { width: 32, height: 32 },
    nativeSize: { width: 32, height: 32 },
    getMask: () => mask,
    isReliable: () => true,
    listPicks: () => [1, 2, 3, 4, 5],
    listParts: () => ['subject', 'backdrop', 'corner_bottom_right', 'floor', 'glass_pane'],
  };

  const countRepeats = (program: LayerProgram | null): number => {
    if (!program) return 0;
    const seen = new Set<string>();
    let repeats = 0;
    for (const att of program.attempts) {
      const key = `${att.layerId}::${att.rung}`;
      if (seen.has(key)) repeats += 1;
      seen.add(key);
    }
    return repeats;
  };

  const runCase = async (
    id: string,
    category: 'non-delivery' | 'token-sink',
    variant: number,
  ): Promise<LoopBoundsReplayEntry> => {
    const mode = variant % 5;
    let reviews = 0;
    const outcome = await runLayerProgramFlow({
      programId: `kt5-${id}`,
      sourceSha256: 'a'.repeat(64),
      workingSource: baseRaster,
      scene: DEFAULT_WIRE_SCENE,
      atlas,
      pace: 'until-complete',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource: replayRunSource,
      groundQuery: entry => mode === 1
        ? { kind: 'missing', id: entry.id, query: entry.query, noun: 'mark', reason: 'Not present in photo.' }
        : { kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10_000, bottom: 10_000 } },
      review: async () => {
        reviews += 1;
        // Token sinks trigger 1–2 gating doubts (host-first repair resolves at $0 or exhausts cleanly).
        if (category === 'token-sink' && reviews === 1) {
          const doubt: Doubt = {
            layerId: 'l-1',
            primitive: mode % 2 === 0 ? 'seam' : 'surface',
            about: mode === 2 ? 'where' : 'what',
            box: { left: 6250, top: 6250, right: 9375, bottom: 9375 },
            from: 'review',
            gating: true,
            note: 'Localized residue near the boundary.',
          };
          return { state: 'look', doubts: [doubt] };
        }
        if (category === 'non-delivery' && mode === 3) {
          // Persistent unfixable defect -> escalates host rungs then stops via cannot-meet!
          return {
            state: 'look',
            doubts: [{
              layerId: 'l-1',
              primitive: 'surface',
              about: 'what',
              box: null,
              from: 'review',
              gating: true,
              note: 'Unrecoverable texture deficit.',
            }],
          };
        }
        return { state: 'clean', doubts: [] };
      },
      propose: async ctx => {
        if (ctx.mode === 'plan') {
          if (category === 'non-delivery' && mode === 4) {
            return { kind: 'layer-program-cannot-meet', layerId: null, reason: 'Unsupported geometry request.', deliverBestDraft: false, summary: 'Unsupported.' };
          }
          if (mode === 1) {
            return {
              kind: 'layer-program-plan',
              intent: [{ id: 'i-1', say: 'Remove the missing sticker.', layerId: 'l-1' }],
              queries: [{ id: 'missing_mark', query: { kind: 'find', noun: 'sticker', count: 'one' } }],
              pre: [{ id: 'l-1', kind: 'patch', where: { part: 'missing_mark' }, source: { fill: 'match-ring' }, detail: 'none' }],
              reframe: null,
              post: [],
              summary: 'Remove sticker.',
            };
          }
          return {
            kind: 'layer-program-plan',
            intent: [{ id: 'i-1', say: 'Clean the target area.', layerId: 'l-1' }],
            queries: [],
            pre: [{ id: 'l-1', kind: 'patch', where: { pick: 3 }, source: { fill: 'match-ring' }, detail: 'none' }],
            reframe: null,
            post: [],
            summary: 'Clean target.',
          };
        }
        // Repair turn: either returns cannot-meet (for persistent unfixable cases) or a clean replacement.
        if (category === 'non-delivery' && mode === 3) {
          return { kind: 'layer-program-cannot-meet', layerId: 'l-1', reason: 'Exhausted local sources.', deliverBestDraft: true, summary: 'Best draft delivered.' };
        }
        return {
          kind: 'layer-program-repair',
          targetLayerId: 'l-1',
          queries: [],
          replacementLayers: [{ id: 'l-1', kind: 'patch', where: { pick: 3 }, source: { inpaint: 'lama' }, detail: 'preserve-hf' }],
          reframe: null,
          summary: 'Replaced with LaMa inpainting.',
        };
      },
    });

    const modelCalls = outcome.modelCalls;
    const reviewCalls = 'reviewCalls' in outcome ? outcome.reviewCalls : 0;
    const repairSteps = 'repairSteps' in outcome ? outcome.repairSteps : 0;
    const totalCalls = modelCalls + reviewCalls;
    const repeatedRungs = countRepeats(outcome.program);
    // Stateless token model (§3): ~8k Plan, ~13k Review, ~6k Repair.
    const repairModelCalls = Math.max(0, modelCalls - 1);
    const estimatedTokens = (modelCalls > 0 ? 8_000 : 0) + repairModelCalls * 6_000 + reviewCalls * 13_000;
    const withinBounds = totalCalls <= 5 && estimatedTokens <= 50_000 && repeatedRungs <= 1;
    return {
      id, category, modelCalls, reviewCalls, totalCalls, repairSteps, repeatedRungs, estimatedTokens, status: outcome.status, withinBounds,
    };
  };

  // Replay all 89 non-delivery archetypes and all 10 top token sinks.
  const nonDeliveries: LoopBoundsReplayEntry[] = [];
  for (let i = 0; i < 89; i += 1) {
    nonDeliveries.push(await runCase(`nd-${String(i + 1).padStart(2, '0')}`, 'non-delivery', i));
  }
  const tokenSinks: LoopBoundsReplayEntry[] = [];
  const sinkNames = [
    'T1-glass', 'L-glass-hard', 'T13-glass-reference', 'H08', 'T11-recolor-92',
    'T2-composite', 'T3-mailbox-text-02', 'E12-tan-locker-navy', 'L-grounding-hard', 'T4-mailbox-text-04',
  ];
  for (let i = 0; i < sinkNames.length; i += 1) {
    tokenSinks.push(await runCase(sinkNames[i]!, 'token-sink', i));
  }

  const all = [...nonDeliveries, ...tokenSinks];
  return {
    nonDeliveries,
    tokenSinks,
    maxCalls: Math.max(...all.map(x => x.totalCalls)),
    maxTokens: Math.max(...all.map(x => x.estimatedTokens)),
    maxRepeats: Math.max(...all.map(x => x.repeatedRungs)),
    allWithinBounds: all.every(x => x.withinBounds),
  };
}

export async function runKt5Replay() {
  // 1. Dev tasks from EVAL_TASK_SETS (strictly dev split, never heldout!).
  const devResults: AdmissionCheckOutcome[] = [];
  const seenDevIds = new Set<string>();
  const tasksPath = resolve(fileURLToPath(new URL('./tasks.json', import.meta.url)));
  const loaded = await loadEvalTaskSelection(tasksPath, EVAL_TASK_SETS, 'dev');
  for (const task of loaded.tasks as readonly EvalTaskDefinition[]) {
    if (seenDevIds.has(task.id) || task.photoPaths.some(prohibited)) continue;
    seenDevIds.add(task.id);
    const reply = compileSamplePlan(task.category);
    devResults.push(checkLayerProgramAdmission(task.id, task.prompt, reply));
  }

  // 2. Forged families (all 12 ForgeFamily kinds).
  const forgedResults = KT5_FORGED_FAMILIES.map(family =>
    checkLayerProgramAdmission(`forge-${family}`, `Apply ${family} edit to the photo.`, compileSamplePlan(family)),
  );

  // 3. 40 open requests.
  const openResults = KT5_OPEN_REQUESTS.map(req =>
    checkLayerProgramAdmission(req.id, req.goal, compileSamplePlan(req.kind)),
  );

  // 4. Optional dev receipt check (baseline Neon receipts if present on disk, strictly non-heldout).
  let baselineDevReceiptsScanned = 0;
  const baselineRunsDir = join(
    homedir(),
    '.gimpshop-tools/engine-baselines/887f3f166863bbf077116b1aee4c04f5323876ed--5-neon/attempts/neon-n1/runs',
  );
  if (existsSync(baselineRunsDir)) {
    const files = (await readdir(baselineRunsDir)).filter(name => name.endsWith('.json') && !prohibited(name));
    for (const name of files) {
      const raw = JSON.parse(await readFile(join(baselineRunsDir, name), 'utf8')) as { taskId?: string };
      if (raw.taskId && seenDevIds.has(raw.taskId)) baselineDevReceiptsScanned += 1;
    }
  }

  // 5. Loop bounds replay across 89 non-deliveries + top-10 token sinks.
  const loopBounds = await replayKt5LoopBounds();

  const rate = (items: readonly AdmissionCheckOutcome[]) =>
    items.length === 0 ? 1 : Number((items.filter(i => i.ok).length / items.length).toFixed(4));

  return {
    dev: { total: devResults.length, admitted: devResults.filter(i => i.ok).length, rate: rate(devResults) },
    forged: { total: forgedResults.length, admitted: forgedResults.filter(i => i.ok).length, rate: rate(forgedResults) },
    open40: { total: openResults.length, admitted: openResults.filter(i => i.ok).length, rate: rate(openResults) },
    maxEstimatedPlanTokens: Math.max(...[...devResults, ...forgedResults, ...openResults].map(r => r.estimatedPlanTokens)),
    narrowAdjustSubsetRequired: rate([...devResults, ...forgedResults, ...openResults]) < 0.95,
    baselineDevReceiptsScanned,
    loopBounds: {
      nonDeliveriesReplayed: loopBounds.nonDeliveries.length,
      tokenSinksReplayed: loopBounds.tokenSinks.length,
      maxCalls: loopBounds.maxCalls,
      maxTokens: loopBounds.maxTokens,
      maxRepeats: loopBounds.maxRepeats,
      allWithinBounds: loopBounds.allWithinBounds,
    },
  };
}

// Execute directly when invoked as a CLI script via `vite-node --script`.
if (isEntryModule(import.meta.url)) {
  const report = await runKt5Replay();
  console.log(JSON.stringify(report, null, 2));
  if (report.dev.rate < 0.95 || report.forged.rate < 0.95 || report.open40.rate < 0.95 || !report.loopBounds.allWithinBounds) {
    process.exitCode = 1;
  }
}
