import { OP_PRESETS } from '@/engine/ops/presets';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import type { Selection } from '@/model/Selection';

/** The normalized layer kinds the contextual command surface cares about. */
export type ContextualActiveLayerType = 'adjustment' | 'group' | 'raster' | 'text';

/**
 * A deliberately small, serializable snapshot of the editor state.
 *
 * Text layers are normalized to `text` by the caller even though the document
 * model stores editable text metadata on a raster layer. Keeping that detail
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
  /** The selection leaves no unselected pixel on the canvas (Select All). */
  readonly selectionCoversCanvas?: boolean;
}

/**
 * How a suggestion that changes the photo can be auditioned on the canvas
 * without writing History: a look through the canvas's render-only look slot,
 * or an auto correction whose values are computed from the layer's histogram
 * and then shown through that same slot. Anything else does not preview.
 */
export type ContextualSuggestionPreview =
  | { readonly kind: 'look'; readonly presetId: string }
  | { readonly kind: 'auto-contrast' };

/** A live command from the canonical palette plus concise, contextual guidance. */
export interface ContextualCommandSuggestion {
  readonly command: PaletteCommand;
  /** Optional outcome-first copy for the compact canvas surface. */
  readonly label?: string;
  /** Present only for a suggestion that can be auditioned on the canvas. */
  readonly preview?: ContextualSuggestionPreview;
  readonly rationale: string;
}

interface Candidate {
  readonly id: string;
  readonly label?: string;
  /** The History label this command writes, so "just run" is read off the undo stack. */
  readonly historyLabel?: string;
  readonly preview?: ContextualSuggestionPreview;
  readonly rationale: string;
  /** True when running it now would refuse with a message instead of acting. */
  readonly wouldFail?: (context: ContextualEditorContext) => boolean;
}

export const MAX_CONTEXTUAL_COMMANDS = 3;

const SAVE_PROJECT: Candidate = {
  id: 'editor.file.save-project',
  rationale: 'Save your latest edits as an editable project.',
};

const NO_DOCUMENT: readonly Candidate[] = [
  {
    id: 'editor.file.open',
    rationale: 'Open an image or GIMPshop project.',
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

const SELECTION: readonly Candidate[] = [
  {
    id: 'editor.layer.add-mask-from-selection',
    rationale: 'Turn the selection into a reversible layer mask.',
  },
  {
    id: 'editor.select.feather',
    label: 'Feather…',
    rationale: 'Soften the selection edge.',
  },
  {
    id: 'editor.edit.content-aware-fill',
    rationale: 'Remove the selection and rebuild its background.',
    // The fill needs unselected source pixels on an editable raster layer.
    wouldFail: (context) => context.selectionCoversCanvas === true
      || context.activeLayerType !== 'raster' || context.activeLayerLocked,
  },
  {
    id: 'editor.image.crop-to-selection',
    rationale: 'Crop the canvas to the selected area.',
  },
];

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
  preview: { kind: 'auto-contrast' },
  rationale: 'Balance light and contrast.',
};
const AUTO_COLOR: Candidate = {
  id: 'editor.image.auto-color',
  historyLabel: 'Auto Color',
  rationale: 'Balance the color channels.',
};
const AUTO_WHITE_BALANCE: Candidate = {
  id: 'editor.image.auto-white-balance',
  historyLabel: 'Auto White Balance',
  rationale: 'Neutralize the color cast.',
};
const VIVID: Candidate = {
  id: 'preset:look:vivid',
  historyLabel: 'Apply Vivid',
  preview: { kind: 'look', presetId: 'vivid' },
  rationale: 'Boost color and contrast.',
};
const CORRECTIONS = [AUTO_CONTRAST, AUTO_COLOR, AUTO_WHITE_BALANCE, VIVID];
const RASTER_LAYER: readonly Candidate[] = [
  AUTO_CONTRAST,
  VIVID,
  { id: 'editor.layer.add-text-layer', rationale: 'Add editable type over the image.' },
];

const FIT_TEXT: Candidate = {
  id: 'editor.layer.fit-text-to-canvas',
  rationale: 'Fit the text cleanly inside the canvas.',
};
const CENTER_TEXT: Candidate = {
  id: 'editor.layer.center-text-in-canvas',
  rationale: 'Center the text for a balanced layout.',
};

const TEXT_LAYER: readonly Candidate[] = [
  {
    id: 'editor.window.focus-properties-panel',
    label: 'Edit Text',
    rationale: 'Edit the text, its font, and its color in the Adjust panel.',
  },
  FIT_TEXT,
  CENTER_TEXT,
  {
    id: 'editor.layer.copy-text-html-and-css',
    rationale: 'Hand off this editable type for the web.',
  },
];

const ADJUSTMENT_LAYER: readonly Candidate[] = [
  {
    id: 'editor.window.focus-properties-panel',
    label: 'Edit Adjustment',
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
  'Add text layer': { follows: [FIT_TEXT, CENTER_TEXT], layerType: 'text' },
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

  if (context.activeLayerType === 'adjustment') {
    return ADJUSTMENT_LAYER;
  }

  return RASTER_LAYER;
}

function candidatePlan(context: ContextualEditorContext): readonly Candidate[] {
  if (!context.hasDocument) {
    return NO_DOCUMENT;
  }

  if (context.hasSelection) {
    return [...SELECTION, ...(context.isFreshBlankCanvas ? FRESH_BLANK_CANVAS : primaryCandidates(context)), ...FALLBACKS];
  }

  if (context.isFreshBlankCanvas || context.activeLayerType === null) {
    // Saving or applying photo corrections to a canvas with no authored
    // content is a dead-end first step. Keep the launch choices creative and
    // visible until the first authored content is committed.
    return context.activeLayerType === null
      ? [...NO_ACTIVE_LAYER, ...FRESH_BLANK_CANVAS]
      : FRESH_BLANK_CANVAS;
  }

  const label = context.newestChangeLabel;
  const rule = label && Object.hasOwn(CHANGE_RULES, label) ? CHANGE_RULES[label] : undefined;
  if (rule && (!rule.layerType || (!context.activeLayerLocked && rule.layerType === context.activeLayerType))) {
    return rule.follows;
  }

  const primary = primaryCandidates(context);

  if (!context.dirty) {
    return [...primary, ...FALLBACKS];
  }

  // Keep two high-signal editing outcomes visible, then reserve the final
  // default slot for protecting unsaved work. Missing/disabled candidates are
  // filtered later, so the remaining primary and fallback actions can fill in.
  return [
    ...primary.slice(0, 2),
    SAVE_PROJECT,
    ...primary.slice(2),
    ...FALLBACKS,
  ];
}

/**
 * Resolve at most three context-aware actions from the canonical live command
 * list. Candidate identity is matched exclusively by stable command id; titles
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

  for (const candidate of candidatePlan(context)) {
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

    suggestions.push({
      command,
      ...(candidate.label ? { label: candidate.label } : {}),
      ...(candidate.preview ? { preview: candidate.preview } : {}),
      rationale: candidate.rationale,
    });

    if (suggestions.length === MAX_CONTEXTUAL_COMMANDS) {
      break;
    }
  }

  return suggestions;
}

/**
 * Whether a selection leaves no pixel of the canvas unselected, at the same
 * > 0.5 edge the selection fills use. The bounds are checked first, and the
 * scan stops at the first unselected pixel, so an ordinary selection costs a
 * handful of reads and only a true Select All reads the whole mask.
 */
export function selectionCoversWholeCanvas(selection: Selection | null | undefined): boolean {
  const bounds = selection?.bounds;

  if (!selection || !bounds) {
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

  for (let index = 0; index < count; index += 1) {
    if (!((data[index] ?? 0) > 0.5)) {
      return false;
    }
  }

  return true;
}
