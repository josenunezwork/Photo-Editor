/**
 * After a lost graphics card, takes out of History the steps whose copy of pixels did not come back.
 *
 * Only a step knows which copies it holds, and it says so when it is let go. So steps leave from the far end, one by one,
 * until every lost copy has been given back: the photo and all steps after the last one that needs a lost copy stay.
 * Runs once the new renderer is the live one, because letting go of a step goes through it.
 */
import type { ResourceManagerSnapshot } from '@/engine/ResourceManager';
import { copiesOfStep, disposeHistoryCommands, estimateRetainedMemory, type Command, type HistoryState } from '@/state/history';

export interface LostCopies {
  /** With a photo's id: whether one of them may be that photo's, or is known to be. */
  hasLostCopies(documentId?: string, isKnown?: boolean): boolean;
  forgetLostCopies(): void;
  isLayerResourcePaged(layerId: string): boolean;
  /** What is loaded on the card and not known to belong to another photo, or to the layers a person copied. */
  residentLayerResourceIds(documentId: string): readonly string[];
  dispose(layerId: string): void;
}

interface TabWithHistory {
  readonly id: string;
  readonly session: { readonly document: { readonly id: string; readonly layers: readonly { readonly id: string }[] } | null; readonly history: HistoryState } | null;
}

export interface LostStepsPorts<Tab extends TabWithHistory> {
  readonly tabs: readonly Tab[];
  readonly activeTabId: string;
  /** The open photo's session as the store holds it now; the tab list can lag it. */
  readonly activeSession: NonNullable<Tab['session']>;
  readonly publishActiveSession: (session: NonNullable<Tab['session']>) => void;
  readonly publishTabs: (tabs: Tab[], activeTabId: string) => void;
}

const holdsCopies = (step: Command): boolean => step.dispose !== undefined || step.bottomEvictionResources !== undefined;

function letGo(step: Command, retirement: 'bottom-eviction' | 'discard'): void {
  try { disposeHistoryCommands([step], { retirement }); } catch { /* The step goes either way. */ }
}

/** The copies the steps keep, in the order the steps are reached from now: Undo, then Redo, photo by photo. */
export function copiesNewestFirst(histories: readonly HistoryState[]): string[] {
  return histories.flatMap(({ redoStack, undoStack }) => [...[...undoStack].reverse(), ...[...redoStack].reverse()].flatMap(copiesOfStep));
}

export function withoutLostSteps(history: HistoryState, copies: Pick<LostCopies, 'hasLostCopies'>, documentId?: string): HistoryState {
  const undoStack = [...history.undoStack], redoStack = [...history.redoStack];
  // The first of each stack is the one farthest from now. Redo goes first: it is worth less than Undo.
  while (copies.hasLostCopies(documentId) && redoStack.some(holdsCopies)) letGo(redoStack.shift()!, 'discard');
  while (copies.hasLostCopies(documentId) && undoStack.length > 0) letGo(undoStack.shift()!, 'bottom-eviction');
  if (undoStack.length === history.undoStack.length && redoStack.length === history.redoStack.length) return history;
  return { ...history, undoStack, redoStack, estimatedMemoryBytes: estimateRetainedMemory(undoStack, redoStack) };
}

/**
 * The checkpoint that was just resumed, brought up to what stands now: without the pixels that did not come back or went with
 * their steps. A second loss before the next checkpoint then resumes exactly here, Undo included.
 */
export function checkpointAsResumed<Checkpoint extends { readonly snapshot: ResourceManagerSnapshot }>(
  checkpoint: Checkpoint,
  isResident: (id: string) => boolean,
  now: Omit<Checkpoint, 'capturedAt' | 'snapshot'>,
): Checkpoint {
  const { snapshot } = checkpoint, resources = snapshot.resources.filter(({ id }) => isResident(id));
  const byteLength = resources.reduce((sum, { mask, source }) => sum + source.data.byteLength + (mask?.data.byteLength ?? 0), snapshot.selection?.data.byteLength ?? 0);
  return { ...checkpoint, ...now, snapshot: { ...snapshot, resources, byteLength, ...(snapshot.leftOut ? { leftOut: [] } : {}) } };
}

/**
 * A checkpoint older than the last edit can bring the photo back without its steps, but it still loads their copies, and no
 * step is left to free them. With no step at all in the open photo, only its layers have a claim. While one step stays
 * nothing is freed: not every step names all it holds.
 */
function freeCopiesOfClearedSteps<Tab extends TabWithHistory>(copies: LostCopies, { activeSession: { document, history }, activeTabId, tabs }: LostStepsPorts<Tab>): void {
  if (!document || history.undoStack.length > 0 || history.redoStack.length > 0) return;
  const others = tabs.flatMap(({ id, session }) => (id !== activeTabId && session ? [session] : []));
  const claimed = new Set([
    ...[document, ...others.map((session) => session.document)].flatMap((photo) => photo?.layers.map(({ id }) => id) ?? []),
    ...copiesNewestFirst(others.map((session) => session.history)),
  ]);
  for (const id of copies.residentLayerResourceIds(document.id)) if (!claimed.has(id)) copies.dispose(id);
}

/** Also frees what steps that are already gone left on the card. True when steps had to go, which the person is told. */
export function dropLostSteps<Tab extends TabWithHistory>(copies: LostCopies, readPorts: () => LostStepsPorts<Tab>): boolean {
  const ports = readPorts();
  freeCopiesOfClearedSteps(copies, ports);
  if (!copies.hasLostCopies()) return false;
  const { activeSession, activeTabId, publishActiveSession, publishTabs, tabs } = ports;
  const history = withoutLostSteps(activeSession.history, copies, activeSession.document?.id);
  const session = { ...activeSession, history };
  const next = tabs.map((tab): Tab => {
    if (tab.id === activeTabId) return { ...tab, session };
    if (!tab.session?.document) return tab;
    // A photo resting on the disk has its copies there too, save one that could not be written and is known as its own.
    // For anyone else's, letting go of its steps would only delete them.
    const isAtRest = tab.session.document.layers.every(({ id }) => copies.isLayerResourcePaged(id));
    const kept = withoutLostSteps(tab.session.history, isAtRest ? { hasLostCopies: (id) => copies.hasLostCopies(id, true) } : copies, tab.session.document.id);
    return kept === tab.session.history ? tab : { ...tab, session: { ...tab.session, history: kept } };
  });
  copies.forgetLostCopies();
  const isShorter = history !== activeSession.history;
  if (isShorter) publishActiveSession(session);
  if (isShorter || next.some((tab, index) => tab.id !== activeTabId && tab !== tabs[index])) {
    publishTabs(next, activeTabId);
    return true;
  }
  return false;
}
