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
    rationale: 'Bring a photo or design into this canvas.',
  },
  {
    id: 'tool:brush',
    rationale: 'Paint directly on the blank canvas.',
  },
];

const SELECTION_ON_RASTER: readonly Candidate[] = [
  {
    id: 'editor.edit.content-aware-fill',
    rationale: 'Remove the selection and rebuild its background.',
    // The fill samples the pixels around the hole; with every pixel selected
    // there are none, and the command refuses with a toast.
    wouldFail: (context) => context.selectionCoversCanvas === true,
  },
  {
    id: 'editor.layer.add-mask-from-selection',
    rationale: 'Turn the selection into a reversible layer mask.',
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

const RASTER_LAYER: readonly Candidate[] = [
  {
    id: 'editor.image.auto-contrast',
    historyLabel: 'Auto Contrast',
    preview: { kind: 'auto-contrast' },
    rationale: 'Improve light and contrast non-destructively.',
  },
  {
    id: 'preset:look:vivid',
    historyLabel: 'Apply Vivid',
    preview: { kind: 'look', presetId: 'vivid' },
    rationale: 'Try a polished color look on this layer.',
  },
  {
    id: 'editor.layer.add-text-layer',
    rationale: 'Add editable type over the image.',
  },
];

const TEXT_LAYER: readonly Candidate[] = [
  {
    id: 'editor.window.focus-properties-panel',
    label: 'Edit Text',
    rationale: 'Edit the text, its font, and its color in the Inspector.',
  },
  {
    id: 'editor.layer.fit-text-to-canvas',
    rationale: 'Fit the text cleanly inside the canvas.',
  },
  {
    id: 'editor.layer.center-text-in-canvas',
    rationale: 'Center the text for a balanced layout.',
  },
  {
    id: 'editor.layer.copy-text-html-and-css',
    rationale: 'Hand off this editable type for the web.',
  },
];

const ADJUSTMENT_LAYER: readonly Candidate[] = [
  {
    id: 'editor.window.focus-properties-panel',
    label: 'Edit Adjustment',
    rationale: 'Fine-tune this adjustment in the Inspector.',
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

/**
 * Safe document-level outcomes used only when a stronger contextual command is
 * missing from the live registry or currently disabled.
 */
const FALLBACKS: readonly Candidate[] = [
  {
    id: 'editor.layer.add-text-layer',
    rationale: 'Add editable type to the composition.',
  },
  {
    id: 'editor.file.export-as',
    rationale: 'Choose a format and share your work.',
  },
  {
    id: 'editor.file.quick-export-png',
    rationale: 'Share a PNG copy of the current result.',
  },
  {
    id: 'editor.view.fit-on-screen',
    rationale: 'Frame the whole canvas for a clear overview.',
  },
];

function primaryCandidates(context: ContextualEditorContext): readonly Candidate[] {
  if (
    context.activeLayerType === 'raster'
    && !context.activeLayerLocked
    && context.hasSelection
  ) {
    return SELECTION_ON_RASTER;
  }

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

  if (context.isFreshBlankCanvas) {
    // Saving or applying photo corrections to a canvas with no authored
    // content is a dead-end first step. Keep the launch choices creative and
    // visible until the first authored content is committed.
    return [...FRESH_BLANK_CANVAS, ...FALLBACKS];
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

  // A seat for More / Less / Undo on the newest effect belongs here, in place
  // of the suggestion that was just run, once the instant-operations helper
  // that steps an effect's strength exists to drive it (MAGIC2 lane I). Until
  // then the freed slot is filled by the next candidate in the plan.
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
