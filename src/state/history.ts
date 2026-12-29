import { HISTORY_BASELINE_LABEL } from '@/lib/history/historyBaselineCopy';
import { readDeviceMemoryGb } from '@/lib/platform/deviceMemoryBudget';
export { historyRetainedBufferBytes } from '@/lib/history/historyRetainedBuffers';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

export interface CommandSpillController {
  /** Large structural checkpoints hydrate only for an explicit traversal, never speculative prefetch. */
  readonly prefetch?: boolean;
  /** True when an on-device backing store is available and bytes are still counted in RAM. */
  readonly canSpill: () => boolean;
  /** Current in-RAM byte footprint (`0` once spilling or spilled to disk). */
  readonly residentMemoryBytes: () => number;
  /** True when the in-RAM payload was released and `hydrate()` must resolve before replay. */
  readonly needsHydration: () => boolean;
  /** Writes the payload to OPFS/IndexedDB and releases JS heap arrays once persisted. */
  readonly beginSpill: () => Promise<boolean>;
  /** Reloads the payload from OPFS/IndexedDB into RAM so synchronous replay can run. */
  readonly hydrate: () => Promise<boolean>;
}

export interface CommandBottomEvictionResources {
  /** Resource IDs owned by the pre-command state, freed only when Undo is permanently lost. */
  readonly ids: readonly string[];
  readonly disposeId: (id: string) => void;
}

export interface DisposeHistoryCommandsOptions {
  /**
   * Explicit retirement reason when the caller is not relying on `planPushCommand`,
   * `redoCommand`, or `detachHistory` to classify the command.
   * - `'bottom-eviction'`: also disposes bottom-eviction-only resources.
   * - `'discard'`: suppresses bottom-eviction-only resources (redo discard, rollback).
   */
  readonly retirement?: 'bottom-eviction' | 'discard';
}

export interface Command {
  label: string;
  do: () => void;
  undo: () => void;
  icon?: HistoryIcon;
  memoryBytes?: number;
  /** Optional controller allowing old pixel-tile diffs to spill to OPFS/IndexedDB. */
  spill?: CommandSpillController;
  /**
   * True when this command replaces document dimensions or layer resource topology
   * with an unspillable snapshot, so older commands cannot replay across its eviction.
   */
  structuralSnapshot?: boolean;
  /** Adjustment nodes retired by a command that also replaced document pixels. */
  rasterizedAdjustments?: readonly AdjustmentNode[];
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
   * Optional resource IDs disposed only when this command is evicted from the undo
   * stack (depth/memory trim or clearing applied history), never when an undone
   * command is discarded from the redo branch or rolled back.
   */
  bottomEvictionResources?: CommandBottomEvictionResources;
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
  'ask:',
  'dehaze',
  'invert',
  'posterize',
  'solarize',
  'sepia',
  'threshold',
  'hue',
  'desaturate',
  'retinex',
  'even out light',
  'lighting',
  'equalize',
  'denoise',
  'smooth out noise',
  'canny',
  'thin outlines',
  'crosshatch',
  'stipple',
  'pen dots',
  'low poly',
  'pixel art',
  'median',
  'specks',
  'normal map',
  'superpixel',
  'mosaic',
  'quantize',
  'reduce colors',
  'fewer colors',
  'pixel sort',
  'kuwahara',
  'diffusion',
  'edge-preserving',
  'smooth, keep edges',
  '3d lut',
  'lut file',
  'filter',
  'tone',
  'spread',
  'edge detect',
  'twirl',
  'ripple',
  'waves',
  'pinch',
  'lens',
  'polar coordinates',
  'chromatic aberration',
  'film grain',
  'kaleidoscope',
  'tilt-shift',
  'smooth skin',
  'scanlines',
  'high pass',
  'clouds',
  'glitch',
] as const;

const FILL_LABEL_TERMS = ['fill', 'bucket', 'gradient'] as const;
const FILE_LABEL_TERMS = ['open', 'save', 'export', 'import', 'place', 'paste', 'clipboard', 'project', 'sample'] as const;
const LAYER_LABEL_TERMS = ['layer', 'group', 'blend mode', 'text', 'flatten', 'merge', 'stamp', 'smart object', 'rasterize', 'clipping', 'blend if'] as const;
const MASK_LABEL_TERMS = ['mask'] as const;
// 'blur stroke' / 'sharpen stroke' (Blur/Sharpen tool) and 'delete selected pixels' (a pixel erase) must win
// over the bare 'blur', 'sharpen' and 'select' terms of the later adjustment and selection families.
const PAINT_LABEL_TERMS = [
  'clean specks',
  'red-eye',
  'cut pixels',
  'brush',
  'pencil',
  'paint',
  'erase',
  'eraser',
  'clone',
  'dodge',
  'burn',
  'sponge',
  'smudge',
  'liquify',
  'heal',
  'healing',
  'blur stroke',
  'sharpen stroke',
  'delete selected pixels',
] as const;
// Filter → Make It Art → Brush Painting (and older Painterly) is a filter; PAINT's bare 'brush'/'paint' would otherwise claim it.
// Adjustments whose own names hold an earlier family's word ('brush', 'paint', 'mask', 'select').
const NAMED_ADJUSTMENT_LABEL = /^(?:painterly|brush painting)\b|\b(?:oil paint|unsharp mask|selective color)\b/;
// The letters selected inside a text edit, not a photo selection.
const SELECTED_TEXT_LABEL = /\bselected text\b/;
// Checked before ADJUSTMENT ('invert') and TRANSFORM ('move', 'transform'), which would otherwise claim them.
const SELECTION_EDIT_LABEL = /\b(?:move|transform|invert) selection\b/;
const SELECTION_LABEL_TERMS = ['selection', 'select', 'feather', 'grow', 'shrink', 'border', 'deselect', 'marquee', 'lasso', 'wand', 'subject', 'sky'] as const;
const TRANSFORM_LABEL_TERMS = [
  'transform',
  'move',
  'rotate',
  'crop',
  'resize',
  'scale',
  'upscale',
  'flip',
  'canvas size',
  'image size',
  'align layer',
  'center layer',
  'fit layer',
  'fill layer',
  'nudge',
  'snap layer',
] as const;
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
   * excluded: the step ceiling is designed and predictable, and a toast would fire on every step past
   * it. The History panel says it under the timeline instead (`historyStepLimitNote`).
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
  /** Subset of `retiredCommands` evicted from the undo stack (depth/memory trim). */
  evictedCommands: readonly Command[];
  /** Commands selected to spill their pixel tiles to OPFS/IndexedDB after publish. */
  spilledCommands: readonly Command[];
  trimSignal: HistoryTrimSignal | null;
}

interface HistoryTrimResult {
  commands: Command[];
  retiredCommands: Command[];
  spilledCommands: Command[];
  evictedForMemory: number;
  keptOversizedEntry: boolean;
  trimmedFront: boolean;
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

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const MIN_HISTORY_MEMORY_BUDGET_BYTES = 256 * MIB;
const FALLBACK_HISTORY_MEMORY_BUDGET_BYTES = 1 * GIB;
const MAX_HISTORY_MEMORY_BUDGET_BYTES = 4 * GIB;
const HOT_RESIDENT_SPILLABLE_BYTES = 256 * MIB;
const HOT_RESIDENT_SPILLABLE_COMMANDS = 16;
const CHEAP_METADATA_MAX_BYTES = 64 * 1024;

export const DEFAULT_MAX_HISTORY_DEPTH = 2000;

export interface HistoryMemoryDeviceSignals {
  readonly deviceMemoryGb?: number | null;
  readonly jsHeapSizeLimitBytes?: number | null;
  readonly usedJsHeapSizeBytes?: number | null;
}

/**
 * Sizes the in-memory undo budget from device RAM and live JS heap headroom
 * instead of a fixed 512 MiB constant. Chromium caps `navigator.deviceMemory`
 * at 8 even on 32-64 GB machines, so when `deviceMemory >= 8` (or is omitted)
 * and V8 exposes a larger 64-bit heap ceiling, 75% of live heap headroom lifts
 * desktop machines into the multi-GB range while clamping down under pressure.
 */
export function resolveDeviceHistoryMemoryBudgetBytes(signals?: HistoryMemoryDeviceSignals): number {
  // The device reading: a desktop shell's real RAM, else `navigator.deviceMemory` as before.
  const rawDeviceGb = signals && 'deviceMemoryGb' in signals
    ? signals.deviceMemoryGb
    : readDeviceMemoryGb();
  const deviceMemoryGb = typeof rawDeviceGb === 'number' && Number.isFinite(rawDeviceGb) && rawDeviceGb > 0
    ? rawDeviceGb
    : null;

  const ambientPerfMemory = (
    globalThis.performance as { memory?: { jsHeapSizeLimit?: unknown; usedJSHeapSize?: unknown } } | undefined
  )?.memory;
  const rawHeapLimit = signals && 'jsHeapSizeLimitBytes' in signals
    ? signals.jsHeapSizeLimitBytes
    : ambientPerfMemory?.jsHeapSizeLimit;
  const rawUsedHeap = signals && 'usedJsHeapSizeBytes' in signals
    ? signals.usedJsHeapSizeBytes
    : ambientPerfMemory?.usedJSHeapSize;

  const heapLimit = typeof rawHeapLimit === 'number' && Number.isFinite(rawHeapLimit) && rawHeapLimit > 0
    ? rawHeapLimit
    : null;
  const usedHeap = typeof rawUsedHeap === 'number' && Number.isFinite(rawUsedHeap) && rawUsedHeap >= 0
    ? rawUsedHeap
    : 0;
  const heapHeadroom = heapLimit !== null ? Math.max(0, heapLimit - usedHeap) : null;
  const headroomAllowance = heapHeadroom !== null ? Math.floor(heapHeadroom * 0.75) : null;

  let targetBytes: number;
  if (deviceMemoryGb !== null) {
    const deviceScaled = Math.round(deviceMemoryGb * 256 * MIB);
    if (deviceMemoryGb >= 8 && headroomAllowance !== null && headroomAllowance > deviceScaled) {
      targetBytes = headroomAllowance;
    } else {
      targetBytes = deviceScaled;
    }
  } else if (headroomAllowance !== null) {
    targetBytes = headroomAllowance;
  } else {
    targetBytes = FALLBACK_HISTORY_MEMORY_BUDGET_BYTES;
  }

  if (headroomAllowance !== null && targetBytes > headroomAllowance) {
    targetBytes = headroomAllowance;
  }

  return Math.max(
    MIN_HISTORY_MEMORY_BUDGET_BYTES,
    Math.min(MAX_HISTORY_MEMORY_BUDGET_BYTES, targetBytes),
  );
}

class CleanupAggregateError extends Error {
  readonly errors: readonly unknown[];

  constructor(errors: readonly unknown[], message: string) {
    super(message);
    this.name = 'AggregateError';
    this.errors = errors;
  }
}

const historyBaselineTokens = new WeakMap<HistoryState, string>();
// The oldest retained command also carries the token, so a store-side copy of a
// timeline (`{ ...history, redoStack }`) that keeps its oldest step keeps its baseline.
const baselineTokensByOldestCommand = new WeakMap<Command, string>();
let historyBaselineTokenSequence = 0;

function oldestTimelineCommand(history: HistoryState): Command | undefined {
  return history.undoStack[0] ?? history.redoStack.at(-1);
}

function setHistoryBaselineToken(history: HistoryState, token: string): string {
  historyBaselineTokens.set(history, token);
  const oldest = oldestTimelineCommand(history);
  if (oldest) {
    baselineTokensByOldestCommand.set(oldest, token);
  }
  return token;
}

function mintHistoryBaselineToken(history: HistoryState): string {
  historyBaselineTokenSequence += 1;
  return setHistoryBaselineToken(history, 'history-baseline-' + historyBaselineTokenSequence.toString(36));
}

function carryHistoryBaselineToken(previous: HistoryState, next: HistoryState): void {
  setHistoryBaselineToken(next, historyBaselineToken(previous));
}

/** Stable identity for the earliest retained state (-1); regenerated on create, clear, front trim, or memory eviction. */
export function historyBaselineToken(history: HistoryState): string {
  const existing = historyBaselineTokens.get(history);
  if (existing) {
    return existing;
  }
  const oldest = oldestTimelineCommand(history);
  const inherited = oldest ? baselineTokensByOldestCommand.get(oldest) : undefined;
  return inherited ? setHistoryBaselineToken(history, inherited) : mintHistoryBaselineToken(history);
}

export function createHistoryState(
  maxDepth = DEFAULT_MAX_HISTORY_DEPTH,
  maxMemoryBytes = resolveDeviceHistoryMemoryBudgetBytes(),
): HistoryState {
  const history: HistoryState = {
    undoStack: [],
    redoStack: [],
    maxDepth,
    maxMemoryBytes,
    estimatedMemoryBytes: 0,
  };
  mintHistoryBaselineToken(history);
  return history;
}

/** Starts asynchronous OPFS/IndexedDB persistence for commands chosen to spill. */
export function initiateHistorySpills(commands: readonly Command[] | undefined): void {
  if (!commands || commands.length === 0) {
    return;
  }
  for (const command of commands) {
    void command.spill?.beginSpill();
  }
}

/** Prefetches spilled commands near the Undo/Redo cursor back into RAM. */
export function warmHistoryNearCursor(history: HistoryState, windowSize = 8): void {
  for (const stack of [history.undoStack, history.redoStack]) {
    const start = Math.max(0, stack.length - windowSize);
    for (let index = stack.length - 1; index >= start; index -= 1) {
      const command = stack[index];
      if (command?.spill?.prefetch !== false && command?.spill?.needsHydration()) {
        void command.spill.hydrate();
      }
    }
  }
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

  initiateHistorySpills(plan.spilledCommands);
  // Compatibility wrapper for callers outside the store. Store-backed edits
  // use planPushCommand and publish before they dispose retired commands.
  disposeHistoryCommands(plan.retiredCommands);
  return plan.history;
}

/** Computes a push transition without invoking disposers or callbacks. */
export function planPushCommand(history: HistoryState, command: Command): HistoryPushPlan {
  stampHistoryCommand(command, Date.now());
  const coalescing =
    command.coalesceKey && history.undoStack[history.undoStack.length - 1]?.coalesceKey === command.coalesceKey;
  const superseded = coalescing ? history.undoStack[history.undoStack.length - 1] : undefined;

  const mergedUndoStack = coalescing
    ? [...history.undoStack.slice(0, -1), command]
    : [...history.undoStack, command];
  const {
    commands: undoStack,
    retiredCommands: trimmedCommands,
    spilledCommands,
    evictedForMemory,
    keptOversizedEntry,
    trimmedFront,
  } = trimUndoStack(
    mergedUndoStack,
    history.maxDepth,
    history.maxMemoryBytes,
    [],
  );
  const plannedSpills = new Set<Command>(spilledCommands);

  const nextHistory: HistoryState = {
    ...history,
    undoStack,
    redoStack: [],
    estimatedMemoryBytes: estimateRetainedMemory(undoStack, [], plannedSpills),
  };
  const transition: PlannedSinglePush = {
    beforeUndoStack: history.undoStack.map((step) => new WeakRef(step)),
    command,
    afterUndoStack: [...undoStack],
    coalesced: Boolean(coalescing),
    maxDepth: history.maxDepth,
    maxMemoryBytes: history.maxMemoryBytes,
  };
  plannedPushTransitions.set(nextHistory, transition);
  plannedPushStacks.set(undoStack, transition);
  if (trimmedFront) {
    mintHistoryBaselineToken(nextHistory);
  } else {
    carryHistoryBaselineToken(history, nextHistory);
  }

  // A malformed external caller can reuse command identities. Never dispose a
  // command that remains reachable in the planned next timeline.
  const retained = new Set<Command>([...nextHistory.undoStack, ...nextHistory.redoStack]);
  const redoSet = new Set<Command>(history.redoStack);
  const retiredCommands = uniqueDetachedCommands(
    [superseded, ...history.redoStack, ...trimmedCommands],
    retained,
  );
  const evictedCommands = uniqueDetachedCommands(
    bottomPrefixOf(mergedUndoStack, undoStack, trimmedCommands)
      .filter((entry) => entry !== superseded && !redoSet.has(entry)),
    retained,
  );

  // Track retirement classification so post-publish cleanup via
  // `disposeHistoryCommands` distinguishes undo-stack eviction from
  // redo-branch discard and coalescing without changing callers.
  commandCurrentlyUndone.delete(command);
  commandEligibleForBottomEviction.delete(command);
  if (superseded) {
    commandEligibleForBottomEviction.delete(superseded);
  }
  for (const entry of retained) {
    commandEligibleForBottomEviction.delete(entry);
  }
  for (const entry of history.redoStack) {
    commandCurrentlyUndone.add(entry);
    commandEligibleForBottomEviction.delete(entry);
  }
  for (const entry of retiredCommands) {
    commandEligibleForBottomEviction.delete(entry);
  }
  for (const entry of evictedCommands) {
    if (!commandCurrentlyUndone.has(entry)) {
      commandEligibleForBottomEviction.add(entry);
    }
  }

  return {
    history: nextHistory,
    retiredCommands,
    evictedCommands,
    spilledCommands: spilledCommands.filter((entry) => retained.has(entry)),
    trimSignal: keptOversizedEntry || evictedForMemory > 0 ? { evictedForMemory, keptOversizedEntry } : null,
  };
}

interface PlannedSinglePush {
  /** Weak: a heavy step this push dropped for room must not stay in memory through its proof. */
  readonly beforeUndoStack: readonly WeakRef<Command>[];
  readonly command: Command;
  readonly afterUndoStack: readonly Command[];
  readonly coalesced: boolean;
  readonly maxDepth: number;
  readonly maxMemoryBytes: number;
}

const plannedPushTransitions = new WeakMap<HistoryState, PlannedSinglePush>();
const plannedPushStacks = new WeakMap<readonly Command[], PlannedSinglePush>();

function sameCommandSequence(left: readonly Command[], right: readonly Command[]): boolean {
  return left.length === right.length && left.every((command, index) => command === right[index]);
}

/**
 * Returns the retained steps below `expectedCommand` when `after` is one non-coalescing push of
 * `expectedCommand` onto `before` (matching what `planPushCommand` kept, including middle memory
 * evictions), or `null` otherwise. Pure: reads recorded push transitions or runs `trimUndoStack`
 * without mutating retirement state or timestamps.
 */
export function retainedUndoStackAfterSinglePush(
  before: HistoryState,
  after: HistoryState,
  expectedCommand: Command,
): readonly Command[] | null {
  if (
    after.undoStack.length < 1
    || after.redoStack.length !== 0
    || after.undoStack[after.undoStack.length - 1] !== expectedCommand
    || after.maxDepth !== before.maxDepth
    || after.maxMemoryBytes !== before.maxMemoryBytes
    || before.undoStack.includes(expectedCommand)
    || before.redoStack.includes(expectedCommand)
  ) {
    return null;
  }
  const previousTop = before.undoStack[before.undoStack.length - 1];
  if (expectedCommand.coalesceKey !== undefined && previousTop?.coalesceKey === expectedCommand.coalesceKey) {
    return null;
  }
  const recorded = plannedPushTransitions.get(after) ?? plannedPushStacks.get(after.undoStack);
  if (recorded) {
    if (
      recorded.coalesced
      || recorded.command !== expectedCommand
      || recorded.maxDepth !== before.maxDepth
      || recorded.maxMemoryBytes !== before.maxMemoryBytes
      || recorded.beforeUndoStack.length !== before.undoStack.length
      || !recorded.beforeUndoStack.every((step, index) => step.deref() === before.undoStack[index])
      || !sameCommandSequence(recorded.afterUndoStack, after.undoStack)
    ) {
      return null;
    }
    return after.undoStack.slice(0, -1);
  }
  const expected = trimUndoStack(
    [...before.undoStack, expectedCommand],
    before.maxDepth,
    before.maxMemoryBytes,
    [],
  ).commands;
  return sameCommandSequence(expected, after.undoStack) ? after.undoStack.slice(0, -1) : null;
}

const commandUndoObservers = new WeakMap<Command, () => void>();
const registeredBottomEvictionResources = new WeakMap<Command, CommandBottomEvictionResources[]>();
// Last-transition undo flag so detaching a stale public undo stack after
// undoing every step (such as variant rollback) never treats undone commands
// as applied bottom evictions.
const commandCurrentlyUndone = new WeakSet<Command>();
const commandEligibleForBottomEviction = new WeakSet<Command>();
const commandBottomEvicted = new WeakSet<Command>();
const commandBottomEvictionSettled = new WeakSet<Command>();

/**
 * Registers resource IDs to dispose only when `command` leaves the undo stack
 * permanently (depth/memory eviction or clearing applied history), never when
 * an undone command is discarded from the redo stack or rolled back.
 */
export function registerCommandBottomEvictionResources(
  command: Command,
  ids: readonly string[],
  disposeId: (id: string) => void,
): void {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) {
    return;
  }
  if (commandBottomEvicted.has(command)) {
    const errors: unknown[] = [];
    disposeBottomEvictionEntries([{ ids: uniqueIds, disposeId }], errors);
    if (errors.length > 0) {
      throw new CleanupAggregateError(errors, 'Could not dispose every history resource.');
    }
    return;
  }
  if (commandBottomEvictionSettled.has(command)) {
    return;
  }
  const existing = registeredBottomEvictionResources.get(command);
  if (existing) {
    existing.push({ ids: uniqueIds, disposeId });
  } else {
    registeredBottomEvictionResources.set(command, [{ ids: uniqueIds, disposeId }]);
  }
}

const copiesFreedBy = new WeakMap<() => void, readonly string[]>();

/** Names the copies of pixels that a step's `dispose` frees. Without the names {@link copiesOfStep} cannot tell which steps are the newest. */
export function withFreedCopies(dispose: () => void, ids: readonly string[]): () => void {
  copiesFreedBy.set(dispose, ids);
  return dispose;
}

/** The copies of pixels, and the layers taken off the photo, that this step is known to keep. */
export function copiesOfStep(command: Command): readonly string[] {
  return [
    ...(command.dispose && copiesFreedBy.get(command.dispose)) ?? [],
    ...command.bottomEvictionResources?.ids ?? [],
    ...(registeredBottomEvictionResources.get(command) ?? []).flatMap(({ ids }) => ids),
  ];
}

/** Records an observer for the first successful Undo of this exact command. */
export function observeHistoryCommandUndo(command: Command, onUndo: () => void): void {
  commandUndoObservers.set(command, onUndo);
}

export function notifyHistoryCommandUndone(command: Command): void {
  const onUndo = commandUndoObservers.get(command);
  commandUndoObservers.delete(command);
  try { onUndo?.(); } catch { /* Local feedback must not affect the published Undo. */ }
}

export function undoCommand(history: HistoryState): { history: HistoryState; command: Command | null } {
  const command = history.undoStack[history.undoStack.length - 1] ?? null;

  if (!command) {
    return { history, command };
  }

  const undoStack = history.undoStack.slice(0, -1);
  const redoStack = [...history.redoStack, command];
  commandCurrentlyUndone.add(command);
  commandEligibleForBottomEviction.delete(command);

  const nextHistory: HistoryState = {
    ...history,
    undoStack,
    redoStack,
    estimatedMemoryBytes: estimateRetainedMemory(undoStack, redoStack),
  };
  carryHistoryBaselineToken(history, nextHistory);

  return {
    command,
    history: nextHistory,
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
  evictedCommands: readonly Command[];
  spilledCommands: readonly Command[];
  trimSignal: HistoryTrimSignal | null;
} {
  const command = history.redoStack[history.redoStack.length - 1] ?? null;

  if (!command) {
    return { history, command, retiredCommands: [], evictedCommands: [], spilledCommands: [], trimSignal: null };
  }

  const redoStack = history.redoStack.slice(0, -1);
  const {
    commands: undoStack,
    retiredCommands: trimmedCommands,
    spilledCommands,
    evictedForMemory,
    keptOversizedEntry,
    trimmedFront,
  } = trimUndoStack(
    [...history.undoStack, command],
    history.maxDepth,
    history.maxMemoryBytes,
    redoStack,
  );
  const plannedSpills = new Set<Command>(spilledCommands);
  // Never hand back a command that is still reachable in the new timeline:
  // a malformed external caller can reuse command identities.
  const retained = new Set<Command>([...undoStack, ...redoStack]);
  const retiredCommands = uniqueDetachedCommands(trimmedCommands, retained);
  const evictedCommands = uniqueDetachedCommands(
    bottomPrefixOf([...history.undoStack, command], undoStack, trimmedCommands),
    retained,
  );
  commandCurrentlyUndone.delete(command);
  commandEligibleForBottomEviction.delete(command);
  for (const entry of retained) {
    commandEligibleForBottomEviction.delete(entry);
  }
  for (const entry of retiredCommands) {
    commandEligibleForBottomEviction.delete(entry);
  }
  for (const entry of evictedCommands) {
    if (!commandCurrentlyUndone.has(entry)) {
      commandEligibleForBottomEviction.add(entry);
    }
  }
  const nextHistory: HistoryState = {
    ...history,
    undoStack,
    redoStack,
    estimatedMemoryBytes: estimateRetainedMemory(undoStack, redoStack, plannedSpills),
  };
  if (trimmedFront) {
    mintHistoryBaselineToken(nextHistory);
  } else {
    carryHistoryBaselineToken(history, nextHistory);
  }

  return {
    command,
    history: nextHistory,
    retiredCommands,
    evictedCommands,
    spilledCommands: spilledCommands.filter((entry) => retained.has(entry)),
    trimSignal: keptOversizedEntry || evictedForMemory > 0 ? { evictedForMemory, keptOversizedEntry } : null,
  };
}

/**
 * The timeline without its oldest `undoSteps` and its furthest `undoneSteps`, and the steps to release once it is
 * published. Every step that stays still leads to the photo it led to before.
 */
export function detachOldestSteps(history: HistoryState, undoSteps: number, undoneSteps: number): {
  history: HistoryState; retiredCommands: readonly Command[];
} {
  const undoStack = history.undoStack.slice(undoSteps);
  const redoStack = history.redoStack.slice(undoneSteps);
  const retained = new Set<Command>([...undoStack, ...redoStack]);
  const evicted = uniqueDetachedCommands(history.undoStack.slice(0, undoSteps), retained);
  const discarded = uniqueDetachedCommands(history.redoStack.slice(0, undoneSteps), retained);
  for (const entry of evicted) commandEligibleForBottomEviction.add(entry);
  for (const entry of discarded) {
    commandCurrentlyUndone.add(entry);
    commandEligibleForBottomEviction.delete(entry);
  }
  const next: HistoryState = { ...history, undoStack, redoStack, estimatedMemoryBytes: estimateRetainedMemory(undoStack, redoStack) };
  if (undoSteps > 0) mintHistoryBaselineToken(next);
  else carryHistoryBaselineToken(history, next);
  return { history: next, retiredCommands: [...evicted, ...discarded] };
}

export function clearHistory(history: HistoryState): HistoryState {
  const cleared = detachHistory(history);
  disposeHistoryResources(history);
  return cleared;
}

/** Returns a detached empty timeline without touching command resources. */
export function detachHistory(history: HistoryState): HistoryState {
  const redoSet = new Set<Command>(history.redoStack);
  for (const entry of history.redoStack) {
    commandCurrentlyUndone.add(entry);
    commandEligibleForBottomEviction.delete(entry);
  }
  for (const entry of history.undoStack) {
    if (redoSet.has(entry) || commandCurrentlyUndone.has(entry)) {
      commandEligibleForBottomEviction.delete(entry);
    } else {
      commandEligibleForBottomEviction.add(entry);
    }
  }
  const detached: HistoryState = {
    ...history,
    undoStack: [],
    redoStack: [],
    estimatedMemoryBytes: 0,
  };
  mintHistoryBaselineToken(detached);
  return detached;
}

/** Best-effort resource cleanup for a previously detached timeline. */
export function disposeHistoryResources(history: HistoryState): void {
  const redoSet = new Set<Command>(history.redoStack);
  for (const entry of history.redoStack) {
    commandCurrentlyUndone.add(entry);
    commandEligibleForBottomEviction.delete(entry);
  }
  for (const entry of history.undoStack) {
    if (redoSet.has(entry) || commandCurrentlyUndone.has(entry)) {
      commandEligibleForBottomEviction.delete(entry);
    } else {
      commandEligibleForBottomEviction.add(entry);
    }
  }
  const errors: unknown[] = [];
  try {
    disposeHistoryCommands(history.undoStack);
  } catch (error) {
    errors.push(error);
  }
  try {
    disposeHistoryCommands(history.redoStack, { retirement: 'discard' });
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

/**
 * When each command was first pushed (or first seen by History if constructed outside `planPushCommand`).
 * Keyed weakly so a trimmed or cleared command takes its stamp with it.
 */
export const historyCommandSeenAt = new WeakMap<Command, number>();

/** Idempotent: a command keeps the first timestamp it was given. */
export function stampHistoryCommand(command: Command, now: number): boolean {
  if (historyCommandSeenAt.has(command)) return false;
  historyCommandSeenAt.set(command, now);
  return true;
}

/** Idempotent: each command keeps the first timestamp it was given. */
export function stampHistoryCommands(entries: readonly { command: Command | null }[], now: number): boolean {
  let stamped = false;
  for (const entry of entries) {
    if (entry.command && stampHistoryCommand(entry.command, now)) {
      stamped = true;
    }
  }
  return stamped;
}

/** A command's full name where its label is a short form (a long Ask Keep), shown as the History row's tooltip. */
const commandTitles = new WeakMap<Command, string>();

export function setHistoryCommandTitle(command: Command, title: string): void {
  commandTitles.set(command, title);
}

export function historyCommandTitle(command: Command): string | undefined {
  return commandTitles.get(command);
}

export function historyIconForCommand(command: Command | null): HistoryIcon {
  if (!command) {
    return 'file';
  }

  if (command.icon) {
    return command.icon;
  }

  const label = command.label.toLowerCase();

  if (NAMED_ADJUSTMENT_LABEL.test(label)) {
    return 'adjustment';
  }

  if (labelHasAny(label, MASK_LABEL_TERMS)) {
    return 'mask';
  }

  if (SELECTED_TEXT_LABEL.test(label)) {
    return 'layer';
  }

  if (labelHasAny(label, PAINT_LABEL_TERMS)) {
    return 'brush';
  }

  if (SELECTION_EDIT_LABEL.test(label)) {
    return 'selection';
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

/**
 * Trimmed commands older than every kept undo step. Memory trim can drop a heavy
 * step from the middle; older kept steps can still undo to its pre-command
 * state, so only this prefix may free bottom-eviction resources.
 */
function bottomPrefixOf(
  before: readonly Command[],
  kept: readonly Command[],
  trimmed: readonly Command[],
): Command[] {
  const firstKept = kept.length > 0 ? before.indexOf(kept[0]!) : before.length;
  const prefix = new Set<Command>(firstKept < 0 ? [] : before.slice(0, firstKept));
  return trimmed.filter((entry) => prefix.has(entry));
}

function disposeBottomEvictionEntries(
  entries: readonly CommandBottomEvictionResources[],
  errors: unknown[],
): void {
  for (const entry of entries) {
    const seen = new Set<string>();
    for (const id of entry.ids) {
      if (seen.has(id)) {
        continue;
      }
      seen.add(id);
      try {
        entry.disposeId(id);
      } catch (error) {
        errors.push(error);
      }
    }
  }
}

/** Best-effort cleanup for commands that have already been detached. */
export function disposeHistoryCommands(
  commands: readonly Command[],
  options?: DisposeHistoryCommandsOptions,
): void {
  const errors: unknown[] = [];

  for (const command of commands) {
    try {
      command.dispose?.();
    } catch (error) {
      // Session cleanup must make a best effort to release every snapshot even
      // when one WebGL/resource disposer is already failing.
      errors.push(error);
    }

    const shouldDisposeBottomEviction = options?.retirement === 'bottom-eviction'
      ? true
      : options?.retirement === 'discard'
        ? false
        : commandEligibleForBottomEviction.has(command) && !commandCurrentlyUndone.has(command);

    commandEligibleForBottomEviction.delete(command);
    if (!commandBottomEvictionSettled.has(command)) {
      commandBottomEvictionSettled.add(command);
      const registered = registeredBottomEvictionResources.get(command);
      registeredBottomEvictionResources.delete(command);
      if (shouldDisposeBottomEviction) {
        commandBottomEvicted.add(command);
        const entries: CommandBottomEvictionResources[] = [];
        if (command.bottomEvictionResources) {
          entries.push(command.bottomEvictionResources);
        }
        if (registered) {
          entries.push(...registered);
        }
        disposeBottomEvictionEntries(entries, errors);
      }
    }
  }

  if (errors.length > 0) {
    throw new CleanupAggregateError(errors, 'Could not dispose every history resource.');
  }
}

function labelHasAny(label: string, terms: readonly string[]): boolean {
  return terms.some((term) => label.includes(term));
}

function isCheapMetadataCommand(
  command: Command,
  maxMemoryBytes: number,
  plannedSpills?: ReadonlySet<Command>,
): boolean {
  if (command.structuralSnapshot) {
    return false;
  }
  if ((command.retainedSelectionBuffers?.length ?? 0) > 0 || (command.retainedSavedSelectionBuffers?.length ?? 0) > 0) {
    return false;
  }
  const threshold = maxMemoryBytes > 0
    ? Math.min(CHEAP_METADATA_MAX_BYTES, Math.floor(maxMemoryBytes / 32))
    : 0;
  return commandMemoryBytes(command, plannedSpills) <= threshold;
}

function estimateSpillableResidentBytes(
  commands: readonly Command[],
  endExclusive: number,
  plannedSpills: ReadonlySet<Command>,
): number {
  let total = 0;
  for (let index = 0; index < endExclusive; index += 1) {
    const command = commands[index];
    if (!command || plannedSpills.has(command) || !command.spill?.canSpill()) {
      continue;
    }
    const bytes = commandMemoryBytes(command, plannedSpills);
    if (bytes === Number.MAX_SAFE_INTEGER || total > Number.MAX_SAFE_INTEGER - bytes) {
      return Number.MAX_SAFE_INTEGER;
    }
    total += bytes;
  }
  return total;
}

function trimUndoStack(
  commands: Command[],
  maxDepth: number,
  maxMemoryBytes: number,
  redoStack: readonly Command[] = [],
): HistoryTrimResult {
  let trimmed = commands;
  const retiredCommands: Command[] = [];
  const plannedSpills = new Set<Command>();
  let trimmedFront = false;

  if (trimmed.length > maxDepth) {
    const dropCount = trimmed.length - maxDepth;
    retiredCommands.push(...trimmed.slice(0, dropCount));
    trimmed = trimmed.slice(dropCount);
    trimmedFront = true;
  }

  // First, spill older pixel-tile commands beyond the hot cursor window when
  // resident tile bytes grow past the hot resident tile cap, or whenever total
  // retained memory exceeds maxMemoryBytes. Spilling preserves full Undo/Redo
  // without evicting any history state.
  const coldBoundary = Math.max(0, trimmed.length - HOT_RESIDENT_SPILLABLE_COMMANDS);
  const hotTileBudget = maxMemoryBytes > 0
    ? Math.min(HOT_RESIDENT_SPILLABLE_BYTES, Math.floor(maxMemoryBytes / 2))
    : 0;
  if (coldBoundary > 0 && hotTileBudget > 0) {
    let coldResidentBytes = estimateSpillableResidentBytes(trimmed, coldBoundary, plannedSpills);
    for (let index = 0; index < coldBoundary && coldResidentBytes > hotTileBudget; index += 1) {
      const candidate = trimmed[index];
      if (candidate && !plannedSpills.has(candidate) && candidate.spill?.canSpill()) {
        const freed = commandMemoryBytes(candidate, plannedSpills);
        plannedSpills.add(candidate);
        coldResidentBytes = Math.max(0, coldResidentBytes - freed);
      }
    }
  }

  let memory = estimateRetainedMemory(trimmed, redoStack, plannedSpills);
  if (trimmed.length > 1 && memory > maxMemoryBytes) {
    for (let index = 0; index < trimmed.length - 1 && memory > maxMemoryBytes; index += 1) {
      const candidate = trimmed[index];
      if (candidate && !plannedSpills.has(candidate) && candidate.spill?.canSpill()) {
        plannedSpills.add(candidate);
        memory = estimateRetainedMemory(trimmed, redoStack, plannedSpills);
      }
    }
  }

  // Counted separately from the depth drop and tile spilling above: only actual
  // loss of an undo state due to unspillable memory pressure is news to the user.
  let evictedForMemory = 0;

  // Evict oldest heavy pixel snapshots before cheap metadata steps (adjustments,
  // blend modes, layer properties), never dropping the newest command so the
  // just-applied edit always remains undoable.
  while (trimmed.length > 1 && memory > maxMemoryBytes) {
    let victimIndex = -1;
    for (let index = 0; index < trimmed.length - 1; index += 1) {
      const candidate = trimmed[index]!;
      if (isCheapMetadataCommand(candidate, maxMemoryBytes, plannedSpills)) {
        continue;
      }
      // A structural snapshot drops itself and every older step. When that frees no
      // memory (a spilled Crop behind 0-byte edits), skip it instead of losing them.
      if (candidate.structuralSnapshot
        && estimateRetainedMemory(trimmed.slice(index + 1), redoStack, plannedSpills) >= memory) {
        continue;
      }
      victimIndex = index;
      break;
    }

    if (victimIndex === -1) {
      // Only cheap metadata commands remain behind an oversized newest command;
      // evicting 0-byte adjustments would lose user edits without freeing RAM.
      break;
    }

    const victim = trimmed[victimIndex]!;
    if (victim.structuralSnapshot) {
      const droppedSlice = trimmed.slice(0, victimIndex + 1);
      for (const dropped of droppedSlice) {
        plannedSpills.delete(dropped);
        retiredCommands.push(dropped);
      }
      evictedForMemory += droppedSlice.length;
      trimmed = trimmed.slice(victimIndex + 1);
      trimmedFront = true;
    } else {
      // An older tile diff only restores onto its own result, which the victim's
      // pixels now cover for good, so it leaves with the victim. A structural
      // step in between is no shield: it may save only some layers (a
      // non-destructive Crop saves masked adjustment layers, not the photo).
      // Byte counts cannot tell a selection-only step from a zero-byte in-place
      // edit (Flip Layer, Rotate 90), so every victim takes the older diffs.
      const stranded = new Set<Command>([victim]);
      for (let index = victimIndex - 1; index >= 0; index -= 1) {
        const older = trimmed[index]!;
        if (older.spill && !older.structuralSnapshot) {
          stranded.add(older);
        }
      }
      for (const dropped of trimmed) {
        if (stranded.has(dropped)) {
          plannedSpills.delete(dropped);
          retiredCommands.push(dropped);
        }
      }
      evictedForMemory += stranded.size;
      // Any lost step means the earliest state no longer matches the opened document.
      trimmedFront = true;
      trimmed = trimmed.filter((entry) => !stranded.has(entry));
    }
    memory = estimateRetainedMemory(trimmed, redoStack, plannedSpills);
  }

  return {
    commands: trimmed,
    retiredCommands,
    spilledCommands: [...plannedSpills],
    evictedForMemory,
    keptOversizedEntry: trimmed.length > 0 && memory > maxMemoryBytes,
    trimmedFront,
  };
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

function estimateStackMemory(commands: readonly Command[], plannedSpills?: ReadonlySet<Command>): number {
  let total = 0;
  for (const command of commands) {
    const memoryBytes = commandMemoryBytes(command, plannedSpills);
    if (memoryBytes === Number.MAX_SAFE_INTEGER || total > Number.MAX_SAFE_INTEGER - memoryBytes) {
      return Number.MAX_SAFE_INTEGER;
    }
    total += memoryBytes;
  }
  return total;
}

/** Invalid producer costs must never lower a retained-memory budget. */
function commandMemoryBytes(command: Command, plannedSpills?: ReadonlySet<Command>): number {
  if (plannedSpills?.has(command)) {
    return 0;
  }
  try {
    const bytes = command.spill ? command.spill.residentMemoryBytes() : (command.memoryBytes ?? 0);
    return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : Number.MAX_SAFE_INTEGER;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

export function estimateRetainedMemory(
  undoStack: readonly Command[],
  redoStack: readonly Command[],
  plannedSpills?: ReadonlySet<Command>,
): number {
  const undoTotal = estimateStackMemory(undoStack, plannedSpills);
  const redoTotal = estimateStackMemory(redoStack, plannedSpills);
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

