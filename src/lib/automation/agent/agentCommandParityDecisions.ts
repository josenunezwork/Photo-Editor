/**
 * Recorded exposure decisions for every pinned editor command.
 *
 * A decision record, not an authority grant. Writing `tier: 'agent-run'` here
 * makes nothing reachable: the parser, the execution policy, and the tool
 * surface never read this module. `scripts/check-agent-parity.ts` reads the tree
 * and compares it against these tables, so the gate reads the code and the code
 * never reads the gate; nothing under an execution path may import this file.
 * Every pinned command needs a row, because a command with no row is
 * indistinguishable from one nobody considered, and a command registered with
 * scalar params and no seed can become agent-reachable without anyone deciding
 * it should be — `.codex/imp18-a-parity-gate.md` has the case that produced this
 * table.
 *
 * ## What "reachable" means here (read this before adding a row)
 * **Reachability means the Agent Run typed tool surface — `AGENT_TOOL_NAMES` in
 * `agentRunProtocol.ts`, sixteen tools — can cause this command's effect.** It
 * explicitly does **not** include the generic `run-editor-command` on the
 * Automation-panel bridge (`recipe/commands.ts`, dispatched in
 * `automationMutationExecutor.ts`): that bridge is a human-visible panel inbox,
 * not a provider tool. If reachability included it, every pinned id would be
 * "reachable" and this table would measure nothing.
 *
 * ## Honesty about the two directions
 * - **registry -> command is mechanical.** The gate proves every member of
 *   every agent registry is either claimed by a reachability row or excused in
 *   `AGENT_OPS_WITHOUT_MENU_COMMANDS_V1`. A new agent op cannot land without
 *   someone claiming or excusing it.
 * - **command -> registry is a hand audit.** Nothing proves the reverse
 *   direction, so its failure mode is a *missed* reachable command that stays
 *   tiered below `agent-run`. Reachability is deliberately never derived from id
 *   spelling: `noise-rgb` is `editor.filter.rgb-noise`, `polar-coords` is
 *   `editor.filter.polar-coordinates`, `invert-perceptual` is
 *   `editor.image.invert`, and the selection op `clear` is `editor.select.none`.
 *   A suffix rule would systematically under-report, and an under-report is the
 *   exact bug this file exists to catch.
 *
 * ## Changing a tier
 * A promotion is a **one-line data change** here plus, when the command becomes
 * reachable, one line in `AGENT_COMMAND_REACHABILITY_V1`. Keep it that way: the
 * entries are one per line and ordered by id exactly as the pin is ordered, so a
 * diff against `editorCommandCatalogPin.ts` reads line for line.
 */
import type { AutomationPhotoActionId } from '@/lib/automation/recipe/recipeTypes';
import { AI_TREATMENT_PORTABLE_LOOK_IDS } from '@/lib/automation/project/aiTreatmentPlan';
import type { AgentAdjustmentOpV1 } from './agentAdjustment';
import { AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1, type AgentCapabilityAvailability } from './capability/agentCapabilityCatalog';
import { AGENT_EFFECT_OPS_V1, type AgentEffectOpV1 } from './agentEffect';
import { AGENT_LAYER_STACK_ACTIONS_V1, type AgentLayerStackActionIdV1 } from './layer/agentLayerStack';
import { AGENT_LAYER_MASK_OPERATIONS_V1, type AgentLayerMaskOperationV1 } from './layer/agentLayerMask';
import { AGENT_LAYER_TRANSFORM_OPERATIONS_V1, type AgentLayerTransformOperationIdV1 } from './layer/agentLayerTransform';
import { AGENT_RASTER_TRANSFORM_OPERATIONS_V1, type AgentRasterTransformOperationV1 } from './agentRasterTransform';
import { AGENT_RESIZE_CANVAS_OPERATIONS_V1, type AgentDocumentGeometryOperationV1 } from './recipe/agentRecipeActions';
import { AGENT_SELECTION_OPERATIONS_V1, type AgentSelectionOperationV1 } from './selection/agentSelection';

const OWN = Object.prototype.hasOwnProperty;

/**
 * The capability catalog's `availability` vocabulary verbatim, so a reader never
 * holds two ladders in their head. The `satisfies` clause is the proof: if the
 * catalog's union ever changes, this breaks the build here instead of drifting.
 */
export const AGENT_COMMAND_PARITY_TIERS_V1 = Object.freeze([
  'agent-run', 'reviewed-local', 'manual-only',
] as const satisfies readonly AgentCapabilityAvailability[]);
export type AgentCommandParityTierV1 = typeof AGENT_COMMAND_PARITY_TIERS_V1[number];

export interface AgentCommandParityDecisionV1 {
  readonly tier: AgentCommandParityTierV1;
  /** One line. Terse is fine and repetition across a group is fine; empty is not. */
  readonly rationale: string;
}

/**
 * The mutating Agent Run tool surfaces, plus `inspect` for the three read-only
 * tools. `add-adjustment` and `inspect` carry no rows by design (see
 * `AGENT_UNUSED_REACHABILITY_SURFACES_V1`); they stay in the union because they
 * are real tools and a later lane may need them.
 */
export const AGENT_REACHABILITY_SURFACES_V1 = Object.freeze([
  'manage-effect', 'add-adjustment', 'manage-selection', 'manage-layer-stack',
  'manage-layer-mask',
  'transform-layer', 'transform-raster-layer', 'resize-canvas', 'apply-portable-look',
  'add-text-layer', 'apply-recipe-photo-action', 'set-layer-properties', 'inspect',
] as const);
export type AgentReachabilitySurfaceV1 = typeof AGENT_REACHABILITY_SURFACES_V1[number];

export type AgentPortableLookIdV1 = typeof AI_TREATMENT_PORTABLE_LOOK_IDS[number];

/**
 * A typed claim that one pinned command's effect is expressible on one tool
 * surface, naming the exact registry member it lands on. Typing `op` against the
 * live registries makes a removed op a compile error rather than a stale row.
 */
export type AgentCommandReachabilityRowV1 =
  | Readonly<{ surface: 'manage-effect'; op: AgentEffectOpV1 }>
  | Readonly<{ surface: 'add-adjustment'; op: AgentAdjustmentOpV1 }>
  | Readonly<{ surface: 'manage-selection'; op: AgentSelectionOperationV1 }>
  | Readonly<{ surface: 'manage-layer-stack'; op: AgentLayerStackActionIdV1 }>
  | Readonly<{ surface: 'manage-layer-mask'; op: AgentLayerMaskOperationV1 }>
  | Readonly<{ surface: 'transform-layer'; op: AgentLayerTransformOperationIdV1 }>
  | Readonly<{ surface: 'transform-raster-layer'; op: AgentRasterTransformOperationV1 }>
  | Readonly<{ surface: 'resize-canvas'; op: 'resize-canvas' | AgentDocumentGeometryOperationV1 }>
  | Readonly<{ surface: 'apply-portable-look'; op: AgentPortableLookIdV1 }>
  | Readonly<{ surface: 'add-text-layer'; op: 'add-text-layer' }>
  | Readonly<{ surface: 'apply-recipe-photo-action'; op: AutomationPhotoActionId }>
  | Readonly<{ surface: 'set-layer-properties'; op: 'visible' | 'opacityBps' | 'blendMode' }>
  | Readonly<{ surface: 'inspect'; op: 'get-status' | 'inspect-image' | 'inspect-rect' }>;

/**
 * Surfaces that deliberately carry no reachability row.
 *
 * - `add-adjustment` exposes five ops (`AGENT_ADJUSTMENT_OPS_V1`) that are a
 *   strict subset of `AGENT_EFFECT_OPS_V1`, so every id it could claim is
 *   already claimed on the broader `manage-effect` surface.
 * - `inspect` reads state; no pinned menu command is an inspection.
 */
export const AGENT_UNUSED_REACHABILITY_SURFACES_V1: Readonly<Record<string, string>> = Object.freeze({
  'add-adjustment': 'AGENT_ADJUSTMENT_OPS_V1 is a strict subset of AGENT_EFFECT_OPS_V1; those ids are claimed on manage-effect.',
  'inspect': 'The three read-only tools report state and match no pinned menu command.',
});

/**
 * Registry members with no pinned menu-command counterpart, each with the reason
 * the editor surface has no equivalent row. The gate requires every registry
 * member to be claimed by a reachability row or excused here.
 */
export const AGENT_OPS_WITHOUT_MENU_COMMANDS_V1: Readonly<Record<string, string>> = Object.freeze({
  'manage-layer-mask:set-mask-enabled': 'editor.layer.toggle-layer-mask is already claimed by the pre-existing manage-layer-stack explicit-state operation; a second row would be duplicate, not new reachability.',
  'manage-layer-stack:set-adjustment-scope': 'Adjustment-scope items render only while an adjustment layer is active, so no row exists on the pinned default surface.',
  'transform-layer:set-position': 'Absolute layer coordinates have no menu command; the editor offers align, center, fit, fill, and snap instead.',
});

/**
 * The seven agent registries the gate sweeps for closure. Adding a registry here
 * is how a future tool surface joins the proof.
 */
export const AGENT_PARITY_REGISTRY_CLOSURE_V1: readonly Readonly<{
  surface: AgentReachabilitySurfaceV1;
  registry: string;
  members: readonly string[];
}>[] = Object.freeze([
  Object.freeze({ surface: 'manage-effect' as const, registry: 'AGENT_EFFECT_OPS_V1', members: AGENT_EFFECT_OPS_V1 }),
  Object.freeze({ surface: 'manage-selection' as const, registry: 'AGENT_SELECTION_OPERATIONS_V1', members: AGENT_SELECTION_OPERATIONS_V1 }),
  Object.freeze({ surface: 'manage-layer-stack' as const, registry: 'AGENT_LAYER_STACK_ACTIONS_V1', members: AGENT_LAYER_STACK_ACTIONS_V1 }),
  Object.freeze({ surface: 'manage-layer-mask' as const, registry: 'AGENT_LAYER_MASK_OPERATIONS_V1', members: AGENT_LAYER_MASK_OPERATIONS_V1 }),
  Object.freeze({ surface: 'transform-layer' as const, registry: 'AGENT_LAYER_TRANSFORM_OPERATIONS_V1', members: AGENT_LAYER_TRANSFORM_OPERATIONS_V1 }),
  Object.freeze({ surface: 'transform-raster-layer' as const, registry: 'AGENT_RASTER_TRANSFORM_OPERATIONS_V1', members: AGENT_RASTER_TRANSFORM_OPERATIONS_V1 }),
  Object.freeze({ surface: 'resize-canvas' as const, registry: 'AGENT_RESIZE_CANVAS_OPERATIONS_V1', members: AGENT_RESIZE_CANVAS_OPERATIONS_V1 }),
  Object.freeze({ surface: 'apply-recipe-photo-action' as const, registry: 'AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1', members: AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1 }),
  Object.freeze({ surface: 'apply-portable-look' as const, registry: 'AI_TREATMENT_PORTABLE_LOOK_IDS', members: AI_TREATMENT_PORTABLE_LOOK_IDS }),
]);

/**
 * Hand-audited: for each pinned id the Agent Run tool surface can reach, the
 * surface and the exact registry member it lands on. Ordered by id.
 */
export const AGENT_COMMAND_REACHABILITY_V1: Readonly<Record<string, AgentCommandReachabilityRowV1>> = Object.freeze({
  'editor.filter.box-blur': { surface: 'manage-effect', op: 'box-blur' },
  'editor.filter.chromatic-aberration': { surface: 'manage-effect', op: 'chromatic-aberration' },
  'editor.filter.comic': { surface: 'manage-effect', op: 'comic' },
  'editor.filter.dither': { surface: 'manage-effect', op: 'dither' },
  'editor.filter.edge-detect': { surface: 'manage-effect', op: 'edge-detect' },
  'editor.filter.emboss': { surface: 'manage-effect', op: 'emboss' },
  'editor.filter.gaussian-blur': { surface: 'manage-effect', op: 'gaussian-blur' },
  'editor.filter.glow': { surface: 'manage-effect', op: 'glow' },
  'editor.filter.halftone': { surface: 'manage-effect', op: 'halftone' },
  'editor.filter.high-pass': { surface: 'manage-effect', op: 'high-pass' },
  'editor.filter.kaleidoscope': { surface: 'manage-effect', op: 'kaleidoscope' },
  'editor.filter.lens-correction': { surface: 'manage-effect', op: 'lens-correction' },
  'editor.filter.lens-distortion': { surface: 'manage-effect', op: 'lens-distortion' },
  'editor.filter.lens-flare': { surface: 'manage-effect', op: 'lens-flare' },
  'editor.filter.light-leak': { surface: 'manage-effect', op: 'light-leak' },
  'editor.filter.motion-blur': { surface: 'manage-effect', op: 'motion-blur' },
  'editor.filter.oil-paint': { surface: 'manage-effect', op: 'oil-paint' },
  'editor.filter.pinch-bulge': { surface: 'manage-effect', op: 'pinch' },
  'editor.filter.pixelize': { surface: 'manage-effect', op: 'pixelize' },
  'editor.filter.polar-coordinates': { surface: 'manage-effect', op: 'polar-coords' },
  'editor.filter.radial-blur': { surface: 'manage-effect', op: 'radial-blur' },
  'editor.filter.ripple': { surface: 'manage-effect', op: 'ripple' },
  'editor.filter.scanlines-crt': { surface: 'manage-effect', op: 'scanlines' },
  'editor.filter.sharpen': { surface: 'manage-effect', op: 'sharpen' },
  'editor.filter.sketch': { surface: 'manage-effect', op: 'sketch' },
  'editor.filter.tilt-shift': { surface: 'manage-effect', op: 'tilt-shift' },
  'editor.filter.twirl': { surface: 'manage-effect', op: 'twirl' },
  'editor.filter.unsharp-mask': { surface: 'manage-effect', op: 'unsharp-mask' },
  'editor.filter.vignette': { surface: 'manage-effect', op: 'vignette' },
  'editor.filter.waves': { surface: 'manage-effect', op: 'waves' },
  'editor.image.adaptive-equalize-clahe': { surface: 'apply-recipe-photo-action', op: 'adaptive-equalize' },
  'editor.image.black-white': { surface: 'manage-effect', op: 'black-white' },
  'editor.image.brightness-contrast': { surface: 'manage-effect', op: 'brightness-contrast' },
  'editor.image.canny-edges': { surface: 'apply-recipe-photo-action', op: 'canny-edges' },
  'editor.image.canvas-size': { surface: 'resize-canvas', op: 'resize-canvas' },
  'editor.image.channel-mixer': { surface: 'manage-effect', op: 'channel-mixer' },
  'editor.image.clarity': { surface: 'manage-effect', op: 'clarity' },
  'editor.image.cmyk-halftone': { surface: 'apply-recipe-photo-action', op: 'halftone' },
  'editor.image.color-balance': { surface: 'manage-effect', op: 'color-balance' },
  'editor.image.color-fill': { surface: 'manage-effect', op: 'color-fill' },
  'editor.image.color-temperature': { surface: 'manage-effect', op: 'color-temperature' },
  'editor.image.crosshatch-sketch': { surface: 'apply-recipe-photo-action', op: 'crosshatch' },
  'editor.image.dehaze': { surface: 'apply-recipe-photo-action', op: 'dehaze' },
  'editor.image.denoise-non-local-means': { surface: 'apply-recipe-photo-action', op: 'denoise' },
  'editor.image.desaturate': { surface: 'manage-effect', op: 'desaturate' },
  'editor.image.dither-floyd-steinberg': { surface: 'apply-recipe-photo-action', op: 'dither' },
  'editor.image.edge-preserving-smooth-anisotropic': { surface: 'apply-recipe-photo-action', op: 'anisotropic-smooth' },
  'editor.image.equalize': { surface: 'apply-recipe-photo-action', op: 'equalize' },
  'editor.image.exposure': { surface: 'manage-effect', op: 'exposure' },
  'editor.image.gradient-map': { surface: 'manage-effect', op: 'gradient-map' },
  'editor.image.flip-horizontal': { surface: 'resize-canvas', op: 'flip-horizontal' },
  'editor.image.flip-vertical': { surface: 'resize-canvas', op: 'flip-vertical' },
  'editor.image.hue-saturation': { surface: 'manage-effect', op: 'hue-saturation' },
  'editor.image.ink-sketch-xdog': { surface: 'apply-recipe-photo-action', op: 'ink-sketch' },
  'editor.image.invert': { surface: 'manage-effect', op: 'invert-perceptual' },
  'editor.image.levels': { surface: 'manage-effect', op: 'levels' },
  'editor.image.linear-invert': { surface: 'manage-effect', op: 'invert-linear' },
  'editor.image.low-poly': { surface: 'apply-recipe-photo-action', op: 'low-poly' },
  'editor.image.median-filter': { surface: 'apply-recipe-photo-action', op: 'median-denoise' },
  'editor.image.normal-map': { surface: 'apply-recipe-photo-action', op: 'normal-map' },
  'editor.image.painterly-anisotropic-kuwahara': { surface: 'apply-recipe-photo-action', op: 'oil-paint' },
  'editor.image.photo-filter': { surface: 'manage-effect', op: 'photo-filter' },
  'editor.image.pixel-art': { surface: 'apply-recipe-photo-action', op: 'pixel-art' },
  'editor.image.pixel-sort': { surface: 'apply-recipe-photo-action', op: 'pixel-sort' },
  'editor.image.posterize': { surface: 'manage-effect', op: 'posterize' },
  'editor.image.quantize-colors': { surface: 'apply-recipe-photo-action', op: 'quantize-colors' },
  'editor.image.retinex-msrcr': { surface: 'apply-recipe-photo-action', op: 'retinex' },
  'editor.image.rotate-90-ccw': { surface: 'resize-canvas', op: 'rotate-90-ccw' },
  'editor.image.rotate-90-cw': { surface: 'resize-canvas', op: 'rotate-90-cw' },
  'editor.image.sepia': { surface: 'manage-effect', op: 'sepia' },
  'editor.image.selective-color': { surface: 'manage-effect', op: 'selective-color' },
  'editor.image.shadows-highlights': { surface: 'manage-effect', op: 'shadows-highlights' },
  'editor.image.solarize': { surface: 'manage-effect', op: 'solarize' },
  'editor.image.split-toning': { surface: 'manage-effect', op: 'split-toning' },
  'editor.image.stipple-weighted-voronoi': { surface: 'apply-recipe-photo-action', op: 'stipple' },
  'editor.image.superpixel-mosaic': { surface: 'apply-recipe-photo-action', op: 'superpixel-mosaic' },
  'editor.image.surface-blur': { surface: 'apply-recipe-photo-action', op: 'surface-blur' },
  'editor.image.threshold': { surface: 'manage-effect', op: 'threshold' },
  'editor.image.total-variation-denoise': { surface: 'apply-recipe-photo-action', op: 'total-variation-denoise' },
  'editor.image.tritone': { surface: 'manage-effect', op: 'tritone' },
  'editor.image.vibrance': { surface: 'manage-effect', op: 'vibrance' },
  'editor.layer.add-layer-bounds-to-selection': { surface: 'manage-selection', op: 'selection-from-geometry' },
  'editor.layer.add-text-to-selection': { surface: 'manage-selection', op: 'selection-from-geometry' },
  'editor.layer.intersect-layer-bounds-with-selection': { surface: 'manage-selection', op: 'selection-from-geometry' },
  'editor.layer.intersect-text-with-selection': { surface: 'manage-selection', op: 'selection-from-geometry' },
  'editor.layer.layer-bounds-to-selection': { surface: 'manage-selection', op: 'selection-from-geometry' },
  'editor.layer.subtract-layer-bounds-from-selection': { surface: 'manage-selection', op: 'selection-from-geometry' },
  'editor.layer.subtract-text-from-selection': { surface: 'manage-selection', op: 'selection-from-geometry' },
  'editor.layer.text-to-selection': { surface: 'manage-selection', op: 'selection-from-geometry' },
  'editor.layer.add-black-layer-mask': { surface: 'manage-layer-mask', op: 'add-black-mask' },
  'editor.layer.add-mask-from-selection': { surface: 'manage-layer-mask', op: 'add-mask-from-selection' },
  'editor.layer.add-text-layer': { surface: 'add-text-layer', op: 'add-text-layer' },
  'editor.layer.add-white-layer-mask': { surface: 'manage-layer-mask', op: 'add-white-mask' },
  'editor.layer.align-layer-bottom': { surface: 'transform-layer', op: 'align' },
  'editor.layer.align-layer-horizontal-center': { surface: 'transform-layer', op: 'align' },
  'editor.layer.align-layer-left': { surface: 'transform-layer', op: 'align' },
  'editor.layer.align-layer-right': { surface: 'transform-layer', op: 'align' },
  'editor.layer.align-layer-to-selection-bottom': { surface: 'transform-layer', op: 'align' },
  'editor.layer.align-layer-to-selection-horizontal-center': { surface: 'transform-layer', op: 'align' },
  'editor.layer.align-layer-to-selection-left': { surface: 'transform-layer', op: 'align' },
  'editor.layer.align-layer-to-selection-right': { surface: 'transform-layer', op: 'align' },
  'editor.layer.align-layer-to-selection-top': { surface: 'transform-layer', op: 'align' },
  'editor.layer.align-layer-to-selection-vertical-center': { surface: 'transform-layer', op: 'align' },
  'editor.layer.align-layer-top': { surface: 'transform-layer', op: 'align' },
  'editor.layer.align-layer-vertical-center': { surface: 'transform-layer', op: 'align' },
  'editor.layer.center-layer-in-canvas': { surface: 'transform-layer', op: 'center' },
  'editor.layer.center-layer-in-selection': { surface: 'transform-layer', op: 'center' },
  'editor.layer.create-clipping-mask': { surface: 'manage-layer-stack', op: 'set-clipping' },
  'editor.layer.fill-layer-to-canvas': { surface: 'transform-layer', op: 'fill' },
  'editor.layer.fill-layer-to-selection': { surface: 'transform-layer', op: 'fill' },
  'editor.layer.fit-layer-to-canvas': { surface: 'transform-layer', op: 'fit' },
  'editor.layer.fit-layer-to-selection': { surface: 'transform-layer', op: 'fit' },
  'editor.layer.flip-layer-horizontal': { surface: 'transform-raster-layer', op: 'flip-horizontal' },
  'editor.layer.flip-layer-vertical': { surface: 'transform-raster-layer', op: 'flip-vertical' },
  'editor.layer.group-layer': { surface: 'manage-layer-stack', op: 'group' },
  'editor.layer.label-blue': { surface: 'manage-layer-stack', op: 'set-color-label' },
  'editor.layer.label-gray': { surface: 'manage-layer-stack', op: 'set-color-label' },
  'editor.layer.label-green': { surface: 'manage-layer-stack', op: 'set-color-label' },
  'editor.layer.label-none': { surface: 'manage-layer-stack', op: 'set-color-label' },
  'editor.layer.label-orange': { surface: 'manage-layer-stack', op: 'set-color-label' },
  'editor.layer.label-purple': { surface: 'manage-layer-stack', op: 'set-color-label' },
  'editor.layer.label-red': { surface: 'manage-layer-stack', op: 'set-color-label' },
  'editor.layer.label-yellow': { surface: 'manage-layer-stack', op: 'set-color-label' },
  'editor.layer.move-layer-down': { surface: 'manage-layer-stack', op: 'move' },
  'editor.layer.move-layer-to-bottom': { surface: 'manage-layer-stack', op: 'move' },
  'editor.layer.move-layer-to-top': { surface: 'manage-layer-stack', op: 'move' },
  'editor.layer.move-layer-up': { surface: 'manage-layer-stack', op: 'move' },
  'editor.layer.new-group': { surface: 'manage-layer-stack', op: 'add-group' },
  'editor.layer.new-layer': { surface: 'manage-layer-stack', op: 'add-layer' },
  'editor.layer.new-levels-adjustment-layer': { surface: 'manage-layer-stack', op: 'add-adjustment-layer' },
  'editor.layer.rename-layer': { surface: 'manage-layer-stack', op: 'rename' },
  'editor.layer.rotate-layer-90-ccw': { surface: 'transform-layer', op: 'rotate' },
  'editor.layer.rotate-layer-90-cw': { surface: 'transform-layer', op: 'rotate' },
  'editor.layer.snap-layer-to-canvas-bottom-center': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-canvas-bottom-left': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-canvas-bottom-right': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-canvas-center': { surface: 'transform-layer', op: 'center' },
  'editor.layer.snap-layer-to-canvas-center-left': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-canvas-center-right': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-canvas-top-center': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-canvas-top-left': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-canvas-top-right': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-selection-bottom-center': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-selection-bottom-left': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-selection-bottom-right': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-selection-center': { surface: 'transform-layer', op: 'center' },
  'editor.layer.snap-layer-to-selection-center-left': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-selection-center-right': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-selection-top-center': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-selection-top-left': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.snap-layer-to-selection-top-right': { surface: 'transform-layer', op: 'anchor' },
  'editor.layer.toggle-layer': { surface: 'set-layer-properties', op: 'visible' },
  'editor.layer.toggle-layer-lock': { surface: 'manage-layer-stack', op: 'set-lock' },
  'editor.layer.toggle-layer-mask': { surface: 'manage-layer-stack', op: 'set-mask-enabled' },
  'editor.layer.ungroup-layer': { surface: 'manage-layer-stack', op: 'ungroup' },
  'editor.preset.fx.beveled-button': { surface: 'manage-layer-stack', op: 'apply-style-preset' },
  'editor.preset.fx.chrome': { surface: 'manage-layer-stack', op: 'apply-style-preset' },
  'editor.preset.fx.embossed': { surface: 'manage-layer-stack', op: 'apply-style-preset' },
  'editor.preset.fx.frosted-glass': { surface: 'manage-layer-stack', op: 'apply-style-preset' },
  'editor.preset.fx.glow-pop': { surface: 'manage-layer-stack', op: 'apply-style-preset' },
  'editor.preset.fx.gold-foil': { surface: 'manage-layer-stack', op: 'apply-style-preset' },
  'editor.preset.fx.hard-shadow': { surface: 'manage-layer-stack', op: 'apply-style-preset' },
  'editor.preset.fx.neon': { surface: 'manage-layer-stack', op: 'apply-style-preset' },
  'editor.preset.fx.outline': { surface: 'manage-layer-stack', op: 'apply-style-preset' },
  'editor.preset.fx.soft-shadow': { surface: 'manage-layer-stack', op: 'apply-style-preset' },
  'editor.preset.fx.sticker': { surface: 'manage-layer-stack', op: 'apply-style-preset' },
  'editor.preset.look.bleach-bypass': { surface: 'apply-portable-look', op: 'bleach-bypass' },
  'editor.preset.look.bw-film': { surface: 'apply-portable-look', op: 'bw-film' },
  'editor.preset.look.cinematic-flare': { surface: 'apply-portable-look', op: 'cinematic-flare' },
  'editor.preset.look.clarity-pop': { surface: 'apply-portable-look', op: 'clarity-pop' },
  'editor.preset.look.comic-book': { surface: 'apply-portable-look', op: 'comic-book' },
  'editor.preset.look.cool-cinema': { surface: 'apply-portable-look', op: 'cool-cinema' },
  'editor.preset.look.cross-process': { surface: 'apply-portable-look', op: 'cross-process' },
  'editor.preset.look.cyanotype': { surface: 'apply-portable-look', op: 'cyanotype' },
  'editor.preset.look.dramatic': { surface: 'apply-portable-look', op: 'dramatic' },
  'editor.preset.look.dreamy-glow': { surface: 'apply-portable-look', op: 'dreamy-glow' },
  'editor.preset.look.lomo': { surface: 'apply-portable-look', op: 'lomo' },
  'editor.preset.look.matte-fade': { surface: 'apply-portable-look', op: 'matte-fade' },
  'editor.preset.look.oil-painting': { surface: 'apply-portable-look', op: 'oil-painting' },
  'editor.preset.look.pencil-sketch': { surface: 'apply-portable-look', op: 'pencil-sketch' },
  'editor.preset.look.portra-soft': { surface: 'apply-portable-look', op: 'portra-soft' },
  'editor.preset.look.retro-dither': { surface: 'apply-portable-look', op: 'retro-dither' },
  'editor.preset.look.risograph': { surface: 'apply-portable-look', op: 'risograph' },
  'editor.preset.look.sepia': { surface: 'apply-portable-look', op: 'sepia' },
  'editor.preset.look.teal-orange': { surface: 'apply-portable-look', op: 'teal-orange' },
  'editor.preset.look.tilt-shift-mini': { surface: 'apply-portable-look', op: 'tilt-shift-mini' },
  'editor.preset.look.vintage': { surface: 'apply-portable-look', op: 'vintage' },
  'editor.preset.look.vintage-sepia': { surface: 'apply-portable-look', op: 'vintage-sepia' },
  'editor.preset.look.vivid': { surface: 'apply-portable-look', op: 'vivid' },
  'editor.preset.look.warm-sunset': { surface: 'apply-portable-look', op: 'warm-sunset' },
  'editor.select.all': { surface: 'manage-selection', op: 'select-all' },
  'editor.select.border': { surface: 'manage-selection', op: 'border' },
  'editor.select.color-range': { surface: 'manage-selection', op: 'color-range' },
  'editor.select.feather': { surface: 'manage-selection', op: 'feather' },
  'editor.select.grow': { surface: 'manage-selection', op: 'grow' },
  'editor.select.invert': { surface: 'manage-selection', op: 'invert' },
  'editor.select.load-selection': { surface: 'manage-selection', op: 'load-saved-selection' },
  'editor.select.none': { surface: 'manage-selection', op: 'clear' },
  'editor.select.shrink': { surface: 'manage-selection', op: 'shrink' },
});

/**
 * One recorded decision per pinned editor command, ordered by id exactly as
 * `PINNED_EDITOR_COMMANDS` is ordered.
 */
export const AGENT_COMMAND_PARITY_DECISIONS_V1: Readonly<Record<string, AgentCommandParityDecisionV1>> = Object.freeze({
  'editor.edit.clear-history': { tier: 'manual-only', rationale: 'Destructive; discards the undo record the review ladder depends on.' },
  'editor.edit.clear-recent-colors': { tier: 'manual-only', rationale: 'Destructive; discards a stored user artifact.' },
  'editor.edit.command-palette': { tier: 'reviewed-local', rationale: 'Local instrument for finding a command; the harness has no palette verb.' },
  'editor.edit.content-aware-fill': { tier: 'reviewed-local', rationale: 'Provider-unsafe photo action; a person must define the removal area.' },
  'editor.edit.copy-active-layer-status': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-automation-recipe-pack': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-background-css-token': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-color-css-tokens': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-composite': { tier: 'manual-only', rationale: 'Clipboard export of rendered pixels; human gesture required.' },
  'editor.edit.copy-composite-at-25-percent': { tier: 'manual-only', rationale: 'Clipboard export of rendered pixels; human gesture required.' },
  'editor.edit.copy-composite-at-50-percent': { tier: 'manual-only', rationale: 'Clipboard export of rendered pixels; human gesture required.' },
  'editor.edit.copy-composite-at-75-percent': { tier: 'manual-only', rationale: 'Clipboard export of rendered pixels; human gesture required.' },
  'editor.edit.copy-contrast-summary': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-document-status': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-editor-handoff-pack': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-foreground-css-token': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-history-summary': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-last-picked-color': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-llm-automation-prompt': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-recent-colors': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-recent-colors-css-tokens': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-saved-palette': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-saved-palette-css-tokens': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.copy-selection-status': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.edit.cut-pixels': { tier: 'manual-only', rationale: 'Destructive and externally visible; removes pixels and writes the clipboard.' },
  'editor.edit.cut-pixels-at-25-percent': { tier: 'manual-only', rationale: 'Destructive and externally visible; removes pixels and writes the clipboard.' },
  'editor.edit.cut-pixels-at-50-percent': { tier: 'manual-only', rationale: 'Destructive and externally visible; removes pixels and writes the clipboard.' },
  'editor.edit.cut-pixels-at-75-percent': { tier: 'manual-only', rationale: 'Destructive and externally visible; removes pixels and writes the clipboard.' },
  'editor.edit.download-automation-recipe-pack': { tier: 'manual-only', rationale: 'Browser download; a one-use human gesture.' },
  'editor.edit.free-transform': { tier: 'reviewed-local', rationale: 'Interactive drag transform; a person sets the handles.' },
  'editor.edit.paste-place-image': { tier: 'manual-only', rationale: 'Reads external clipboard content; human gesture required.' },
  'editor.edit.paste-saved-palette': { tier: 'manual-only', rationale: 'Reads external clipboard content; human gesture required.' },
  'editor.edit.preferences': { tier: 'reviewed-local', rationale: 'Local application settings; outside the document surface the harness acts on.' },
  'editor.edit.redo': { tier: 'reviewed-local', rationale: 'History navigation is a local instrument; the harness reverts only its own last change.' },
  'editor.edit.remove-red-eye': { tier: 'manual-only', rationale: 'Destructive local retouch; a person must choose and review the exact eye region.' },
  'editor.edit.save-contrast-pair': { tier: 'manual-only', rationale: 'Writes a stored palette artifact; human gesture required.' },
  'editor.edit.save-last-picked-color': { tier: 'manual-only', rationale: 'Writes a stored palette artifact; human gesture required.' },
  'editor.edit.save-recent-colors-to-palette': { tier: 'manual-only', rationale: 'Writes a stored palette artifact; human gesture required.' },
  'editor.edit.send-last-pick-to-opposite-swatch': { tier: 'reviewed-local', rationale: 'Local color-instrument state; no typed tool touches swatches.' },
  'editor.edit.set-readable-background': { tier: 'reviewed-local', rationale: 'Local color-instrument state; no typed tool touches swatches.' },
  'editor.edit.set-readable-foreground': { tier: 'reviewed-local', rationale: 'Local color-instrument state; no typed tool touches swatches.' },
  'editor.edit.smooth-fill-poisson': { tier: 'reviewed-local', rationale: 'Needs a human-chosen region; the harness cannot target pixels.' },
  'editor.edit.sort-saved-palette-by-hue': { tier: 'manual-only', rationale: 'Rewrites a stored palette artifact; human gesture required.' },
  'editor.edit.step-backward': { tier: 'reviewed-local', rationale: 'History navigation is a local instrument; the harness reverts only its own last change.' },
  'editor.edit.step-forward': { tier: 'reviewed-local', rationale: 'History navigation is a local instrument; the harness reverts only its own last change.' },
  'editor.edit.undo': { tier: 'reviewed-local', rationale: 'History navigation is a local instrument; the harness reverts only its own last change.' },
  'editor.edit.undo-saved-palette-change': { tier: 'manual-only', rationale: 'Restores a stored palette artifact; human gesture required.' },
  'editor.file.prepare-image-sizes': { tier: 'manual-only', rationale: 'Local file choice, image review and delivery require human gestures; no agent tool is wired.' },
  'editor.file.make-marketplace-ready-images': { tier: 'manual-only', rationale: 'Local file choice, marketplace review and export require human gestures; no agent tool is wired (MAGIC2 P3).' },
  'editor.file.close-document': { tier: 'manual-only', rationale: 'Destructive; discards the working document.' },
  'editor.file.copy-to-clipboard': { tier: 'manual-only', rationale: 'Clipboard export of rendered pixels; human gesture required.' },
  'editor.file.copy-to-clipboard-at-25-percent': { tier: 'manual-only', rationale: 'Clipboard export of rendered pixels; human gesture required.' },
  'editor.file.copy-to-clipboard-at-50-percent': { tier: 'manual-only', rationale: 'Clipboard export of rendered pixels; human gesture required.' },
  'editor.file.copy-to-clipboard-at-75-percent': { tier: 'manual-only', rationale: 'Clipboard export of rendered pixels; human gesture required.' },
  'editor.file.export-as': { tier: 'reviewed-local', rationale: 'The agent may request a bounded export declaration; the grant is minted only by a human gesture on the review card.' },
  'editor.file.export-openraster-flattened-ora': { tier: 'manual-only', rationale: 'Export and download; the open-save capability is manual-only.' },
  'editor.file.export-openraster-ora': { tier: 'manual-only', rationale: 'Export and download; the open-save capability is manual-only.' },
  'editor.file.export-photoshop-psd': { tier: 'manual-only', rationale: 'Export and download; the open-save capability is manual-only.' },
  'editor.file.new': { tier: 'manual-only', rationale: 'Replaces the working document; a person chooses when a session starts.' },
  'editor.file.open': { tier: 'manual-only', rationale: 'Browser file picker; the agent cannot obtain file authority.' },
  'editor.file.open-folder': { tier: 'manual-only', rationale: 'Browser directory picker; the agent cannot obtain file authority.' },
  'editor.file.open-recent': { tier: 'manual-only', rationale: 'Reopens a captured file handle; the agent cannot obtain file authority.' },
  'editor.file.place-as-layer': { tier: 'manual-only', rationale: 'Browser file picker; the agent cannot obtain file authority.' },
  'editor.file.replace-contents': { tier: 'manual-only', rationale: 'Browser file picker; the agent cannot obtain file authority.' },
  'editor.file.quick-export-png': { tier: 'reviewed-local', rationale: 'The agent may request a bounded export declaration; the grant is minted only by a human gesture on the review card.' },
  'editor.file.save-project': { tier: 'manual-only', rationale: 'Writes a project artifact; the open-save capability is manual-only.' },
  'editor.file.save-project-as': { tier: 'manual-only', rationale: 'Writes a project artifact through a picker; the agent cannot choose a destination.' },
  'editor.file.try-sample': { tier: 'manual-only', rationale: 'Replaces the working document with sample content; a person chooses that.' },
  'editor.file.try-sample-editable-type': { tier: 'manual-only', rationale: 'Replaces the working document with sample content; a person chooses that.' },
  'editor.file.try-sample-handoff': { tier: 'manual-only', rationale: 'Replaces the working document with sample content; a person chooses that.' },
  'editor.file.try-sample-live-stack': { tier: 'manual-only', rationale: 'Replaces the working document with sample content; a person chooses that.' },
  'editor.filter.box-blur': { tier: 'agent-run', rationale: 'Scalar effect op box-blur, reachable through manage_effect.' },
  'editor.filter.chromatic-aberration': { tier: 'agent-run', rationale: 'Scalar effect op chromatic-aberration, reachable through manage_effect.' },
  'editor.filter.clouds': { tier: 'reviewed-local', rationale: 'Seed-injected procedural op held out of the agent effect vocabulary.' },
  'editor.filter.comic': { tier: 'agent-run', rationale: 'Scalar effect op comic, reachable through manage_effect.' },
  'editor.filter.dither': { tier: 'agent-run', rationale: 'Scalar effect op dither, reachable through manage_effect.' },
  'editor.filter.edge-detect': { tier: 'agent-run', rationale: 'Scalar effect op edge-detect, reachable through manage_effect.' },
  'editor.filter.emboss': { tier: 'agent-run', rationale: 'Scalar effect op emboss, reachable through manage_effect.' },
  'editor.filter.film-grain': { tier: 'reviewed-local', rationale: 'Seed-injected procedural op held out of the agent effect vocabulary.' },
  'editor.filter.gaussian-blur': { tier: 'agent-run', rationale: 'Scalar effect op gaussian-blur, reachable through manage_effect.' },
  'editor.filter.glitch': { tier: 'reviewed-local', rationale: 'Seed-injected procedural op held out of the agent effect vocabulary.' },
  'editor.filter.glow': { tier: 'agent-run', rationale: 'Scalar effect op glow, reachable through manage_effect.' },
  'editor.filter.halftone': { tier: 'agent-run', rationale: 'Scalar effect op halftone, reachable through manage_effect.' },
  'editor.filter.high-pass': { tier: 'agent-run', rationale: 'Scalar effect op high-pass, reachable through manage_effect.' },
  'editor.filter.hsv-noise': { tier: 'reviewed-local', rationale: 'Op noise-hsv exposes a seed param, so it is held out of the agent effect vocabulary.' },
  'editor.filter.kaleidoscope': { tier: 'agent-run', rationale: 'Scalar effect op kaleidoscope, reachable through manage_effect.' },
  'editor.filter.lens-correction': { tier: 'agent-run', rationale: 'Scalar effect op lens-correction; reachable since it was registered, now declared rather than incidental.' },
  'editor.filter.lens-distortion': { tier: 'agent-run', rationale: 'Scalar effect op lens-distortion, reachable through manage_effect.' },
  'editor.filter.lens-flare': { tier: 'agent-run', rationale: 'Scalar effect op lens-flare, reachable through manage_effect.' },
  'editor.filter.light-leak': { tier: 'agent-run', rationale: 'Scalar effect op light-leak, reachable through manage_effect.' },
  'editor.filter.motion-blur': { tier: 'agent-run', rationale: 'Scalar effect op motion-blur, reachable through manage_effect.' },
  'editor.filter.oil-paint': { tier: 'agent-run', rationale: 'Scalar effect op oil-paint, reachable through manage_effect.' },
  'editor.filter.pinch-bulge': { tier: 'agent-run', rationale: 'Scalar effect op pinch, reachable through manage_effect.' },
  'editor.filter.pixelize': { tier: 'agent-run', rationale: 'Scalar effect op pixelize, reachable through manage_effect.' },
  'editor.filter.polar-coordinates': { tier: 'agent-run', rationale: 'Scalar effect op polar-coords, reachable through manage_effect.' },
  'editor.filter.radial-blur': { tier: 'agent-run', rationale: 'Scalar effect op radial-blur, reachable through manage_effect.' },
  'editor.filter.rgb-noise': { tier: 'reviewed-local', rationale: 'Op noise-rgb exposes a seed param, so it is held out of the agent effect vocabulary.' },
  'editor.filter.ripple': { tier: 'agent-run', rationale: 'Scalar effect op ripple, reachable through manage_effect.' },
  'editor.filter.scanlines-crt': { tier: 'agent-run', rationale: 'Scalar effect op scanlines, reachable through manage_effect.' },
  'editor.filter.sharpen': { tier: 'agent-run', rationale: 'Scalar effect op sharpen, reachable through manage_effect.' },
  'editor.filter.sketch': { tier: 'agent-run', rationale: 'Scalar effect op sketch, reachable through manage_effect.' },
  'editor.filter.spread': { tier: 'reviewed-local', rationale: 'Seed-injected procedural op held out of the agent effect vocabulary.' },
  'editor.filter.tilt-shift': { tier: 'agent-run', rationale: 'Scalar effect op tilt-shift, reachable through manage_effect.' },
  'editor.filter.twirl': { tier: 'agent-run', rationale: 'Scalar effect op twirl, reachable through manage_effect.' },
  'editor.filter.unsharp-mask': { tier: 'agent-run', rationale: 'Scalar effect op unsharp-mask, reachable through manage_effect.' },
  'editor.filter.vignette': { tier: 'agent-run', rationale: 'Scalar effect op vignette, reachable through manage_effect.' },
  'editor.filter.waves': { tier: 'agent-run', rationale: 'Scalar effect op waves, reachable through manage_effect.' },
  'editor.help.about-gimpshop-web': { tier: 'reviewed-local', rationale: 'Local informational dialog; the harness has no view verb.' },
  'editor.help.keyboard-shortcuts': { tier: 'reviewed-local', rationale: 'Local informational dialog; the harness has no view verb.' },
  'editor.image.adaptive-equalize-clahe': { tier: 'agent-run', rationale: 'Provider-safe photo action adaptive-equalize, reachable through apply_recipe.' },
  'editor.image.auto-color': { tier: 'reviewed-local', rationale: 'One-shot store command with no typed tool and no effect-node equivalent.' },
  'editor.image.auto-contrast': { tier: 'reviewed-local', rationale: 'One-shot store command with no typed tool and no effect-node equivalent.' },
  'editor.image.auto-levels': { tier: 'reviewed-local', rationale: 'One-shot store command with no typed tool and no effect-node equivalent.' },
  'editor.image.auto-white-balance': { tier: 'reviewed-local', rationale: 'One-shot store command with no typed tool and no effect-node equivalent.' },
  'editor.image.black-white': { tier: 'agent-run', rationale: 'Scalar effect op black-white, reachable through manage_effect.' },
  'editor.image.brightness-contrast': { tier: 'agent-run', rationale: 'Scalar effect op brightness-contrast, reachable through manage_effect.' },
  'editor.image.canny-edges': { tier: 'agent-run', rationale: 'Provider-safe photo action canny-edges, reachable through apply_recipe.' },
  'editor.image.canvas-size': { tier: 'agent-run', rationale: 'Same width, height, and anchor arguments as the resize_canvas tool.' },
  'editor.image.channel-mixer': { tier: 'agent-run', rationale: 'Scalar effect op channel-mixer, reachable through manage_effect.' },
  'editor.image.clarity': { tier: 'agent-run', rationale: 'Scalar effect op clarity, reachable through manage_effect.' },
  'editor.image.cmyk-halftone': { tier: 'agent-run', rationale: 'Provider-safe photo action halftone, reachable through apply_recipe.' },
  'editor.image.color-balance': { tier: 'agent-run', rationale: 'Fixed three-tone vectors are bounded and reachable through manage_effect.' },
  'editor.image.color-fill': { tier: 'agent-run', rationale: 'Scalar effect op color-fill, reachable through manage_effect.' },
  'editor.image.color-temperature': { tier: 'agent-run', rationale: 'Scalar effect op color-temperature, reachable through manage_effect.' },
  'editor.image.content-aware-scale': { tier: 'reviewed-local', rationale: 'Human-guided rescale with a local preview; no typed tool.' },
  'editor.image.crop-to-selection': { tier: 'manual-only', rationale: 'Destructive; the crop-and-pixel-transform capability needs a person-defined crop.' },
  'editor.image.crosshatch-sketch': { tier: 'agent-run', rationale: 'Provider-safe photo action crosshatch, reachable through apply_recipe.' },
  'editor.image.curves': { tier: 'reviewed-local', rationale: 'Curve-map params are not scalar, so the op is outside the agent effect vocabulary.' },
  'editor.image.dehaze': { tier: 'agent-run', rationale: 'Provider-safe photo action dehaze, reachable through apply_recipe.' },
  'editor.image.denoise-non-local-means': { tier: 'agent-run', rationale: 'Provider-safe photo action denoise, reachable through apply_recipe.' },
  'editor.image.desaturate': { tier: 'agent-run', rationale: 'Scalar effect op desaturate, reachable through manage_effect.' },
  'editor.image.dither-floyd-steinberg': { tier: 'agent-run', rationale: 'Provider-safe photo action dither, reachable through apply_recipe.' },
  'editor.image.edge-preserving-smooth-anisotropic': { tier: 'agent-run', rationale: 'Provider-safe photo action anisotropic-smooth, reachable through apply_recipe.' },
  'editor.image.equalize': { tier: 'agent-run', rationale: 'Provider-safe photo action equalize, reachable through apply_recipe.' },
  'editor.image.exposure': { tier: 'agent-run', rationale: 'Scalar effect op exposure, reachable through manage_effect.' },
  'editor.image.flatten-image': { tier: 'manual-only', rationale: 'Destructive; masks-and-merge is manual-only because it discards editability.' },
  'editor.image.flip-horizontal': { tier: 'agent-run', rationale: 'resize_canvas flip-horizontal runs the pinned whole-document editor command as one reversible checked mutation.' },
  'editor.image.flip-vertical': { tier: 'agent-run', rationale: 'resize_canvas flip-vertical runs the pinned whole-document editor command as one reversible checked mutation.' },
  'editor.image.gradient-map': { tier: 'agent-run', rationale: 'The agent can add, toggle, remove, and set opacity on the default Gradient Map node; authored ramp stops remain local-only.' },
  'editor.image.hue-saturation': { tier: 'agent-run', rationale: 'Fixed seven-band vectors are bounded and reachable through manage_effect.' },
  'editor.image.image-size': { tier: 'reviewed-local', rationale: 'Lossy resample method is a human visual judgment; resize_canvas deliberately carries exact geometry only.' },
  'editor.image.ink-sketch-xdog': { tier: 'agent-run', rationale: 'Provider-safe photo action ink-sketch, reachable through apply_recipe.' },
  'editor.image.invert': { tier: 'agent-run', rationale: 'Scalar effect op invert-perceptual, reachable through manage_effect.' },
  'editor.image.levels': { tier: 'agent-run', rationale: 'Fixed five-channel levels maps are bounded and reachable through manage_effect.' },
  'editor.image.linear-invert': { tier: 'agent-run', rationale: 'Scalar effect op invert-linear, reachable through manage_effect.' },
  'editor.image.low-poly': { tier: 'agent-run', rationale: 'Provider-safe photo action low-poly, reachable through apply_recipe.' },
  'editor.image.match-color-to-layer-below': { tier: 'reviewed-local', rationale: 'Provider-unsafe photo action; palette-and-match-color needs a human-chosen source relationship.' },
  'editor.image.median-filter': { tier: 'agent-run', rationale: 'Provider-safe photo action median-denoise, reachable through apply_recipe.' },
  'editor.image.normal-map': { tier: 'agent-run', rationale: 'Provider-safe photo action normal-map, reachable through apply_recipe.' },
  'editor.image.painterly-anisotropic-kuwahara': { tier: 'agent-run', rationale: 'Provider-safe photo action oil-paint, reachable through apply_recipe.' },
  'editor.image.photo-filter': { tier: 'agent-run', rationale: 'Scalar effect op photo-filter, reachable through manage_effect.' },
  'editor.image.pixel-art': { tier: 'agent-run', rationale: 'Provider-safe photo action pixel-art, reachable through apply_recipe.' },
  'editor.image.pixel-sort': { tier: 'agent-run', rationale: 'Provider-safe photo action pixel-sort, reachable through apply_recipe.' },
  'editor.image.posterize': { tier: 'agent-run', rationale: 'Scalar effect op posterize, reachable through manage_effect.' },
  'editor.image.quantize-colors': { tier: 'agent-run', rationale: 'Provider-safe photo action quantize-colors, reachable through apply_recipe.' },
  'editor.image.retinex-msrcr': { tier: 'agent-run', rationale: 'Provider-safe photo action retinex, reachable through apply_recipe.' },
  'editor.image.rotate-180': { tier: 'reviewed-local', rationale: 'resize_canvas carries only the two quarter turns; the one-step half turn is a reversible menu command an agent reaches as two of them.' },
  'editor.image.rotate-90-ccw': { tier: 'agent-run', rationale: 'resize_canvas rotate-90-ccw runs the pinned whole-document editor command as one reversible checked mutation.' },
  'editor.image.rotate-90-cw': { tier: 'agent-run', rationale: 'resize_canvas rotate-90-cw runs the pinned whole-document editor command as one reversible checked mutation.' },
  'editor.image.selective-color': { tier: 'agent-run', rationale: 'Fixed nine-range vectors are bounded and reachable through manage_effect.' },
  'editor.image.sepia': { tier: 'agent-run', rationale: 'Scalar effect op sepia, reachable through manage_effect.' },
  'editor.image.shadows-highlights': { tier: 'agent-run', rationale: 'Scalar effect op shadows-highlights, reachable through manage_effect.' },
  'editor.image.solarize': { tier: 'agent-run', rationale: 'Scalar effect op solarize, reachable through manage_effect.' },
  'editor.image.split-toning': { tier: 'agent-run', rationale: 'Scalar effect op split-toning, reachable through manage_effect.' },
  'editor.image.stipple-weighted-voronoi': { tier: 'agent-run', rationale: 'Provider-safe photo action stipple, reachable through apply_recipe.' },
  'editor.image.superpixel-mosaic': { tier: 'agent-run', rationale: 'Provider-safe photo action superpixel-mosaic, reachable through apply_recipe.' },
  'editor.image.surface-blur': { tier: 'agent-run', rationale: 'Provider-safe photo action surface-blur, reachable through apply_recipe.' },
  'editor.image.threshold': { tier: 'agent-run', rationale: 'Scalar effect op threshold, reachable through manage_effect.' },
  'editor.image.total-variation-denoise': { tier: 'agent-run', rationale: 'Provider-safe photo action total-variation-denoise, reachable through apply_recipe.' },
  'editor.image.tritone': { tier: 'agent-run', rationale: 'Scalar effect op tritone, reachable through manage_effect.' },
  'editor.image.vibrance': { tier: 'agent-run', rationale: 'Scalar effect op vibrance, reachable through manage_effect.' },
  'editor.layer.add-black-layer-mask': { tier: 'agent-run', rationale: 'manage_layer_mask add-black-mask creates an undoable uniform mask.' },
  'editor.layer.add-layer-bounds-to-selection': { tier: 'agent-run', rationale: 'manage_selection derives the observed active layer bounds and combines them with add.' },
  'editor.layer.add-mask-from-selection': { tier: 'agent-run', rationale: 'manage_layer_mask consumes only the existing local selection and creates an undoable mask.' },
  'editor.layer.add-mask-hide-selection': { tier: 'reviewed-local', rationale: 'Stack authoring with no typed verb; manage_layer_mask has no inverted-selection operation, so a person adds this undoable mask.' },
  'editor.layer.add-text-layer': { tier: 'agent-run', rationale: 'Reachable through the add_text_layer tool with reviewed typography arguments.' },
  'editor.layer.add-text-to-selection': { tier: 'agent-run', rationale: 'manage_selection derives the observed active text outline and combines it with add.' },
  'editor.layer.add-white-layer-mask': { tier: 'agent-run', rationale: 'manage_layer_mask add-white-mask creates an undoable uniform mask.' },
  'editor.layer.align-layer-bottom': { tier: 'agent-run', rationale: 'transform_layer align with edge bottom against the canvas.' },
  'editor.layer.align-layer-horizontal-center': { tier: 'agent-run', rationale: 'transform_layer align with edge horizontal-center against the canvas.' },
  'editor.layer.align-layer-left': { tier: 'agent-run', rationale: 'transform_layer align with edge left against the canvas.' },
  'editor.layer.align-layer-right': { tier: 'agent-run', rationale: 'transform_layer align with edge right against the canvas.' },
  'editor.layer.align-layer-to-selection-bottom': { tier: 'agent-run', rationale: 'transform_layer align with edge bottom against the selection.' },
  'editor.layer.align-layer-to-selection-horizontal-center': { tier: 'agent-run', rationale: 'transform_layer align with edge horizontal-center against the selection.' },
  'editor.layer.align-layer-to-selection-left': { tier: 'agent-run', rationale: 'transform_layer align with edge left against the selection.' },
  'editor.layer.align-layer-to-selection-right': { tier: 'agent-run', rationale: 'transform_layer align with edge right against the selection.' },
  'editor.layer.align-layer-to-selection-top': { tier: 'agent-run', rationale: 'transform_layer align with edge top against the selection.' },
  'editor.layer.align-layer-to-selection-vertical-center': { tier: 'agent-run', rationale: 'transform_layer align with edge vertical-center against the selection.' },
  'editor.layer.align-layer-top': { tier: 'agent-run', rationale: 'transform_layer align with edge top against the canvas.' },
  'editor.layer.align-layer-vertical-center': { tier: 'agent-run', rationale: 'transform_layer align with edge vertical-center against the canvas.' },
  'editor.layer.apply-layer-mask': { tier: 'manual-only', rationale: 'Destructive; masks-and-merge is manual-only because it discards editability.' },
  'editor.layer.center-layer-in-canvas': { tier: 'agent-run', rationale: 'transform_layer center against the canvas; same offset helper as the menu command.' },
  'editor.layer.center-layer-in-selection': { tier: 'agent-run', rationale: 'transform_layer center against the selection; same offset helper as the menu command.' },
  'editor.layer.center-text-horizontally': { tier: 'reviewed-local', rationale: 'Text-box layout on an existing text layer; the harness only creates text.' },
  'editor.layer.center-text-in-canvas': { tier: 'reviewed-local', rationale: 'Text-box layout on an existing text layer; the harness only creates text.' },
  'editor.layer.center-text-vertically': { tier: 'reviewed-local', rationale: 'Text-box layout on an existing text layer; the harness only creates text.' },
  'editor.layer.collapse-all-groups': { tier: 'reviewed-local', rationale: 'Panel disclosure state; no typed tool and no document effect.' },
  'editor.layer.copy-layer-position-css': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.layer.copy-layer-position-html': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.layer.copy-layer-position-html-and-css': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.layer.copy-layer-stack-summary': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.layer.copy-text-content': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.layer.copy-text-css': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.layer.copy-text-html': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.layer.copy-text-html-and-css': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.layer.copy-text-svg': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.layer.create-clipping-mask': { tier: 'agent-run', rationale: 'manage_layer_stack set-clipping with clipToBelow true.' },
  'editor.layer.crop-layer-to-canvas': { tier: 'manual-only', rationale: 'Destructive; crop-and-pixel-transform needs a person-defined crop.' },
  'editor.layer.crop-layer-to-selection': { tier: 'manual-only', rationale: 'Destructive; crop-and-pixel-transform needs a person-defined crop.' },
  'editor.layer.delete-layer': { tier: 'manual-only', rationale: 'Destructive; discards a layer and its pixels.' },
  'editor.layer.delete-layer-mask': { tier: 'manual-only', rationale: 'Destructive; discards mask pixels.' },
  'editor.layer.delete-selected-layers': { tier: 'manual-only', rationale: 'Destructive and multi-select; discards layers and their pixels.' },
  'editor.layer.duplicate-layer': { tier: 'reviewed-local', rationale: 'Stack authoring with no typed verb; manage_layer_stack has no duplicate action.' },
  'editor.layer.duplicate-layer-with-options': { tier: 'reviewed-local', rationale: 'Stack authoring with no typed verb; manage_layer_stack has no duplicate action and the options dialog requires UI input.' },
  'editor.layer.duplicate-selected-layers': { tier: 'reviewed-local', rationale: 'Multi-select duplication; the typed tool addresses one observed layer per call.' },
  'editor.layer.expand-all-groups': { tier: 'reviewed-local', rationale: 'Panel disclosure state; no typed tool and no document effect.' },
  'editor.layer.fill-layer-to-canvas': { tier: 'agent-run', rationale: 'transform_layer fill against the canvas; same rect helper as the menu command.' },
  'editor.layer.fill-layer-to-selection': { tier: 'agent-run', rationale: 'transform_layer fill against the selection; same rect helper as the menu command.' },
  'editor.layer.fit-layer-to-canvas': { tier: 'agent-run', rationale: 'transform_layer fit against the canvas; same rect helper as the menu command.' },
  'editor.layer.fit-layer-to-selection': { tier: 'agent-run', rationale: 'transform_layer fit against the selection; same rect helper as the menu command.' },
  'editor.layer.fit-text-to-canvas': { tier: 'reviewed-local', rationale: 'Text-box layout on an existing text layer; the harness only creates text.' },
  'editor.layer.fit-text-to-canvas-width': { tier: 'reviewed-local', rationale: 'Text-box layout on an existing text layer; the harness only creates text.' },
  'editor.layer.fit-text-to-selection': { tier: 'reviewed-local', rationale: 'Text-box layout on an existing text layer; the harness only creates text.' },
  'editor.layer.fit-text-to-selection-width': { tier: 'reviewed-local', rationale: 'Text-box layout on an existing text layer; the harness only creates text.' },
  'editor.layer.flip-layer-horizontal': { tier: 'agent-run', rationale: 'transform_raster_layer flip-horizontal; the same compositor primitive as the menu command.' },
  'editor.layer.flip-layer-vertical': { tier: 'agent-run', rationale: 'transform_raster_layer flip-vertical; the same compositor primitive as the menu command.' },
  'editor.layer.focus-stack': { tier: 'manual-only', rationale: 'Merges a selected stack into new pixels; masks-and-merge is manual-only because it discards editability.' },
  'editor.layer.group-layer': { tier: 'agent-run', rationale: 'manage_layer_stack group on one observed layer.' },
  'editor.layer.group-selected-layers': { tier: 'reviewed-local', rationale: 'Multi-select grouping; the typed tool addresses one observed layer per call.' },
  'editor.layer.intersect-layer-bounds-with-selection': { tier: 'agent-run', rationale: 'manage_selection derives the observed active layer bounds and combines them with intersect.' },
  'editor.layer.intersect-text-with-selection': { tier: 'agent-run', rationale: 'manage_selection derives the observed active text outline and combines it with intersect.' },
  'editor.layer.invert-mask': { tier: 'reviewed-local', rationale: 'Undoable mask property with no typed verb; manage_layer_mask has no invert operation.' },
  'editor.layer.label-blue': { tier: 'agent-run', rationale: 'manage_layer_stack set-color-label with colorLabel blue.' },
  'editor.layer.label-gray': { tier: 'agent-run', rationale: 'manage_layer_stack set-color-label with colorLabel gray.' },
  'editor.layer.label-green': { tier: 'agent-run', rationale: 'manage_layer_stack set-color-label with colorLabel green.' },
  'editor.layer.label-none': { tier: 'agent-run', rationale: 'manage_layer_stack set-color-label with colorLabel none.' },
  'editor.layer.label-orange': { tier: 'agent-run', rationale: 'manage_layer_stack set-color-label with colorLabel orange.' },
  'editor.layer.label-purple': { tier: 'agent-run', rationale: 'manage_layer_stack set-color-label with colorLabel purple.' },
  'editor.layer.label-red': { tier: 'agent-run', rationale: 'manage_layer_stack set-color-label with colorLabel red.' },
  'editor.layer.label-yellow': { tier: 'agent-run', rationale: 'manage_layer_stack set-color-label with colorLabel yellow.' },
  'editor.layer.layer-bounds-to-selection': { tier: 'agent-run', rationale: 'manage_selection derives the observed active layer bounds with replace.' },
  'editor.layer.mask-to-selection': { tier: 'reviewed-local', rationale: 'User-initiated mask coverage is mapped through the active layer into a soft document selection without provider access.' },
  'editor.layer.merge-down': { tier: 'manual-only', rationale: 'Destructive; masks-and-merge is manual-only because it discards editability.' },
  'editor.layer.merge-exposure-fusion': { tier: 'manual-only', rationale: 'Merges selected layers into new pixels; masks-and-merge is manual-only because it discards editability.' },
  'editor.layer.move-layer-down': { tier: 'agent-run', rationale: 'manage_layer_stack move with direction down.' },
  'editor.layer.move-layer-to-bottom': { tier: 'agent-run', rationale: 'manage_layer_stack move with direction bottom.' },
  'editor.layer.move-layer-to-top': { tier: 'agent-run', rationale: 'manage_layer_stack move with direction top.' },
  'editor.layer.move-layer-up': { tier: 'agent-run', rationale: 'manage_layer_stack move with direction up.' },
  'editor.layer.new-curves-adjustment-layer': { tier: 'reviewed-local', rationale: 'Curve-map adjustment layer; the curve op stays outside the effect vocabulary — an unbounded spline is not a shape the provider may author (IMP21 B declination).' },
  'editor.layer.new-group': { tier: 'agent-run', rationale: 'manage_layer_stack add-group.' },
  'editor.layer.new-layer': { tier: 'agent-run', rationale: 'manage_layer_stack add-layer with an optional bounded name.' },
  'editor.layer.new-levels-adjustment-layer': { tier: 'agent-run', rationale: 'manage_layer_stack add-adjustment-layer with the levels op, admitted to the effect vocabulary by the bounded fixed-length parameter encoding.' },
  'editor.layer.rasterize-text-layer': { tier: 'manual-only', rationale: 'Destructive; discards editable type.' },
  'editor.layer.commit-contents': { tier: 'manual-only', rationale: "Writes a whole contents document back over a layer's pixels and closes a tab; a human owns both." },
  'editor.layer.convert-to-smart-object': { tier: 'reviewed-local', rationale: 'Model-only marker that protects pixels; a human confirms which layer becomes protected.' },
  'editor.layer.edit-contents': { tier: 'manual-only', rationale: 'Opens a second document tab the agent cannot own; tab lifecycle is a human gesture.' },
  'editor.layer.rasterize-smart-object': { tier: 'manual-only', rationale: 'Removes the guard that protects the placed pixels; the same reason rasterizing a vector layer is manual-only.' },
  'editor.layer.rasterize-vector-layer': { tier: 'manual-only', rationale: 'Discards vector editability; masks-and-merge is manual-only for exactly this reason.' },
  'editor.layer.rename-layer': { tier: 'agent-run', rationale: 'manage_layer_stack rename with a bounded name.' },
  'editor.layer.reset-layer-transform': { tier: 'reviewed-local', rationale: 'Clears quad, offset, rotation, and size together; no typed operation does that.' },
  'editor.layer.rotate-layer-90-ccw': { tier: 'agent-run', rationale: 'transform_layer rotate reaches this result; note the tool sets absolute rotation where the menu adds a delta.' },
  'editor.layer.rotate-layer-90-cw': { tier: 'agent-run', rationale: 'transform_layer rotate reaches this result; note the tool sets absolute rotation where the menu adds a delta.' },
  'editor.layer.set-group-normal': { tier: 'reviewed-local', rationale: 'Group blend mode; set_layer_properties blendMode has no pinned general command.' },
  'editor.layer.set-group-pass-through': { tier: 'reviewed-local', rationale: 'Group blend mode; set_layer_properties blendMode has no pinned general command.' },
  'editor.layer.show-mask-alone': { tier: 'reviewed-local', rationale: 'Local view instrument; shows the active mask on this device and changes no document state.' },
  'editor.layer.show-mask-overlay': { tier: 'reviewed-local', rationale: 'Local view instrument; overlays the active mask on this device and changes no document state.' },
  'editor.layer.snap-layer-to-canvas-bottom-center': { tier: 'agent-run', rationale: 'transform_layer anchor bottom-center against the canvas.' },
  'editor.layer.snap-layer-to-canvas-bottom-left': { tier: 'agent-run', rationale: 'transform_layer anchor bottom-left against the canvas.' },
  'editor.layer.snap-layer-to-canvas-bottom-right': { tier: 'agent-run', rationale: 'transform_layer anchor bottom-right against the canvas.' },
  'editor.layer.snap-layer-to-canvas-center': { tier: 'agent-run', rationale: 'transform_layer center against the canvas is arithmetically identical to the center anchor.' },
  'editor.layer.snap-layer-to-canvas-center-left': { tier: 'agent-run', rationale: 'transform_layer anchor center-left against the canvas.' },
  'editor.layer.snap-layer-to-canvas-center-right': { tier: 'agent-run', rationale: 'transform_layer anchor center-right against the canvas.' },
  'editor.layer.snap-layer-to-canvas-top-center': { tier: 'agent-run', rationale: 'transform_layer anchor top-center against the canvas.' },
  'editor.layer.snap-layer-to-canvas-top-left': { tier: 'agent-run', rationale: 'transform_layer anchor top-left against the canvas.' },
  'editor.layer.snap-layer-to-canvas-top-right': { tier: 'agent-run', rationale: 'transform_layer anchor top-right against the canvas.' },
  'editor.layer.snap-layer-to-selection-bottom-center': { tier: 'agent-run', rationale: 'transform_layer anchor bottom-center against the selection.' },
  'editor.layer.snap-layer-to-selection-bottom-left': { tier: 'agent-run', rationale: 'transform_layer anchor bottom-left against the selection.' },
  'editor.layer.snap-layer-to-selection-bottom-right': { tier: 'agent-run', rationale: 'transform_layer anchor bottom-right against the selection.' },
  'editor.layer.snap-layer-to-selection-center': { tier: 'agent-run', rationale: 'transform_layer center against the selection is arithmetically identical to the center anchor.' },
  'editor.layer.snap-layer-to-selection-center-left': { tier: 'agent-run', rationale: 'transform_layer anchor center-left against the selection.' },
  'editor.layer.snap-layer-to-selection-center-right': { tier: 'agent-run', rationale: 'transform_layer anchor center-right against the selection.' },
  'editor.layer.snap-layer-to-selection-top-center': { tier: 'agent-run', rationale: 'transform_layer anchor top-center against the selection.' },
  'editor.layer.snap-layer-to-selection-top-left': { tier: 'agent-run', rationale: 'transform_layer anchor top-left against the selection.' },
  'editor.layer.snap-layer-to-selection-top-right': { tier: 'agent-run', rationale: 'transform_layer anchor top-right against the selection.' },
  'editor.layer.stamp-visible': { tier: 'manual-only', rationale: 'Bakes the visible composite into new pixels; masks-and-merge is manual-only for exactly this reason.' },
  'editor.layer.subtract-layer-bounds-from-selection': { tier: 'agent-run', rationale: 'manage_selection derives the observed active layer bounds and combines them with subtract.' },
  'editor.layer.subtract-text-from-selection': { tier: 'agent-run', rationale: 'manage_selection derives the observed active text outline and combines it with subtract.' },
  'editor.layer.text-to-selection': { tier: 'agent-run', rationale: 'manage_selection derives the observed active text outline with replace.' },
  'editor.layer.toggle-all-layers': { tier: 'reviewed-local', rationale: 'Bulk visibility across the stack; the typed tool sets one observed layer per call.' },
  'editor.layer.toggle-layer': { tier: 'agent-run', rationale: 'set_layer_properties visible on one observed layer.' },
  'editor.layer.toggle-layer-lock': { tier: 'agent-run', rationale: 'manage_layer_stack set-lock on one observed layer.' },
  'editor.layer.toggle-layer-mask': { tier: 'agent-run', rationale: 'manage_layer_stack set-mask-enabled on one observed layer.' },
  'editor.layer.toggle-mask-link': { tier: 'reviewed-local', rationale: 'Undoable mask property with no typed verb; manage_layer_mask has no link operation.' },
  'editor.layer.toggle-only-this-layer': { tier: 'reviewed-local', rationale: 'Bulk visibility across the stack; the typed tool sets one observed layer per call.' },
  'editor.layer.toggle-selected-layer-locks': { tier: 'reviewed-local', rationale: 'Multi-select locking; the typed tool addresses one observed layer per call.' },
  'editor.layer.toggle-selected-layers': { tier: 'reviewed-local', rationale: 'Multi-select visibility; the typed tool addresses one observed layer per call.' },
  'editor.layer.ungroup-layer': { tier: 'agent-run', rationale: 'manage_layer_stack ungroup on one observed unlocked, unmasked group; the editor menu reviews impact and requires UI input.' },
  'editor.layer.vector-path-to-selection': { tier: 'reviewed-local', rationale: 'Requires a human-authored vector path; the harness cannot draw one.' },
  'editor.preset.fx.beveled-button': { tier: 'agent-run', rationale: 'manage_layer_stack apply-style-preset with presetId beveled-button.' },
  'editor.preset.fx.chrome': { tier: 'agent-run', rationale: 'manage_layer_stack apply-style-preset with presetId chrome.' },
  'editor.preset.fx.embossed': { tier: 'agent-run', rationale: 'manage_layer_stack apply-style-preset with presetId embossed.' },
  'editor.preset.fx.frosted-glass': { tier: 'agent-run', rationale: 'manage_layer_stack apply-style-preset with presetId frosted-glass.' },
  'editor.preset.fx.glow-pop': { tier: 'agent-run', rationale: 'manage_layer_stack apply-style-preset with presetId glow-pop.' },
  'editor.preset.fx.gold-foil': { tier: 'agent-run', rationale: 'manage_layer_stack apply-style-preset with presetId gold-foil.' },
  'editor.preset.fx.hard-shadow': { tier: 'agent-run', rationale: 'manage_layer_stack apply-style-preset with presetId hard-shadow.' },
  'editor.preset.fx.neon': { tier: 'agent-run', rationale: 'manage_layer_stack apply-style-preset with presetId neon.' },
  'editor.preset.fx.outline': { tier: 'agent-run', rationale: 'manage_layer_stack apply-style-preset with presetId outline.' },
  'editor.preset.fx.soft-shadow': { tier: 'agent-run', rationale: 'manage_layer_stack apply-style-preset with presetId soft-shadow.' },
  'editor.preset.fx.sticker': { tier: 'agent-run', rationale: 'manage_layer_stack apply-style-preset with presetId sticker.' },
  'editor.preset.look.bleach-bypass': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.bw-film': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.cinematic-flare': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.clarity-pop': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.comic-book': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.cool-cinema': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.cross-process': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.cyanotype': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.dramatic': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.dreamy-glow': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.lomo': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.matte-fade': { tier: 'agent-run', rationale: 'Portable look matte-fade, reachable through apply_portable_look.' },
  'editor.preset.look.oil-painting': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.pencil-sketch': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.portra-soft': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.retro-dither': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.risograph': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.sepia': { tier: 'agent-run', rationale: 'Portable look sepia, reachable through apply_portable_look.' },
  'editor.preset.look.teal-orange': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.tilt-shift-mini': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.vintage': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.vintage-sepia': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.look.vivid': { tier: 'agent-run', rationale: 'Portable look vivid, reachable through apply_portable_look.' },
  'editor.preset.look.warm-sunset': { tier: 'agent-run', rationale: 'Audited immutable look snapshot, reachable through apply_portable_look.' },
  'editor.preset.type.text-annotation': { tier: 'reviewed-local', rationale: 'Restyles an existing text layer; the harness only creates text.' },
  'editor.preset.type.text-caption': { tier: 'reviewed-local', rationale: 'Restyles an existing text layer; the harness only creates text.' },
  'editor.preset.type.text-editorial': { tier: 'reviewed-local', rationale: 'Restyles an existing text layer; the harness only creates text.' },
  'editor.preset.type.text-hero': { tier: 'reviewed-local', rationale: 'Restyles an existing text layer; the harness only creates text.' },
  'editor.preset.type.text-mono-label': { tier: 'reviewed-local', rationale: 'Restyles an existing text layer; the harness only creates text.' },
  'editor.preset.type.text-poster': { tier: 'reviewed-local', rationale: 'Restyles an existing text layer; the harness only creates text.' },
  'editor.select.all': { tier: 'agent-run', rationale: 'manage_selection operation select-all.' },
  'editor.select.alpha-to-selection': { tier: 'reviewed-local', rationale: "Derives a selection from a chosen layer's alpha through canvas readback; that source is not in manage_selection." },
  'editor.select.background': { tier: 'reviewed-local', rationale: 'A person reviews and explicitly accepts an exact on-device candidate, and CR7 can then scope one reviewed non-destructive adjustment to it; providers never receive or choose spatial mask coverage.' },
  'editor.select.border': { tier: 'agent-run', rationale: 'manage_selection operation border with a bounded radius.' },
  'editor.select.color-range': { tier: 'agent-run', rationale: 'manage_selection computes Color Range locally from a human-established foreground, background, or last-picked source; no provider color or pixel sample is accepted.' },
  'editor.select.delete-saved-selection': { tier: 'manual-only', rationale: 'Deletes a human-chosen stored artifact through reversible document History; its review remains manual-only.' },
  'editor.select.feather': { tier: 'agent-run', rationale: 'manage_selection operation feather with a bounded radius.' },
  'editor.select.grow': { tier: 'agent-run', rationale: 'manage_selection operation grow with a bounded radius.' },
  'editor.select.invert': { tier: 'agent-run', rationale: 'manage_selection operation invert.' },
  'editor.select.load-selection': { tier: 'agent-run', rationale: 'manage_selection operation load-saved-selection, addressed by ordinal slot only.' },
  'editor.select.luminosity': { tier: 'reviewed-local', rationale: 'User-initiated source luma readback creates a continuous local selection ramp; provider tools cannot inspect or author the pixels.' },
  'editor.select.manage-saved-selections': { tier: 'manual-only', rationale: 'Opens human review of stored selection names and deletion; each mutation requires explicit native metadata review.' },
  'editor.select.none': { tier: 'agent-run', rationale: 'manage_selection operation clear.' },
  'editor.select.save-selection': { tier: 'reviewed-local', rationale: 'Needs a human-chosen artifact name; native metadata publication updates document revision and dirty state with reversible History.' },
  'editor.select.shrink': { tier: 'agent-run', rationale: 'manage_selection operation shrink with a bounded radius.' },
  'editor.select.sky': { tier: 'manual-only', rationale: 'The experimental local sky estimate requires human review and acceptance; no agent spatial authority is granted.' },
  'editor.select.sam2': { tier: 'manual-only', rationale: 'A person pairs a local Mac service, supplies prompts, reviews an exact candidate, and explicitly accepts an ordinary selection.' },
  'editor.select.subject': { tier: 'reviewed-local', rationale: 'A person reviews and explicitly accepts an exact on-device candidate, and CR7 can then scope one reviewed non-destructive adjustment to it; providers never receive or choose spatial mask coverage.' },
  'editor.select.toggle-quick-mask': { tier: 'reviewed-local', rationale: "A human canvas paint-routing mode; the harness performs no paint gestures, so the toggle only changes what a person's brush does." },
  'editor.tool-options.crop.square': { tier: 'reviewed-local', rationale: 'Local crop frame preparation; the typed agent surface cannot select crop presets or confirm this preview.' },
  'editor.tool-options.crop.4-3': { tier: 'reviewed-local', rationale: 'Local crop frame preparation; the typed agent surface cannot select crop presets or confirm this preview.' },
  'editor.tool-options.crop.4-5': { tier: 'reviewed-local', rationale: 'Local crop frame preparation; the typed agent surface cannot select crop presets or confirm this preview.' },
  'editor.tool-options.crop.3-2': { tier: 'reviewed-local', rationale: 'Local crop frame preparation; the typed agent surface cannot select crop presets or confirm this preview.' },
  'editor.tool-options.crop.16-9': { tier: 'reviewed-local', rationale: 'Local crop frame preparation; the typed agent surface cannot select crop presets or confirm this preview.' },
  'editor.tool-options.crop.9-16': { tier: 'reviewed-local', rationale: 'Local crop frame preparation; the typed agent surface cannot select crop presets or confirm this preview.' },
  'editor.tool-options.crop.original': { tier: 'reviewed-local', rationale: 'Local crop frame preparation; the typed agent surface cannot select crop presets or confirm this preview.' },
  'editor.tool-options.picker.sample-3x3': { tier: 'reviewed-local', rationale: 'Local instrument choice; the harness has no tool-options verb.' },
  'editor.tool-options.picker.sample-5x5': { tier: 'reviewed-local', rationale: 'Local instrument choice; the harness has no tool-options verb.' },
  'editor.tool-options.picker.sample-point': { tier: 'reviewed-local', rationale: 'Local instrument choice; the harness has no tool-options verb.' },
  'editor.tool-options.picker.source-layer': { tier: 'reviewed-local', rationale: 'Local instrument choice; the harness has no tool-options verb.' },
  'editor.tool-options.picker.source-merged': { tier: 'reviewed-local', rationale: 'Local instrument choice; the harness has no tool-options verb.' },
  'editor.tool-options.picker.target-background': { tier: 'reviewed-local', rationale: 'Local instrument choice; the harness has no tool-options verb.' },
  'editor.tool-options.picker.target-foreground': { tier: 'reviewed-local', rationale: 'Local instrument choice; the harness has no tool-options verb.' },
  'editor.tool.blursharpen': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.brush': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.bucket': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.clone': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.crop': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.directselect': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb. Anchor editing itself is human-only: IMP33 grants no agent authority over vector geometry.' },
  'editor.tool.dodgeburn': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.eraser': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.gradient': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.hand': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.heal': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.lasso': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.liquify': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.magneticlasso': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.marquee': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.move': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.pen': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.pencil': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.picker': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.shape': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.smudge': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.sponge': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.text': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.transform': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.wand': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.tool.zoom': { tier: 'reviewed-local', rationale: 'Tool activation; AGENT_TOOL_NAMES has no tool-selection verb.' },
  'editor.view.actual-size': { tier: 'reviewed-local', rationale: 'Viewport state; the harness observes the document, not the viewport.' },
  'editor.view.clear-guides': { tier: 'reviewed-local', rationale: 'Guide authoring; no typed verb and no pixel effect.' },
  'editor.view.copy-navigator-view-summary': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.view.fit-active-layer': { tier: 'reviewed-local', rationale: 'Viewport state; the harness observes the document, not the viewport.' },
  'editor.view.fit-on-screen': { tier: 'reviewed-local', rationale: 'Viewport state; the harness observes the document, not the viewport.' },
  'editor.view.fit-selection': { tier: 'reviewed-local', rationale: 'Viewport state; the harness observes the document, not the viewport.' },
  'editor.view.new-guide': { tier: 'reviewed-local', rationale: 'Guide authoring; no typed verb and no pixel effect.' },
  'editor.view.toggle-before-after-compare': { tier: 'reviewed-local', rationale: 'Viewport state; the harness observes the document, not the viewport.' },
  'editor.view.toggle-guides': { tier: 'reviewed-local', rationale: 'Viewport state; the harness observes the document, not the viewport.' },
  'editor.view.toggle-panels': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.view.toggle-performance-hud': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.view.toggle-pixel-grid': { tier: 'reviewed-local', rationale: 'Viewport state; the harness observes the document, not the viewport.' },
  'editor.view.toggle-rulers': { tier: 'reviewed-local', rationale: 'Viewport state; the harness observes the document, not the viewport.' },
  'editor.view.toggle-snap-to-guides': { tier: 'reviewed-local', rationale: 'Local editing aid; no typed verb and no pixel effect.' },
  'editor.view.toggle-theme': { tier: 'reviewed-local', rationale: 'Appearance preference; outside the document surface the harness acts on.' },
  'editor.view.toggle-zen-mode': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.view.use-essentials-workspace': { tier: 'reviewed-local', rationale: 'Workspace layout preset; the harness has no panel verb.' },
  'editor.view.use-pro-workspace': { tier: 'reviewed-local', rationale: 'Workspace layout preset; the harness has no panel verb.' },
  'editor.view.zoom-in': { tier: 'reviewed-local', rationale: 'Viewport state; the harness observes the document, not the viewport.' },
  'editor.view.zoom-out': { tier: 'reviewed-local', rationale: 'Viewport state; the harness observes the document, not the viewport.' },
  'editor.window.agent-run': { tier: 'reviewed-local', rationale: 'Opens the operator surface itself; a person starts a run.' },
  'editor.window.creative-studio': { tier: 'reviewed-local', rationale: 'Local planning workspace only; no Agent Run handoff or mutation authority is wired.' },
  'editor.window.collapse-all-panels': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.copy-workspace-summary': { tier: 'manual-only', rationale: 'Clipboard export; human gesture required.' },
  'editor.window.expand-all-panels': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.focus-automation-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.focus-color-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.focus-history-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.focus-layers-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.focus-navigator-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.focus-project-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.focus-properties-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.focus-channels-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.focus-scopes-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.go-to-layers-panel': { tier: 'reviewed-local', rationale: 'Workspace navigation preserves other panels; a person operates the revealed controls.' },
  'editor.window.go-to-properties-panel': { tier: 'reviewed-local', rationale: 'Workspace navigation preserves other panels; a person operates the revealed controls.' },
  'editor.window.go-to-history-panel': { tier: 'reviewed-local', rationale: 'Workspace navigation preserves other panels; a person operates the revealed controls.' },
  'editor.window.go-to-color-panel': { tier: 'reviewed-local', rationale: 'Workspace navigation preserves other panels; a person operates the revealed controls.' },
  'editor.window.go-to-navigator-panel': { tier: 'reviewed-local', rationale: 'Workspace navigation preserves other panels; a person operates the revealed controls.' },
  'editor.window.go-to-project-panel': { tier: 'reviewed-local', rationale: 'Workspace navigation preserves other panels; a person operates the revealed controls.' },
  'editor.window.go-to-channels-panel': { tier: 'reviewed-local', rationale: 'Workspace navigation preserves other panels; a person operates the revealed controls.' },
  'editor.window.go-to-scopes-panel': { tier: 'reviewed-local', rationale: 'Workspace navigation preserves other panels; a person operates the revealed controls.' },
  'editor.window.project-hub': { tier: 'reviewed-local', rationale: 'Opens the project surface; a person chooses the working document.' },
  'editor.window.open-documents': { tier: 'reviewed-local', rationale: 'Opens navigation input; a person explicitly chooses the working document without cross-document execution authority.' },
  'editor.window.reset-workspace': { tier: 'manual-only', rationale: 'Destructive; discards the saved workspace layout.' },
  'editor.window.toggle-automation-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.toggle-color-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.toggle-history-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.toggle-layers-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.toggle-navigator-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.toggle-project-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.toggle-properties-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.toggle-channels-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
  'editor.window.toggle-scopes-panel': { tier: 'reviewed-local', rationale: 'Workspace chrome; the harness has no panel verb.' },
});

/** Closed-union parse. Unknown values fail; they never fall back to a default. */
export function parseAgentCommandParityTierV1(value: unknown): AgentCommandParityTierV1 | null {
  if (typeof value !== 'string') return null;
  for (const tier of AGENT_COMMAND_PARITY_TIERS_V1) if (tier === value) return tier;
  return null;
}

/** Own-property lookup, so an inherited key can never answer for a command id. */
export function agentCommandParityDecisionV1(id: string): AgentCommandParityDecisionV1 | null {
  return OWN.call(AGENT_COMMAND_PARITY_DECISIONS_V1, id) ? AGENT_COMMAND_PARITY_DECISIONS_V1[id] ?? null : null;
}

/** The typed reachability claim for a pinned id, or null when none is recorded. */
export function agentCommandReachabilityV1(id: string): AgentCommandReachabilityRowV1 | null {
  return OWN.call(AGENT_COMMAND_REACHABILITY_V1, id) ? AGENT_COMMAND_REACHABILITY_V1[id] ?? null : null;
}

/** True when the Agent Run typed tool surface can cause this command's effect. */
export function isAgentReachableCommandV1(id: string): boolean {
  return agentCommandReachabilityV1(id) !== null;
}
