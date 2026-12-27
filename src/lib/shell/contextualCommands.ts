import { OP_PRESETS } from '@/engine/ops/presets';
import { APP_SHORT_NAME } from '@/lib/brand';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { isKnownFullSelection, type Selection } from '@/model/Selection';
import { getSelectionBlockSummary, SELECTION_BLOCK_INSIDE } from '@/model/selectionBlockSummary';

/** The normalized layer kinds the contextual command surface cares about. */
export type ContextualActiveLayerType = 'adjustment' | 'group' | 'raster' | 'text' | 'vector';

/**
 * A deliberately small, serializable snapshot of the editor state.
 *
 * Text and shape layers are normalized to `text` and `vector` by the caller even
 * though the document model stores both as metadata on a raster layer. Keeping that detail
 * out of this resolver makes the policy pure and easy to exercise in isolation.
 */
export interface ContextualEditorContext {
  readonly activeLayerLocked: boolean;
  readonly activeLayerType: ContextualActiveLayerType | null;
  readonly dirty: boolean;
  readonly hasDocument: boolean;
  readonly hasSelection: boolean;
  /** A just-created canvas that has not received its first authored content. */
  readonly isFreshBlankCanvas: boolean;
  /**
   * The History label of the newest change, read from the undo stack's top
   * entry only while that entry produced the document on screen; `null` when
   * there is none. A suggestion whose own History label this is was just run,
   * so it is not offered again until something else becomes the newest change
   * (an undo, another edit). Read from state, not from a timer.
   */
  readonly newestChangeLabel?: string | null;
  /** More than one layer is picked, so a step for one of them is not what is in hand. */
  readonly severalLayers?: boolean;
  /** The selection leaves no unselected pixel on the canvas (Select All). */
  readonly selectionCoversCanvas?: boolean;
}

/**
 * How a suggestion that changes the photo can be auditioned on the canvas
 * without writing History: a look through the canvas's render-only look slot,
 * or an auto correction whose values are computed from the layer's histogram
 * and then shown through that same slot. A step that changes the frame, the
 * visible area or a place shows that as marks over the photo (`place`).
 * Anything else does not preview.
 */
export type ContextualPlacePreview = 'crop' | 'mask' | 'center';
export type ContextualSuggestionPreview =
  | { readonly kind: 'look'; readonly presetId: string }
  | { readonly kind: 'auto'; readonly auto: 'color' | 'contrast' | 'white-balance' }
  | { readonly kind: 'place'; readonly place: ContextualPlacePreview };

interface StepPlace {
  /** What the Adjust panel step edits, for its drawing. */
  readonly edits?: 'adjustment' | 'shape' | 'text';
  /** Always under the strip's More, however much room there is. */
  readonly inMenu?: true;
  /** Seats run 0 (left out), 1, 2, so a step that comes and goes moves none before it; a hairline parts 0 from the rest. */
  readonly seat?: 1 | 2;
}

/** A live command from the canonical palette plus concise, contextual guidance. */
export interface ContextualCommandSuggestion extends StepPlace {
  readonly command: PaletteCommand;
  /** Optional outcome-first copy for the compact canvas surface. */
  readonly label?: string;
  /** Present only for a suggestion that can be auditioned on the canvas. */
  readonly preview?: ContextualSuggestionPreview;
  readonly rationale: string;
}

interface Candidate extends StepPlace {
  readonly id: string;
  readonly label?: string;
  /** The History label this command writes, so "just run" is read off the undo stack. */
  readonly historyLabel?: string;
  readonly preview?: ContextualSuggestionPreview;
  readonly rationale: string;
  /** True when running it now would refuse with a message instead of acting. */
  readonly wouldFail?: (context: ContextualEditorContext) => boolean;
}

/** How many steps lead: Search Commands shows these, and general steps fill up to this many. */
export const MAX_CONTEXTUAL_COMMANDS = 3;
const MAX_CONTEXTUAL_STEPS = 8;

const SAVE_PROJECT: Candidate = {
  id: 'editor.file.save-project',
  seat: 2,
  rationale: 'Save your latest edits as an editable project.',
};

const NO_DOCUMENT: readonly Candidate[] = [
  {
    id: 'editor.file.open',
    rationale: `Open an image or ${APP_SHORT_NAME} project.`,
  },
  {
    id: 'editor.file.new',
    rationale: 'Create a blank canvas at the size you need.',
  },
  {
    id: 'editor.file.try-sample',
    rationale: 'Explore a polished layered project.',
  },
];

const FRESH_BLANK_CANVAS: readonly Candidate[] = [
  {
    id: 'editor.layer.add-text-layer',
    rationale: 'Start with editable type on the blank canvas.',
  },
  {
    id: 'editor.file.place-as-layer',
    label: 'Place an Image…',
    rationale: 'Add an image as a new layer.',
  },
  {
    id: 'tool:bucket',
    label: 'Fill',
    rationale: 'Choose the fill tool, then click the canvas to fill.',
  },
];

const CONTENT_AWARE_FILL = 'editor.edit.content-aware-fill';
const MASK_FROM_SELECTION = 'editor.layer.add-mask-from-selection';

/** Most needed first: what sits past the third seat is one press further away, under More. */
const SELECTION: readonly Candidate[] = [
  {
    id: CONTENT_AWARE_FILL,
    label: 'Content-Aware Fill',
    historyLabel: 'Content-aware fill',
    rationale: 'Remove the selection and rebuild its background.',
    // The fill needs unselected source pixels on an editable raster layer.
    wouldFail: (context) => context.selectionCoversCanvas === true
      || context.activeLayerType !== 'raster' || context.activeLayerLocked,
  },
  {
    id: MASK_FROM_SELECTION,
    label: 'Add Mask',
    preview: { kind: 'place', place: 'mask' },
    rationale: 'Show only the selected area. The rest is hidden, not deleted.',
  },
  {
    id: 'editor.select.feather',
    inMenu: true,
    label: 'Feather…',
    rationale: 'Soften the selection edge.',
  },
  {
    id: 'editor.image.crop-to-selection',
    label: 'Crop to Selection',
    preview: { kind: 'place', place: 'crop' },
    rationale: 'Crop the canvas to the selected area.',
    wouldFail: (context) => context.selectionCoversCanvas === true,
  },
  {
    id: 'editor.select.invert',
    seat: 1,
    label: 'Invert Selection',
    rationale: 'Select everything else instead.',
    wouldFail: (context) => context.selectionCoversCanvas === true,
  },
  {
    id: 'editor.view.fit-selection',
    inMenu: true,
    label: 'Zoom to Selection',
    rationale: 'Fill the view with the selected area.',
  },
  {
    id: 'editor.select.none',
    seat: 1,
    label: 'Deselect',
    rationale: 'Drop the selection and keep the photo as it is.',
  },
];

/** A subject just selected is there to be kept, so cutting it out leads and filling over it goes under More. */
const SUBJECT_SELECTION: readonly Candidate[] = [
  ...SELECTION.filter(({ id }) => id === MASK_FROM_SELECTION).map((step) => ({
    ...step, label: 'Cut Out', rationale: 'Show only the subject. The rest is hidden, not deleted.',
  })),
  ...SELECTION.filter(({ id }) => id !== MASK_FROM_SELECTION && id !== CONTENT_AWARE_FILL),
  ...SELECTION.filter(({ id }) => id === CONTENT_AWARE_FILL).map((step) => ({ ...step, inMenu: true as const })),
];

const SUBJECT_CHANGES: ReadonlySet<string> = new Set([SUBJECT_SELECTION_COPY.subject, SUBJECT_SELECTION_COPY.mendHistory]);

/** Whether the newest change is the selection of a subject, so the steps offered are those for a subject. */
export function selectedSubjectIsNewest({ newestChangeLabel }: Pick<ContextualEditorContext, 'newestChangeLabel'>): boolean {
  return typeof newestChangeLabel === 'string' && SUBJECT_CHANGES.has(newestChangeLabel);
}

const selectionCandidates = (context: ContextualEditorContext) => (selectedSubjectIsNewest(context) ? SUBJECT_SELECTION : SELECTION);

const NO_ACTIVE_LAYER: readonly Candidate[] = [
  {
    id: 'editor.layer.new-layer',
    rationale: 'Start with a fresh editable layer.',
  },
  {
    id: 'editor.layer.add-text-layer',
    rationale: 'Add editable type without flattening it.',
  },
  {
    id: 'editor.file.place-as-layer',
    rationale: 'Bring another image into this document.',
  },
];

/** Only commands that act on the whole set: the menus' Align and photo corrections change the active layer alone. */
const SEVERAL_LAYERS: readonly Candidate[] = [
  { id: 'editor.layer.group-selected-layers', label: 'Group Layers', rationale: 'Keep these layers together as one.' },
  { id: 'editor.layer.duplicate-selected-layers', rationale: 'Make a second copy of each.' },
  { id: 'editor.layer.toggle-selected-layers', rationale: 'Show or hide them together.' },
  { id: 'editor.layer.toggle-selected-layer-locks', inMenu: true, rationale: 'Lock or unlock them together.' },
  { id: 'editor.layer.merge-layers', inMenu: true, rationale: 'Turn these layers into one.' },
];

const LOCKED_LAYER: readonly Candidate[] = [
  {
    id: 'editor.layer.toggle-layer-lock',
    rationale: 'Unlock this layer before changing it.',
  },
  {
    id: 'editor.layer.duplicate-layer',
    rationale: 'Explore an edit on a separate copy.',
  },
  {
    id: 'editor.layer.new-layer',
    rationale: 'Keep the locked original and work above it.',
  },
];

const AUTO_CONTRAST: Candidate = {
  id: 'editor.image.auto-contrast',
  historyLabel: 'Auto Contrast',
  preview: { kind: 'auto', auto: 'contrast' },
  rationale: 'Balance light and contrast.',
};
const AUTO_COLOR: Candidate = {
  id: 'editor.image.auto-color',
  historyLabel: 'Auto Color',
  preview: { kind: 'auto', auto: 'color' },
  rationale: 'Balance the color channels.',
};
const AUTO_WHITE_BALANCE: Candidate = {
  id: 'editor.image.auto-white-balance',
  historyLabel: 'Auto White Balance',
  preview: { kind: 'auto', auto: 'white-balance' },
  rationale: 'Neutralize the color cast.',
};
const VIVID: Candidate = {
  id: 'preset:look:vivid',
  label: 'Vivid Look',
  historyLabel: 'Apply Vivid',
  preview: { kind: 'look', presetId: 'vivid' },
  rationale: 'Boost color and contrast.',
};
const CORRECTIONS = [AUTO_CONTRAST, AUTO_COLOR, AUTO_WHITE_BALANCE, VIVID];
const RASTER_LAYER: readonly Candidate[] = [
  AUTO_CONTRAST,
  VIVID,
  { id: 'editor.layer.add-text-layer', label: 'Add Text', seat: 1, rationale: 'Add editable type over the image.' },
  AUTO_COLOR,
  AUTO_WHITE_BALANCE,
];

const DUPLICATE: Candidate = {
  id: 'editor.layer.duplicate-layer',
  label: 'Duplicate',
  seat: 1,
  rationale: 'Make a second copy to change on its own.',
};

/** What a pixel layer is to a person: nothing yet, one flat color all over, a flat drawing such as a logo, or a photo put on another picture. */
export type PixelLayerKind = 'empty' | 'ground' | 'graphic' | 'placed';

const CENTER_LAYER: Candidate = {
  id: 'editor.layer.center-layer-in-canvas', label: 'Center', preview: { kind: 'place', place: 'center' }, rationale: 'Center the layer on the canvas.',
};
const PLACE_IMAGE: Candidate = { id: 'editor.file.place-as-layer', label: 'Place an Image…', seat: 1, rationale: 'Add an image on top.' };
const SIZE: Candidate = { id: 'editor.edit.free-transform', label: 'Size', rationale: 'Drag the corners to make it larger or smaller.' };
const PIXEL_LAYERS: Readonly<Record<PixelLayerKind, readonly Candidate[]>> = {
  empty: [
    { id: 'editor.edit.fill', label: 'Fill with a Color…', rationale: 'Cover this empty layer with a color.' },
    { id: 'editor.layer.add-text-layer', label: 'Add Text', seat: 1, rationale: 'Add editable type over the image.' },
    PLACE_IMAGE,
  ],
  ground: [
    { id: 'editor.edit.fill', label: 'Change Color…', rationale: 'Give this ground another color.' },
    { id: 'editor.layer.add-text-layer', label: 'Add Text', seat: 1, rationale: 'Add editable type over the ground.' },
    PLACE_IMAGE,
  ],
  graphic: [
    SIZE,
    { id: 'editor.layer.fit-layer-to-canvas', label: 'Fit to Canvas', rationale: 'Make it as large as the canvas allows.' },
    CENTER_LAYER,
    DUPLICATE,
  ],
  placed: [
    SIZE,
    { id: 'editor.select.subject', label: 'Select Subject', rationale: 'Find what stands in the photo, to cut it out.' },
    { id: 'editor.layer.add-contact-shadow', label: 'Add Shadow', rationale: 'Put a soft shadow where it touches the ground.' },
    { id: 'editor.image.match-color-to-layer-below', label: 'Match Color', rationale: 'Take over the light and color of the picture below.' },
    CENTER_LAYER,
    DUPLICATE,
  ],
};

/** Those of `candidates` that can run now. */
const runnable = (candidates: readonly Candidate[], commands: readonly PaletteCommand[]) => candidates.flatMap((candidate) => {
  const command = commands.find(({ enabled, id }) => enabled && id === candidate.id);
  return command ? [suggestionFor(candidate, command)] : [];
});

/** The steps for a pixel layer once it is known what it is. Empty where none of them can run now. */
export function pixelLayerSteps(kind: PixelLayerKind, commands: readonly PaletteCommand[], hasMask: boolean): ContextualCommandSuggestion[] {
  return runnable(PIXEL_LAYERS[kind].filter(({ id }) => !hasMask || id !== 'editor.select.subject'), commands);
}

/** The steps for a badge chosen as a whole, after the one for its words. */
export function badgeSteps(commands: readonly PaletteCommand[], numbered: boolean): ContextualCommandSuggestion[] {
  return runnable([SIZE, numbered ? { ...DUPLICATE, rationale: 'Put the next number beside it.' } : DUPLICATE], commands);
}

const TEXT_LAYER: readonly Candidate[] = [
  {
    id: 'editor.window.focus-properties-panel',
    label: 'Edit Text',
    edits: 'text',
    rationale: 'Edit the text right on the photo.',
  },
  {
    id: 'editor.layer.fit-text-to-canvas',
    label: 'Fit to Canvas',
    rationale: 'Fit the text cleanly inside the canvas.',
  },
  {
    id: 'editor.layer.center-text-in-canvas',
    label: 'Center',
    preview: { kind: 'place', place: 'center' },
    rationale: 'Center the text on the canvas.',
  },
  DUPLICATE,
  {
    id: 'editor.layer.copy-text-html-and-css',
    inMenu: true,
    rationale: 'Hand off this editable type for the web.',
  },
];

const VECTOR_LAYER: readonly Candidate[] = [
  {
    id: 'editor.window.focus-properties-panel',
    label: 'Fill and Stroke',
    edits: 'shape',
    rationale: 'Change the color and outline of the shape in the Adjust panel.',
  },
  {
    id: 'editor.layer.center-layer-in-canvas',
    label: 'Center',
    preview: { kind: 'place', place: 'center' },
    rationale: 'Center the shape on the canvas.',
  },
  {
    id: 'editor.layer.vector-path-to-selection',
    label: 'To Selection',
    rationale: 'Select the area the shape covers.',
  },
  DUPLICATE,
  {
    id: 'editor.layer.rasterize-vector-layer',
    inMenu: true,
    label: 'Rasterize',
    rationale: 'Turn the shape into pixels you can paint on.',
  },
];

const ADJUSTMENT_LAYER: readonly Candidate[] = [
  {
    id: 'editor.window.focus-properties-panel',
    label: 'Edit Adjustment',
    edits: 'adjustment',
    rationale: 'Fine-tune this adjustment in the Adjust panel.',
  },
  {
    id: 'editor.layer.duplicate-layer',
    rationale: 'Try a variation without losing this setup.',
  },
  {
    id: 'editor.layer.new-layer',
    rationale: 'Add another editable layer to the composition.',
  },
];

const EXPORT_AS: Candidate = {
  id: 'editor.file.export-as',
  rationale: 'Choose a format and share your work.',
};

/**
 * Safe document-level outcomes used only when a stronger contextual command is
 * missing from the live registry or currently disabled.
 */
const FALLBACKS: readonly Candidate[] = [
  {
    id: 'editor.layer.add-text-layer',
    rationale: 'Add editable type to the composition.',
  },
  EXPORT_AS,
  {
    id: 'editor.file.quick-export-png',
    rationale: 'Share a PNG copy of the current result.',
  },
  {
    id: 'editor.view.fit-on-screen',
    rationale: 'Frame the whole canvas for a clear overview.',
  },
];

/** The pill owns strength and Undo; the strip offers the next useful command. */
const CHANGE_RULES: Readonly<Record<string, { readonly follows: readonly Candidate[]; readonly layerType?: ContextualActiveLayerType }>> = {
  'Auto Contrast': { follows: CORRECTIONS, layerType: 'raster' },
  'Auto Color': { follows: CORRECTIONS, layerType: 'raster' },
  'Auto White Balance': { follows: CORRECTIONS, layerType: 'raster' },
  'Auto Levels': { follows: CORRECTIONS, layerType: 'raster' },
  ...Object.fromEntries(OP_PRESETS.map((preset) => ['Apply ' + preset.label, { follows: CORRECTIONS, layerType: 'raster' as const }])),
  'Crop': { follows: [EXPORT_AS] },
  'Crop to Selection': { follows: [EXPORT_AS] },
};

function primaryCandidates(context: ContextualEditorContext): readonly Candidate[] {
  if (context.activeLayerType === null) {
    return NO_ACTIVE_LAYER;
  }

  if (context.activeLayerLocked) {
    return LOCKED_LAYER;
  }

  if (context.activeLayerType === 'group') {
    return NO_ACTIVE_LAYER;
  }

  if (context.activeLayerType === 'text') {
    return TEXT_LAYER;
  }

  if (context.activeLayerType === 'vector') {
    return VECTOR_LAYER;
  }

  if (context.activeLayerType === 'adjustment') {
    return ADJUSTMENT_LAYER;
  }

  return RASTER_LAYER;
}

interface CandidatePlan {
  /** Steps for the thing in hand: the seats first, the rest under More. */
  readonly steps: readonly Candidate[];
  /** Takes a seat `steps` left empty, and is never listed under More. */
  readonly fill: readonly Candidate[];
}

function candidatePlan(context: ContextualEditorContext): CandidatePlan {
  if (!context.hasDocument) {
    return { steps: NO_DOCUMENT, fill: [] };
  }

  if (context.hasSelection) {
    return { steps: selectionCandidates(context), fill: [...(context.isFreshBlankCanvas ? FRESH_BLANK_CANVAS : primaryCandidates(context)), ...FALLBACKS] };
  }

  if (context.severalLayers) {
    return { steps: SEVERAL_LAYERS, fill: [] };
  }

  if (context.isFreshBlankCanvas || context.activeLayerType === null) {
    // Saving or applying photo corrections to a canvas with no authored
    // content is a dead-end first step. Keep the launch choices creative and
    // visible until the first authored content is committed.
    return context.activeLayerType === null
      ? { steps: NO_ACTIVE_LAYER, fill: FRESH_BLANK_CANVAS }
      : { steps: FRESH_BLANK_CANVAS, fill: [] };
  }

  const label = context.newestChangeLabel;
  const rule = label && Object.hasOwn(CHANGE_RULES, label) ? CHANGE_RULES[label] : undefined;
  if (rule && (!rule.layerType || (!context.activeLayerLocked && rule.layerType === context.activeLayerType))) {
    return { steps: rule.follows, fill: [] };
  }

  const primary = primaryCandidates(context);

  // Every step for text or a shape is about that object, so saving never takes one of its seats.
  if (!context.dirty || (!context.activeLayerLocked && (context.activeLayerType === 'text' || context.activeLayerType === 'vector'))) {
    return { steps: primary, fill: FALLBACKS };
  }

  // Keep two high-signal editing outcomes visible, then reserve the final
  // default slot for protecting unsaved work. Missing/disabled candidates are
  // filtered later, so the remaining primary and fallback actions can fill in.
  return { steps: [...primary.slice(0, 2), SAVE_PROJECT, ...primary.slice(2)], fill: FALLBACKS };
}

function suggestionFor(candidate: Candidate, command: PaletteCommand): ContextualCommandSuggestion {
  const { edits, inMenu, label, preview, rationale, seat } = candidate;
  return {
    command,
    ...(edits ? { edits } : {}),
    ...(inMenu ? { inMenu } : {}),
    ...(label ? { label } : {}),
    ...(preview ? { preview } : {}),
    ...(seat ? { seat } : {}),
    rationale,
  };
}

/** What the Pro selection bar adds to the strip's own selection steps: the rest of the Select menu's work on an edge. */
const SELECTION_EDGE: readonly Candidate[] = [
  { id: 'editor.layer.layer-via-copy', label: 'Layer via Copy', rationale: 'Put a copy of the selected area on its own layer.' },
  { id: 'editor.select.grow', label: 'Grow…', rationale: 'Move the edge outward.' },
  { id: 'editor.select.shrink', label: 'Shrink…', rationale: 'Move the edge inward.' },
  { id: 'editor.select.smooth', label: 'Smooth…', rationale: 'Round off jagged corners.' },
  { id: 'editor.select.border', label: 'Border…', rationale: 'Select a band along the edge.' },
  { id: 'editor.select.refine-edge', label: 'Refine Edge…', rationale: 'Clean up hair and soft edges.' },
  { id: 'editor.select.transform-selection', label: 'Transform Selection', rationale: 'Move, scale or turn the outline, not the photo.' },
];

/** Every step for a selection that can run now, by command id. */
export function selectionSteps(context: ContextualEditorContext, commands: readonly PaletteCommand[]): ReadonlyMap<string, ContextualCommandSuggestion> {
  const wanted = new Map([...selectionCandidates(context), ...SELECTION_EDGE].filter((candidate) => !candidate.wouldFail?.(context)).map((candidate) => [candidate.id, candidate]));
  const steps = new Map<string, ContextualCommandSuggestion>();
  for (const command of commands) {
    const candidate = wanted.get(command.id);
    if (candidate && command.enabled && !steps.has(command.id)) steps.set(command.id, suggestionFor(candidate, command));
  }
  return steps;
}

/**
 * Resolve the context-aware actions from the canonical live command list: the
 * first {@link MAX_CONTEXTUAL_COMMANDS} are the suggestions, and any after them
 * are further steps for the same thing. Candidate identity is matched exclusively by stable command id; titles
 * and groups are intentionally ignored because their visible copy may change.
 * The returned command objects are the original live objects, and `run` is
 * never invoked while resolving suggestions.
 */
export function resolveContextualCommands(
  context: ContextualEditorContext,
  commands: readonly PaletteCommand[],
): ContextualCommandSuggestion[] {
  const liveCommandsById = new Map<string, PaletteCommand>();

  for (const command of commands) {
    if (command.enabled && !liveCommandsById.has(command.id)) {
      liveCommandsById.set(command.id, command);
    }
  }

  const seenIds = new Set<string>();
  const suggestions: ContextualCommandSuggestion[] = [];

  const { steps, fill } = candidatePlan(context);

  for (const [index, candidate] of [...steps, ...fill].entries()) {
    if (suggestions.length >= (index < steps.length ? MAX_CONTEXTUAL_STEPS : MAX_CONTEXTUAL_COMMANDS)) {
      break;
    }

    if (seenIds.has(candidate.id)) {
      continue;
    }

    seenIds.add(candidate.id);

    if (candidate.historyLabel !== undefined && candidate.historyLabel === context.newestChangeLabel) {
      continue;
    }

    if (candidate.wouldFail?.(context)) {
      continue;
    }

    const command = liveCommandsById.get(candidate.id);

    if (!command) {
      continue;
    }

    suggestions.push(suggestionFor(candidate, command));
  }

  return suggestions;
}

/**
 * Whether a selection leaves no pixel of the canvas unselected, at the same
 * > 0.5 edge the selection fills use. The bounds are checked first, and the
 * scan stops at the first unselected pixel, so an ordinary selection costs a
 * handful of reads and only a true Select All reads the whole mask.
 */
const wholeCanvasCache = new WeakMap<Selection, { readonly data: Float32Array; readonly covers: boolean }>();

export function selectionCoversWholeCanvas(selection: Selection | null | undefined): boolean {
  if (isKnownFullSelection(selection)) return true;
  if (!selection?.bounds) return false;
  const cached = wholeCanvasCache.get(selection);
  if (cached && cached.data === selection.data) return cached.covers;
  const covers = computeSelectionCoversWholeCanvas(selection);
  wholeCanvasCache.set(selection, { data: selection.data, covers });
  return covers;
}

function computeSelectionCoversWholeCanvas(selection: Selection): boolean {
  const bounds = selection.bounds;

  if (!bounds) {
    return false;
  }

  if (bounds.x > 0 || bounds.y > 0 || bounds.x + bounds.w < selection.width || bounds.y + bounds.h < selection.height) {
    return false;
  }

  const { data } = selection;
  const count = selection.width * selection.height;

  if (count === 0 || data.length < count) {
    return false;
  }

  // Any block not fully >= 0.5 has at least one pixel <= 0.5, so we can reject without scanning 24 MP.
  const summary = getSelectionBlockSummary(selection);
  if (summary && summary.width === selection.width && summary.height === selection.height) {
    const { states } = summary;
    for (let i = 0; i < states.length; i += 1) {
      if (states[i] !== SELECTION_BLOCK_INSIDE) {
        return false;
      }
    }
  }

  for (let index = 0; index < count; index += 1) {
    if (!((data[index] ?? 0) > 0.5)) {
      return false;
    }
  }

  return true;
}
