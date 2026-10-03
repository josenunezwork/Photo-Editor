import { HISTORY_BASELINE_LABEL } from '@/lib/history/historyBaselineCopy';

export interface Command {
  label: string;
  do: () => void;
  undo: () => void;
  icon?: HistoryIcon;
  memoryBytes?: number;
  /** CPU backing allocations retained by document Undo/Redo closures. */
  retainedSelectionBuffers?: readonly RetainedSelectionBuffer[];
  /** Compressed saved-selection records retained by reversible metadata commands. */
  retainedSavedSelectionBuffers?: readonly RetainedSelectionBuffer[];
  coalesceKey?: string;
  /**
   * Releases any GPU snapshot textures this command owns. Invoked exactly once, when the command leaves
   * history permanently (depth/memory trim, redo-stack clear on a divergent edit, or clearHistory) — never
   * on ordinary undo/redo, where the snapshots are still needed.
   */
  dispose?: () => void;
  /**
   * Local-only exact recipe data attached by a trusted command producer.
   * Labels are never parsed into recipe instructions. Kept `unknown` here so
   * the eager history state remains independent of the optional automation
   * bundle; the recorder validates it through the closed recipe grammar.
   */
  recipeMintWitness?: import('@/lib/automation/recipe/historyRecipeMintWitness').HistoryRecipeMintWitnessV1;
}

export interface RetainedSelectionBuffer {
  readonly buffer: ArrayBufferLike;
  readonly byteLength: number;
}

export type HistoryIcon = 'brush' | 'fill' | 'layer' | 'mask' | 'adjustment' | 'selection' | 'transform' | 'file' | 'generic';
export interface HistoryKindFilter {
  icon: HistoryIcon;
  label: string;
  query: string;
}

const ADJUSTMENT_LABEL_TERMS = [
  'effect',
  'adjustment',
  'preset',
  'look',
  'auto levels',
  'auto color',
  'auto contrast',
  'auto white balance',
  'brightness',
  'contrast',
  'levels',
  'curves',
  'exposure',
  'vibrance',
  'saturation',
  'temperature',
  'color balance',
  'channel mixer',
  'black & white',
  'photo filter',
  'gradient map',
  'color fill',
  'clarity',
  'split toning',
  'vignette',
  'blur',
  'sharpen',
  'noise',
  'glow',
  'shadow',
  'stroke',
  'overlay',
  'bevel',
  'emboss',
  'halftone',
  'pixelize',
  'sketch',
  'comic',
  'dither',
  'lens flare',
  'light leak',
  'layer style',
] as const;

const FILL_LABEL_TERMS = ['fill', 'bucket', 'gradient'] as const;
const FILE_LABEL_TERMS = ['open', 'save', 'export', 'import', 'place', 'paste', 'clipboard', 'project', 'sample'] as const;
const LAYER_LABEL_TERMS = ['layer', 'group', 'blend mode', 'text'] as const;
const MASK_LABEL_TERMS = ['mask'] as const;
const PAINT_LABEL_TERMS = ['brush', 'pencil', 'paint', 'erase', 'eraser', 'clone'] as const;
const SELECTION_LABEL_TERMS = ['selection', 'select', 'feather', 'grow', 'shrink', 'border'] as const;
const TRANSFORM_LABEL_TERMS = [
  'transform',
  'move',
  'rotate',
  'crop',
  'resize',
  'scale',
  'flip',
  'canvas size',
  'image size',
  'align layer',
  'center layer',
  'fit layer',
  'fill layer',
  'nudge layer',
  'snap layer',
] as const;
const HISTORY_ICON_SEARCH_TERMS: Record<HistoryIcon, string> = {
  adjustment: 'adjustment effect filter color tone style look',
  brush: 'brush paint stroke',
  file: 'file document',
  fill: 'fill',
  generic: 'history command edit',
  layer: 'layer stack',
  mask: 'mask alpha',
  selection: 'selection select marching ants',
  transform: 'transform geometry position placement',
};
export const HISTORY_KIND_FILTERS: readonly HistoryKindFilter[] = [
  { icon: 'transform', label: 'Transform', query: 'transform' },
  { icon: 'layer', label: 'Layer', query: 'layer' },
  { icon: 'selection', label: 'Selection', query: 'selection' },
  { icon: 'mask', label: 'Mask', query: 'mask' },
  { icon: 'brush', label: 'Brush', query: 'brush' },
  { icon: 'fill', label: 'Fill', query: 'fill' },
  { icon: 'adjustment', label: 'Adjust', query: 'adjustment' },
  { icon: 'file', label: 'File', query: 'file' },
];

export interface HistoryState {
  undoStack: Command[];
  redoStack: Command[];
  maxDepth: number;
  maxMemoryBytes: number;
  estimatedMemoryBytes: number;
}

/**
 * Pure signal describing memory pressure a {@link pushCommand} could not resolve without touching the
 * just-pushed entry. The store layer turns this into a user-facing toast; history.ts stays UI-free.
 */
export interface HistoryTrimSignal {
  /**
   * True when the newest command's own footprint exceeds the memory cap, so trimming stopped at the
   * single newest entry and the retained stack is (temporarily) over budget. GIMP-style: we keep the
   * most-recent edit undoable rather than silently dropping the pixels' only undo record.
   */
  keptOversizedEntry: boolean;
  /**
   * Count of commands the MEMORY loop evicted to get back under budget. The depth loop's drops are
   * excluded: the 120-state ceiling is designed and predictable, and reporting it would fire a
   * toast on the 121st brush stroke of every long session.
   */
  evictedForMemory: number;
}

/**
 * A pure history transition. Publishing the returned state and releasing the
 * returned commands are deliberately separate phases: a resource disposer can
 * free a GPU snapshot and then throw, so it must never run while the old
 * timeline is still publicly reachable.
 */
export interface HistoryPushPlan {
  history: HistoryState;
  /** Commands detached by this transition and safe to dispose after publish. */
  retiredCommands: readonly Command[];
  trimSignal: HistoryTrimSignal | null;
}

interface HistoryTrimResult {
  commands: Command[];
  retiredCommands: Command[];
  evictedForMemory: number;
  keptOversizedEntry: boolean;
}

export interface HistoryTimelineEntry {
  command: Command | null;
  index: number;
  label: string;
}

export type HistoryEntryPhase = 'past' | 'current' | 'future';

export interface HistoryTimelineStats {
  undoCount: number;
  redoCount: number;
  totalCommandCount: number;
  retainedMemoryBytes: number;
  maxDepth: number;
  maxMemoryBytes: number;
}

export type HistoryPanelEmptyStateKind = 'no-document' | 'clear-search';

export interface HistoryPanelEmptyState {
  body: string;
  kind: HistoryPanelEmptyStateKind;
  title: string;
}

export type HistoryPanelAction = 'clear' | 'redo' | 'undo';

export interface HistoryPanelActionMeta {
  ariaLabel: string;
  label: string;
  tooltip: string;
}

export interface HistoryPanelSearchMeta {
  ariaLabel: string;
  tooltip: string;
}

const DEFAULT_MAX_HISTORY_MEMORY = 512 * 1024 * 1024;

class CleanupAggregateError extends Error {
  readonly errors: readonly unknown[];

  constructor(errors: readonly unknown[], message: string) {
    super(message);
    this.name = 'AggregateError';
    this.errors = errors;
  }
}

export function createHistoryState(maxDepth = 120, maxMemoryBytes = DEFAULT_MAX_HISTORY_MEMORY): HistoryState {
  return {
    undoStack: [],
    redoStack: [],
    maxDepth,
    maxMemoryBytes,
    estimatedMemoryBytes: 0,
  };
}

export function pushCommand(
  history: HistoryState,
  command: Command,
  onTrimSignal?: (signal: HistoryTrimSignal) => void,
): HistoryState {
  const plan = planPushCommand(history, command);

  if (plan.trimSignal) {
    onTrimSignal?.(plan.trimSignal);
  }

  // Compatibility wrapper for callers outside the store. Store-backed edits
  // use planPushCommand and publish before they dispose retired commands.
  disposeHistoryCommands(plan.retiredCommands);
  return plan.history;
}

/** Computes a push transition without invoking disposers or callbacks. */
export function planPushCommand(history: HistoryState, command: Command): HistoryPushPlan {
  const coalescing =
    command.coalesceKey && history.undoStack[history.undoStack.length - 1]?.coalesceKey === command.coalesceKey;
  const superseded = coalescing ? history.undoStack[history.undoStack.length - 1] : undefined;

  const mergedUndoStack = coalescing
    ? [...history.undoStack.slice(0, -1), command]
    : [...history.undoStack, command];
  const { commands: undoStack, retiredCommands: trimmedCommands, evictedForMemory, keptOversizedEntry } = trimUndoStack(
    mergedUndoStack,
    history.maxDepth,
    history.maxMemoryBytes,
  );

  const nextHistory: HistoryState = {
    ...history,
    undoStack,
    redoStack: [],
    estimatedMemoryBytes: estimateRetainedMemory(undoStack, []),
  };

  // A malformed external caller can reuse command identities. Never dispose a
  // command that remains reachable in the planned next timeline.
  const retained = new Set<Command>([...nextHistory.undoStack, ...nextHistory.redoStack]);
  const retiredCommands = uniqueDetachedCommands(
    [superseded, ...history.redoStack, ...trimmedCommands],
    retained,
  );

  return {
    history: nextHistory,
    retiredCommands,
    trimSignal: keptOversizedEntry || evictedForMemory > 0 ? { evictedForMemory, keptOversizedEntry } : null,
  };
}

export function undoCommand(history: HistoryState): { history: HistoryState; command: Command | null } {
  const command = history.undoStack[history.undoStack.length - 1] ?? null;

  if (!command) {
    return { history, command };
  }

  const undoStack = history.undoStack.slice(0, -1);
  const redoStack = [...history.redoStack, command];

  return {
    command,
    history: {
      ...history,
      undoStack,
      redoStack,
      estimatedMemoryBytes: estimateRetainedMemory(undoStack, redoStack),
    },
  };
}

/**
 * Redo can trim the far end of the undo stack. Those commands are returned
 * rather than disposed here, for the same reason `planPushCommand` separates
 * the two phases: a resource disposer can free a GPU snapshot and then throw,
 * so it must never run while the old timeline is still publicly reachable. The
 * caller publishes first, then releases.
 */
export function redoCommand(history: HistoryState): {
  history: HistoryState;
  command: Command | null;
  retiredCommands: readonly Command[];
  trimSignal: HistoryTrimSignal | null;
} {
  const command = history.redoStack[history.redoStack.length - 1] ?? null;

  if (!command) {
    return { history, command, retiredCommands: [], trimSignal: null };
  }

  const { commands: undoStack, retiredCommands: trimmedCommands, evictedForMemory, keptOversizedEntry } = trimUndoStack(
    [...history.undoStack, command],
    history.maxDepth,
    history.maxMemoryBytes,
  );
  const redoStack = history.redoStack.slice(0, -1);
  // Never hand back a command that is still reachable in the new timeline:
  // a malformed external caller can reuse command identities.
  const retained = new Set<Command>([...undoStack, ...redoStack]);

  return {
    command,
    history: {
      ...history,
      undoStack,
      redoStack,
      estimatedMemoryBytes: estimateRetainedMemory(undoStack, redoStack),
    },
    retiredCommands: uniqueDetachedCommands(trimmedCommands, retained),
    trimSignal: keptOversizedEntry || evictedForMemory > 0 ? { evictedForMemory, keptOversizedEntry } : null,
  };
}

export function clearHistory(history: HistoryState): HistoryState {
  const cleared = detachHistory(history);
  disposeHistoryResources(history);
  return cleared;
}

/** Returns a detached empty timeline without touching command resources. */
export function detachHistory(history: HistoryState): HistoryState {
  return {
    ...history,
    undoStack: [],
    redoStack: [],
    estimatedMemoryBytes: 0,
  };
}

/** Best-effort resource cleanup for a previously detached timeline. */
export function disposeHistoryResources(history: HistoryState): void {
  const errors: unknown[] = [];
  try {
    disposeHistoryCommands(history.undoStack);
  } catch (error) {
    errors.push(error);
  }
  try {
    disposeHistoryCommands(history.redoStack);
  } catch (error) {
    errors.push(error);
  }

  if (errors.length > 0) {
    throw new CleanupAggregateError(errors, 'Could not dispose every history resource.');
  }
}

export function nextUndoLabel(history: HistoryState): string | null {
  return history.undoStack[history.undoStack.length - 1]?.label ?? null;
}

export function nextRedoLabel(history: HistoryState): string | null {
  return history.redoStack[history.redoStack.length - 1]?.label ?? null;
}

export function historyPanelActionMeta(
  action: HistoryPanelAction,
  history: HistoryState,
  hasDocument: boolean,
): HistoryPanelActionMeta {
  if (action === 'undo') {
    const nextLabel = nextUndoLabel(history);

    if (!hasDocument) {
      return {
        ariaLabel: 'Open or create a document to undo edits',
        label: 'Undo',
        tooltip: 'Open or create a document to undo edits',
      };
    }

    return nextLabel
      ? { ariaLabel: 'Undo ' + nextLabel, label: 'Undo', tooltip: 'Undo ' + nextLabel }
      : { ariaLabel: 'No edits to undo', label: 'Undo', tooltip: 'No edits to undo' };
  }

  if (action === 'redo') {
    const nextLabel = nextRedoLabel(history);

    if (!hasDocument) {
      return {
        ariaLabel: 'Open or create a document to redo edits',
        label: 'Redo',
        tooltip: 'Open or create a document to redo edits',
      };
    }

    return nextLabel
      ? { ariaLabel: 'Redo ' + nextLabel, label: 'Redo', tooltip: 'Redo ' + nextLabel }
      : { ariaLabel: 'No edits to redo', label: 'Redo', tooltip: 'No edits to redo' };
  }

  const stats = historyTimelineStats(history);
  const commandCount = stats.totalCommandCount;

  if (!hasDocument) {
    return {
      ariaLabel: 'Open or create a document to clear history',
      label: 'Clear',
      tooltip: 'Open or create a document to clear history',
    };
  }

  if (commandCount === 0) {
    return {
      ariaLabel: 'No history to clear',
      label: 'Clear',
      tooltip: 'No history to clear',
    };
  }

  return {
    ariaLabel: 'Clear ' + historyStateCountLabel(commandCount) + ' from history',
    label: 'Clear',
    tooltip: 'Clear history (' + stats.undoCount.toString() + ' undo, ' + stats.redoCount.toString() + ' redo)',
  };
}

export function allHistoryEntries(history: HistoryState): Command[] {
  return [...history.undoStack, ...history.redoStack.slice().reverse()];
}

export function currentHistoryIndex(history: HistoryState): number {
  return history.undoStack.length - 1;
}

export function historyEntryPhase(entryIndex: number, activeIndex: number): HistoryEntryPhase {
  if (entryIndex < activeIndex) {
    return 'past';
  }

  if (entryIndex > activeIndex) {
    return 'future';
  }

  return 'current';
}

export function historyEntryActionLabel(entryIndex: number, activeIndex: number): string {
  const phase = historyEntryPhase(entryIndex, activeIndex);

  if (phase === 'past') {
    return 'Undo to this state';
  }

  if (phase === 'future') {
    return 'Redo to this state';
  }

  return 'Current state';
}

export function historyTimelineStats(history: HistoryState): HistoryTimelineStats {
  return {
    undoCount: history.undoStack.length,
    redoCount: history.redoStack.length,
    totalCommandCount: history.undoStack.length + history.redoStack.length,
    retainedMemoryBytes: estimateRetainedMemory(history.undoStack, history.redoStack),
    maxDepth: history.maxDepth,
    maxMemoryBytes: history.maxMemoryBytes,
  };
}

export function historyIconForCommand(command: Command | null): HistoryIcon {
  if (!command) {
    return 'file';
  }

  if (command.icon) {
    return command.icon;
  }

  const label = command.label.toLowerCase();

  if (labelHasAny(label, MASK_LABEL_TERMS)) {
    return 'mask';
  }

  if (labelHasAny(label, PAINT_LABEL_TERMS)) {
    return 'brush';
  }

  if (labelHasAny(label, ADJUSTMENT_LABEL_TERMS)) {
    return 'adjustment';
  }

  if (labelHasAny(label, TRANSFORM_LABEL_TERMS)) {
    return 'transform';
  }

  if (labelHasAny(label, SELECTION_LABEL_TERMS)) {
    return 'selection';
  }

  if (labelHasAny(label, FILE_LABEL_TERMS)) {
    return 'file';
  }

  if (labelHasAny(label, FILL_LABEL_TERMS)) {
    return 'fill';
  }

  if (labelHasAny(label, LAYER_LABEL_TERMS)) {
    return 'layer';
  }

  return 'generic';
}

export function historyTimelineEntries(history: HistoryState): HistoryTimelineEntry[] {
  return [
    { command: null, index: -1, label: HISTORY_BASELINE_LABEL },
    ...allHistoryEntries(history).map((command, index) => ({ command, index, label: command.label })),
  ];
}

export function filterHistoryTimelineEntries(
  entries: readonly HistoryTimelineEntry[],
  query: string,
  kind: HistoryIcon | null = null,
): HistoryTimelineEntry[] {
  const normalizedQuery = query.trim().toLowerCase();
  const kindFilteredEntries = kind
    ? entries.filter((entry) => historyIconForCommand(entry.command) === kind)
    : entries;

  if (!normalizedQuery) {
    return [...kindFilteredEntries];
  }

  return kindFilteredEntries.filter((entry) => {
    const icon = historyIconForCommand(entry.command);
    const searchText = entry.label + ' ' + icon + ' ' + HISTORY_ICON_SEARCH_TERMS[icon];
    return searchText.toLowerCase().includes(normalizedQuery);
  });
}

export function historyKindFilterCount(entries: readonly HistoryTimelineEntry[], kind: HistoryIcon): number {
  return entries.filter((entry) => historyIconForCommand(entry.command) === kind).length;
}

export function historyPanelEmptyState({
  filtering,
  hasDocument,
  query = '',
}: {
  filtering: boolean;
  hasDocument: boolean;
  query?: string;
}): HistoryPanelEmptyState | null {
  if (!hasDocument) {
    return {
      body: 'Open or create a document, then edits will appear as undoable states.',
      kind: 'no-document',
      title: 'No document',
    };
  }

  if (filtering) {
    const trimmedQuery = query.trim();

    return {
      // AGENTS.md: curly quotes for every quoted name AND every echoed query.
      // This is the echoed-query case the rule names explicitly.
      body: trimmedQuery
        ? 'No history states match “' + trimmedQuery + '”. Clear search to return to the full timeline.'
        : 'Clear the history filters to return to the full timeline.',
      kind: 'clear-search',
      title: 'No matching history',
    };
  }

  return null;
}

export function historyPanelSearchMeta(hasDocument: boolean, timelineEntryCount: number): HistoryPanelSearchMeta {
  if (!hasDocument) {
    return {
      ariaLabel: 'Open or create a document to search history',
      tooltip: 'Open or create a document to search history',
    };
  }

  if (timelineEntryCount <= 1) {
    return {
      ariaLabel: 'Make an edit to build searchable history',
      tooltip: 'Make an edit to build searchable history',
    };
  }

  return {
    ariaLabel: 'Search history',
    tooltip: 'Search undo and redo history states by label or kind',
  };
}

/** Best-effort cleanup for commands that have already been detached. */
export function disposeHistoryCommands(commands: readonly Command[]): void {
  const errors: unknown[] = [];

  for (const command of commands) {
    try {
      command.dispose?.();
    } catch (error) {
      // Session cleanup must make a best effort to release every snapshot even
      // when one WebGL/resource disposer is already failing.
      errors.push(error);
    }
  }

  if (errors.length > 0) {
    throw new CleanupAggregateError(errors, 'Could not dispose every history resource.');
  }
}

function labelHasAny(label: string, terms: readonly string[]): boolean {
  return terms.some((term) => label.includes(term));
}

function trimUndoStack(commands: Command[], maxDepth: number, maxMemoryBytes: number): HistoryTrimResult {
  let trimmed = commands;
  const retiredCommands: Command[] = [];

  if (trimmed.length > maxDepth) {
    const dropCount = trimmed.length - maxDepth;
    retiredCommands.push(...trimmed.slice(0, dropCount));
    trimmed = trimmed.slice(dropCount);
  }

  let memory = estimateRetainedMemory(trimmed, []);
  // Counted separately from the depth drop above: only memory eviction is news to the user.
  let evictedForMemory = 0;

  // Evict oldest entries for memory pressure, but never the most-recent command: the edit has already
  // been applied (do() runs before pushCommand), so dropping the newest entry would leave the user's
  // pixels changed with no way to undo. GIMP keeps at least one entry; we let the budget temporarily
  // exceed for a single oversized edit and signal the store so it can warn instead of silently evicting.
  while (trimmed.length > 1 && memory > maxMemoryBytes) {
    const dropped = trimmed[0];
    trimmed = trimmed.slice(1);
    memory = estimateRetainedMemory(trimmed, []);
    if (dropped) {
      retiredCommands.push(dropped);
      evictedForMemory += 1;
    }
  }

  return { commands: trimmed, retiredCommands, evictedForMemory, keptOversizedEntry: trimmed.length > 0 && memory > maxMemoryBytes };
}

function uniqueDetachedCommands(candidates: readonly (Command | undefined)[], retained: ReadonlySet<Command>): Command[] {
  const seen = new Set<Command>();
  const detached: Command[] = [];

  for (const command of candidates) {
    if (command && !retained.has(command) && !seen.has(command)) {
      seen.add(command);
      detached.push(command);
    }
  }

  return detached;
}

function estimateStackMemory(commands: readonly Command[]): number {
  let total = 0;
  for (const command of commands) {
    const memoryBytes = commandMemoryBytes(command);
    if (memoryBytes === Number.MAX_SAFE_INTEGER || total > Number.MAX_SAFE_INTEGER - memoryBytes) {
      return Number.MAX_SAFE_INTEGER;
    }
    total += memoryBytes;
  }
  return total;
}

/** Invalid producer costs must never lower a retained-memory budget. */
function commandMemoryBytes(command: Command): number {
  try {
    const bytes = command.memoryBytes ?? 0;
    return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : Number.MAX_SAFE_INTEGER;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

export function estimateRetainedMemory(undoStack: readonly Command[], redoStack: readonly Command[]): number {
  const undoTotal = estimateStackMemory(undoStack);
  const redoTotal = estimateStackMemory(redoStack);
  let total = undoTotal === Number.MAX_SAFE_INTEGER
    || redoTotal === Number.MAX_SAFE_INTEGER
    || undoTotal > Number.MAX_SAFE_INTEGER - redoTotal
    ? Number.MAX_SAFE_INTEGER
    : undoTotal + redoTotal;
  const retained = new Map<ArrayBufferLike, number>();
  for (const command of [...undoStack, ...redoStack]) {
    for (const descriptor of [...(command.retainedSelectionBuffers ?? []), ...(command.retainedSavedSelectionBuffers ?? [])]) {
      const current = retained.get(descriptor.buffer) ?? 0;
      const claimed = Number.isSafeInteger(descriptor.byteLength) && descriptor.byteLength >= 0
        ? descriptor.byteLength
        : Number.MAX_SAFE_INTEGER;
      retained.set(descriptor.buffer, Math.max(current, claimed));
    }
  }
  for (const bytes of retained.values()) {
    if (!Number.isSafeInteger(total + bytes)) return Number.MAX_SAFE_INTEGER;
    total += bytes;
  }
  return total;
}

function historyStateCountLabel(count: number): string {
  return count.toString() + ' history ' + (count === 1 ? 'state' : 'states');
}
