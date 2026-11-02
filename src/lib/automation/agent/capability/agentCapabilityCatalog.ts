import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import { OP_DEFINITIONS } from '@/engine/ops/registry';
import { AI_TREATMENT_PORTABLE_LOOK_IDS } from '@/lib/automation/project/aiTreatmentPlan';
import { AGENT_EFFECT_OPS_V1 } from '@/lib/automation/agent/agentEffect';
import { AGENT_LAYER_STACK_ACTIONS_V1, AGENT_LAYER_STACK_STYLE_PRESET_IDS_V1 } from '@/lib/automation/agent/layer/agentLayerStack';
import { AGENT_SELECTION_OPERATIONS_V1 } from '@/lib/automation/agent/selection/agentSelection';
import { AGENT_LAYER_MASK_OPERATIONS_V1 } from '@/lib/automation/agent/layer/agentLayerMask';
import { AUTOMATION_PHOTO_ACTIONS, type AutomationPhotoActionId } from '@/lib/automation/recipe/recipeTypes';
import { AGENT_AUTHORITY_PROFILES, type AgentAuthorityProfileId } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import {
  AGENT_RESIZE_CANVAS_CHECKED_LOCAL_STATUS_V1,
  type AgentCheckedLocalInvariantKindV1,
} from '@/lib/automation/agent/local/agentCheckedLocalInvariantProof';

/** A small, display-safe vocabulary: it describes consent, never an internal handle. */
export type AgentCapabilityAvailability = 'agent-run' | 'reviewed-local' | 'manual-only';
export type AgentCapabilityAuthority = 'agent-with-review' | 'checked-local' | 'human-target-and-review' | 'human-gesture-required';
export type AgentCapabilityIntent = 'inspect' | 'adjust' | 'layers' | 'selection' | 'transform' | 'text' | 'retouch' | 'canvas-and-output';

export interface AgentCapabilityItem {
  /** Stable catalog key for UI state only; it is never a document reference. */
  readonly id: string;
  readonly intent: AgentCapabilityIntent;
  readonly title: string;
  readonly description: string;
  readonly availability: AgentCapabilityAvailability;
  readonly authority: AgentCapabilityAuthority;
  /** Search-only, product-facing words. No parameter schema or document handles. */
  readonly keywords: readonly string[];
  /** Bounded display labels for a family of local operations. */
  readonly operations?: readonly string[];
  /** Consent surface metadata; this never adds a provider-callable operation. */
  readonly profiles?: readonly AgentAuthorityProfileId[];
  /** Exact local postcondition families that may be proven by a later surface. */
  readonly checkedLocalProofKinds?: readonly AgentCheckedLocalInvariantKindV1[];
}

export interface AgentCapabilitySearchOptions {
  readonly intent?: AgentCapabilityIntent;
  readonly availability?: AgentCapabilityAvailability;
  readonly query?: string;
  readonly limit?: number;
}

export interface AgentCapabilityCatalogSummaryV1 {
  readonly total: number;
  readonly agentRun: number;
  readonly reviewedLocal: number;
  readonly manualOnly: number;
  readonly intentCount: number;
}

const MAX_PROVIDER_CAPABILITY_SUMMARY_CHARS = 4_096;
const MAX_SEARCH_RESULTS = 48;
const UNSAFE_PROVIDER_TEXT = /(?:layer-[0-9]|\b(?:file|folder|path|seed)\b|\b(?:coordinate|coordinates)\b|\b[xy]\s*:)/iu;

/** Surface readiness is UI-facing only; it must not be used to mint provider authority. */
export const AGENT_AUTHORITY_PROFILE_SURFACES_V1 = Object.freeze(
  (Object.keys(AGENT_AUTHORITY_PROFILES) as AgentAuthorityProfileId[]).map((id) => Object.freeze({
    id,
    surface: AGENT_AUTHORITY_PROFILES[id].surface,
    // Every graduated surface now has a local runtime; readiness never grants
    // provider or mutation authority by itself.
    ready: true,
  })),
);

function freezeItem(item: AgentCapabilityItem): AgentCapabilityItem {
  return Object.freeze({
    ...item,
    keywords: Object.freeze([...item.keywords]),
    ...(item.operations ? { operations: Object.freeze([...item.operations]) } : {}),
    ...(item.profiles ? { profiles: Object.freeze([...item.profiles]) } : {}),
    ...(item.checkedLocalProofKinds ? { checkedLocalProofKinds: Object.freeze([...item.checkedLocalProofKinds]) } : {}),
  });
}

function titleCaseOperation(value: string): string {
  return value.split('-').map((part) => part.length === 0 ? part : part[0]!.toUpperCase() + part.slice(1)).join(' ');
}

const effectDefinitions = new Map(OP_DEFINITIONS.map((definition) => [definition.type, definition]));

/** Registry-derived public labels. Parameters, seeds, and shader details never enter the catalog. */
export const AGENT_SCALAR_EFFECT_LABELS_V1 = Object.freeze(AGENT_EFFECT_OPS_V1.map((operation) => effectDefinitions.get(operation)?.label ?? titleCaseOperation(operation)));
export const AGENT_SELECTION_LABELS_V1 = Object.freeze(AGENT_SELECTION_OPERATIONS_V1.map(titleCaseOperation));
/** Matches the Agent provider's whole-image action policy; the omitted operations need local authority. */
export const AGENT_PROVIDER_UNSAFE_PHOTO_ACTION_IDS_V1 = Object.freeze([
  'content-aware-fill',
  'extract-palette',
  'match-color-to-below',
] as const satisfies readonly AutomationPhotoActionId[]);
const unsafePhotoActionIds = new Set<AutomationPhotoActionId>(AGENT_PROVIDER_UNSAFE_PHOTO_ACTION_IDS_V1);
export const AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1 = Object.freeze(AUTOMATION_PHOTO_ACTIONS
  .map((action) => action.id)
  .filter((action): action is AutomationPhotoActionId => !unsafePhotoActionIds.has(action)));
export const AGENT_PHOTO_ACTION_LABELS_V1 = Object.freeze(AUTOMATION_PHOTO_ACTIONS
  .filter((action) => AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1.includes(action.id))
  .map((action) => action.label));
export const AGENT_LAYER_STACK_ACTION_LABELS_V1 = Object.freeze(AGENT_LAYER_STACK_ACTIONS_V1.map(titleCaseOperation));
export const AGENT_LAYER_STYLE_PRESET_LABELS_V1 = Object.freeze(AGENT_LAYER_STACK_STYLE_PRESET_IDS_V1.map((presetId) => LAYER_STYLE_PRESETS.find((preset) => preset.id === presetId)?.label ?? titleCaseOperation(presetId)));
export const AGENT_PORTABLE_LOOK_LABELS_V1 = Object.freeze(AI_TREATMENT_PORTABLE_LOOK_IDS.map(titleCaseOperation));

/**
 * The Browse Capabilities source of truth. “Agent Run” means the model can
 * propose it through the typed harness and each mutation still receives the
 * normal exact local review/checkpoint. Local/manual rows are intentional
 * boundaries, not implied provider capabilities.
 */
export const AGENT_CAPABILITY_CATALOG_V1: readonly AgentCapabilityItem[] = Object.freeze([
  freezeItem({ id: 'inspect-document', intent: 'inspect', title: 'Inspect Document and Image', description: 'Read the current document state, visible preview, and approved image measurements before choosing an edit.', availability: 'agent-run', authority: 'agent-with-review', keywords: ['status', 'preview', 'histogram', 'measurement', 'analyze'] }),
  freezeItem({ id: 'non-destructive-effects', intent: 'adjust', title: 'Non-Destructive Effects', description: 'Add, tune, disable, or remove registry-bounded adjustment and filter effects without baking pixels.', availability: 'agent-run', authority: 'agent-with-review', keywords: ['tone', 'color', 'blur', 'sharpen', 'noise', 'stylize', 'filter', 'adjustment'], operations: AGENT_SCALAR_EFFECT_LABELS_V1, profiles: ['interactive-s', 'procedure-m'], checkedLocalProofKinds: ['set-effect-enabled'] }),
  freezeItem({ id: 'portable-looks', intent: 'adjust', title: 'Portable Looks', description: 'Apply any built-in audited look as editable local effects.', availability: 'agent-run', authority: 'agent-with-review', keywords: ['look', 'vivid', 'matte', 'sepia', 'grade'], operations: AGENT_PORTABLE_LOOK_LABELS_V1 }),
  freezeItem({ id: 'photo-actions', intent: 'adjust', title: 'Reviewed Photo Actions', description: 'Propose one bounded whole-image cleanup or stylization action and review the exact result before continuing.', availability: 'agent-run', authority: 'agent-with-review', keywords: ['denoise', 'dehaze', 'equalize', 'stylize', 'cleanup'], operations: AGENT_PHOTO_ACTION_LABELS_V1 }),
  freezeItem({ id: 'layer-properties', intent: 'layers', title: 'Layer Properties', description: 'Change visibility, opacity, blend mode, and compatible adjustment-layer settings through an observed layer target.', availability: 'agent-run', authority: 'agent-with-review', keywords: ['visibility', 'opacity', 'blend', 'adjustment'], profiles: ['interactive-s', 'procedure-m'], checkedLocalProofKinds: ['set-layer-opacity', 'set-layer-visibility'] }),
  freezeItem({ id: 'layer-stack', intent: 'layers', title: 'Layer Stack and Groups', description: 'Add a raster or supported adjustment layer, then rename and organize compatible layer stacks, groups, clipping, locks, labels, and adjustment scope with a fresh review after each change.', availability: 'agent-run', authority: 'agent-with-review', keywords: ['add layer', 'adjustment layer', 'rename', 'group', 'ungroup', 'clipping', 'lock', 'label', 'scope'], operations: AGENT_LAYER_STACK_ACTION_LABELS_V1 }),
  freezeItem({ id: 'layer-style-presets', intent: 'layers', title: 'Layer Style Presets', description: 'Apply editable built-in layer styles to a compatible observed layer.', availability: 'agent-run', authority: 'agent-with-review', keywords: ['shadow', 'outline', 'glow', 'stroke', 'bevel', 'style'], operations: AGENT_LAYER_STYLE_PRESET_LABELS_V1 }),
  freezeItem({ id: 'selection-algebra', intent: 'selection', title: 'Selection Algebra', description: 'Use whole-document selection operations, local feather, grow, shrink, border, Color Range refinements, or an observed active layer’s bounds or text outline, and re-apply a selection you saved yourself by slot. It does not ask a provider to draw a target, name a layer, or name a color: Color Range uses only a human-established foreground, background, or last-picked color.', availability: 'agent-run', authority: 'agent-with-review', keywords: ['select', 'invert', 'feather', 'grow', 'shrink', 'border', 'layer bounds', 'text outline', 'color range', 'foreground', 'background', 'saved', 'load', 'slot'], profiles: ['interactive-s', 'procedure-m'], operations: AGENT_SELECTION_LABELS_V1 }),
  freezeItem({ id: 'layer-transform', intent: 'transform', title: 'Layer Transform and Alignment', description: 'Set position, rotate, center, align, snap to a closed non-center anchor, fit, or fill a compatible observed layer using document or existing-selection context.', availability: 'agent-run', authority: 'agent-with-review', keywords: ['move', 'rotate', 'align', 'snap', 'anchor', 'center', 'fit', 'fill'] }),
  freezeItem({ id: 'raster-layer-flip', intent: 'transform', title: 'Whole Raster Layer Flip', description: 'Flip the current editable raster layer horizontally or vertically only when there is no active selection and the current Canvas renderer can capture exact source and mask snapshots for undo and redo. Every flip requires a fresh visual review.', availability: 'agent-run', authority: 'checked-local', keywords: ['flip', 'mirror', 'horizontal', 'vertical', 'raster', 'undo', 'redo'] }),
  freezeItem({ id: 'canvas-size', intent: 'transform', title: 'Document Geometry', description: 'Resize the canvas within local memory limits, or flip and quarter-rotate the whole document through native reversible history; review the result before the next action.', availability: 'agent-run', authority: 'agent-with-review', keywords: ['resize', 'canvas', 'dimensions', 'flip', 'mirror', 'rotate'], profiles: ['interactive-s'], ...(AGENT_RESIZE_CANVAS_CHECKED_LOCAL_STATUS_V1.available ? {} : { checkedLocalProofKinds: [] }) }),
  freezeItem({ id: 'text-creation', intent: 'text', title: 'Text Creation', description: 'Add reviewed text with font family, size, weight, stretch, tracking, line height, alignment, color, and italic choices.', availability: 'agent-run', authority: 'agent-with-review', keywords: ['text', 'title', 'caption', 'font', 'typography', 'tracking', 'line height'], profiles: ['interactive-s', 'procedure-m'] }),
  freezeItem({ id: 'text-content-update', intent: 'text', title: 'Editable Text Content', description: 'Replace the active editable text with exact requested copy while preserving uniform formatting and native Undo. Mixed formatting and text that cannot fit require local editing.', availability: 'agent-run', authority: 'agent-with-review', keywords: ['text', 'replace', 'copy', 'headline', 'editable'] }),
  freezeItem({ id: 'paint-and-fill', intent: 'retouch', title: 'Paint, Erase, Fill, and Gradients', description: 'Available locally with the editor tools. A person chooses the stroke or area because these alter pixels.', availability: 'reviewed-local', authority: 'human-target-and-review', keywords: ['paint', 'brush', 'eraser', 'bucket', 'fill', 'gradient'] }),
  freezeItem({ id: 'healing-and-clone', intent: 'retouch', title: 'Healing and Clone Retouching', description: 'Available locally with explicit source and target choice. The agent can explain a workflow but cannot select either area.', availability: 'reviewed-local', authority: 'human-target-and-review', keywords: ['heal', 'clone', 'retouch', 'blemish', 'repair'] }),
  freezeItem({ id: 'liquify-and-content-aware', intent: 'retouch', title: 'Liquify and Targeted Content-Aware Work', description: 'Available as reviewed local editing. A person must define the intended subject or removal area and approve the local preview.', availability: 'reviewed-local', authority: 'human-target-and-review', keywords: ['liquify', 'content-aware', 'remove', 'warp', 'subject'] }),
  freezeItem({ id: 'palette-and-match-color', intent: 'adjust', title: 'Palette Extraction and Match Color', description: 'Available locally when a person chooses the source relationship or confirms the resulting palette; the agent cannot infer either from private document pixels.', availability: 'reviewed-local', authority: 'human-target-and-review', keywords: ['palette', 'extract', 'match', 'color', 'swatches'] }),
  freezeItem({ id: 'crop-and-pixel-transform', intent: 'canvas-and-output', title: 'Crop and Pixel Transform', description: 'Available locally with a person-defined crop or destructive pixel transform and an exact preview.', availability: 'reviewed-local', authority: 'human-target-and-review', keywords: ['crop', 'flip', 'scale', 'destructive'] }),
  freezeItem({ id: 'masks-and-merge', intent: 'layers', title: 'Masks, Merge, and Flatten', description: 'Available locally. These operations can discard editability or change pixel ownership, so the model cannot perform them directly.', availability: 'manual-only', authority: 'human-target-and-review', keywords: ['mask', 'merge', 'flatten', 'rasterize'] }),
  freezeItem({ id: 'layer-mask-authoring', intent: 'layers', title: 'Layer Mask Authoring', description: 'Add a white, black, or selection-shaped mask to the active layer, or disable and re-enable an existing mask. Every change is reversible through Undo; applying or deleting a mask remains a local task for a person.', availability: 'agent-run', authority: 'agent-with-review', keywords: ['mask', 'white', 'black', 'selection', 'enable', 'disable', 'undo'], profiles: ['interactive-s', 'procedure-m'], operations: AGENT_LAYER_MASK_OPERATIONS_V1 }),
  freezeItem({ id: 'reviewed-bounded-export', intent: 'canvas-and-output', title: 'Reviewed Bounded Export', description: 'An agent may request one exact local export for review; a person approves the format, filename pattern, and download gesture. Browser download requests remain a one-use human gesture and do not prove disk persistence.', availability: 'reviewed-local', authority: 'human-gesture-required', keywords: ['export', 'download', 'format', 'filename', 'reviewed', 'batch'] }),
  freezeItem({ id: 'reviewed-cross-document-copy', intent: 'canvas-and-output', title: 'Reviewed Embedded Document Copy', description: 'Choose a local source tab and review an embedded copy into the current document. It retains no live link or external source authority.', availability: 'reviewed-local', authority: 'human-target-and-review', keywords: ['copy', 'place', 'document', 'embedded', 'local tab'] }),
  freezeItem({ id: 'open-save', intent: 'canvas-and-output', title: 'Open and Save', description: 'A person uses browser pickers to open or save. The agent cannot choose a destination, replace saved output, or obtain arbitrary file authority.', availability: 'manual-only', authority: 'human-gesture-required', keywords: ['open', 'save', 'picker', 'destination'] }),
  freezeItem({ id: 'local-3d-lut-import', intent: 'adjust', title: 'Local 3D LUT Import', description: 'A person selects a bounded local .cube file through the browser picker. The agent cannot choose, upload, inspect, or create LUT assets.', availability: 'manual-only', authority: 'human-gesture-required', keywords: ['cube', 'lut', 'color grade', 'file picker', 'local'] }),
]);

/** A display-only projection for capability discovery. Counts never grant authority. */
export const AGENT_CAPABILITY_CATALOG_SUMMARY_V1: AgentCapabilityCatalogSummaryV1 = Object.freeze({
  total: AGENT_CAPABILITY_CATALOG_V1.length,
  agentRun: AGENT_CAPABILITY_CATALOG_V1.filter((item) => item.availability === 'agent-run').length,
  reviewedLocal: AGENT_CAPABILITY_CATALOG_V1.filter((item) => item.availability === 'reviewed-local').length,
  manualOnly: AGENT_CAPABILITY_CATALOG_V1.filter((item) => item.availability === 'manual-only').length,
  intentCount: new Set(AGENT_CAPABILITY_CATALOG_V1.map((item) => item.intent)).size,
});

function normalizedWords(value: string): readonly string[] {
  return value.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Returns stable catalog results; a blank query is useful for the first Browse Capabilities screen. */
export function searchAgentCapabilitiesV1(options: AgentCapabilitySearchOptions = {}): readonly AgentCapabilityItem[] {
  const limit = Number.isSafeInteger(options.limit) ? Math.min(MAX_SEARCH_RESULTS, Math.max(1, options.limit!)) : MAX_SEARCH_RESULTS;
  const queryTerms = normalizedWords(options.query ?? '');
  return AGENT_CAPABILITY_CATALOG_V1.filter((item) => {
    if (options.intent && item.intent !== options.intent) return false;
    if (options.availability && item.availability !== options.availability) return false;
    if (queryTerms.length === 0) return true;
    const searchable = normalizedWords([item.title, item.description, ...item.keywords, ...(item.operations ?? [])].join(' '));
    return queryTerms.every((term) => searchable.some((word) => word.includes(term)));
  }).slice(0, limit);
}

/** A bounded disclosure for a provider prompt; it has no tool schema, target handles, or local secrets. */
export function agentProviderCapabilitySummaryV1(maxChars = MAX_PROVIDER_CAPABILITY_SUMMARY_CHARS): string {
  const boundedLimit = Number.isSafeInteger(maxChars) ? Math.min(MAX_PROVIDER_CAPABILITY_SUMMARY_CHARS, Math.max(256, maxChars)) : MAX_PROVIDER_CAPABILITY_SUMMARY_CHARS;
  const lines: string[] = [];
  for (const item of AGENT_CAPABILITY_CATALOG_V1) {
    // Local reviews and human gestures stay out of provider context entirely.
    if (item.availability !== 'agent-run') continue;
    const line = item.title + ' (' + item.availability + '): ' + item.description;
    if (line.length > boundedLimit) continue;
    if (lines.join('\n').length + line.length + (lines.length === 0 ? 0 : 1) > boundedLimit) break;
    lines.push(line);
  }
  return lines.join('\n');
}

export function isProviderSafeCapabilityTextV1(value: string): boolean {
  return value.length <= MAX_PROVIDER_CAPABILITY_SUMMARY_CHARS && !UNSAFE_PROVIDER_TEXT.test(value);
}
