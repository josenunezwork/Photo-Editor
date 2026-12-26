import { bumpRevision, type Document } from '@/model/Document';
import type { SizeLink } from '@/model/SizeLink';
import { useDocumentTabsStore } from './documentTabsStore';
import type { EditorDocumentSession } from './editorStore';
import { planPushCommand, undoCommand, type Command, type HistoryPushPlan } from './history';

/**
 * One History step in a photo that is open in another tab, without bringing it to the front. Only for changes to the
 * document model: a parked photo's pixels are paged out, so a step that needs them has to go through a tab switch.
 */
export interface ParkedTabCommands {
  /** Null when the tab cannot take a step now, or `buildNext` returned the same document. `held` is what the step keeps for Undo. */
  commitToParkedTab: (tabId: string, label: string, buildNext: (document: Document) => Document, held?: StepHolds) => Command | null;
  /** Takes that step back while it is still the newest thing done in the photo. */
  undoInParkedTab: (tabId: string, command: Command) => boolean;
  /**
   * Ties the picture in a tab to its other sizes. The picture stays as it is, so this is no step, and Undo keeps it.
   * `isKept`: it lies in a project or a file, and the copy there does not know them yet.
   */
  linkSizes: (tabId: string, link: SizeLink, isKept?: boolean) => void;
}

/** Pictures a step made or replaced, freed when it leaves History. */
export type StepHolds = Pick<Command, 'bottomEvictionResources' | 'dispose' | 'memoryBytes'>;

interface ParkedTabPorts {
  /** Throws while a tab change, a replay or an isolation owns the editor. */
  readonly assertIdle: () => void;
  readonly publishFromCommand: (document: Document, selectedLayerIds: readonly string[]) => void;
  /** Tells every record the store keeps beside History about the step, as an ordinary commit does. */
  readonly recordCommit: (command: Command, before: Document, after: Document, plan: HistoryPushPlan, previous: EditorDocumentSession['history']) => void;
  /** Moves the saved mark with the undone step; true when the photo is back at its saved state. */
  readonly recordUndo: (command: Command, previous: EditorDocumentSession['history'], next: EditorDocumentSession['history']) => boolean;
  readonly park: (session: EditorDocumentSession) => void;
  readonly settle: (plan: HistoryPushPlan) => void;
  readonly shown: () => Document | null;
  /** Publishes the open document with something new in it that nobody sees. */
  readonly publishUnseen: (before: Document, after: Document, dirty: boolean) => void;
  /** Lets the History of `before` go on from `after`. */
  readonly carryHistory: (before: Document, after: Document) => void;
}

/** A photo as it was opened. Its sizes are no reason to ask about saving it. */
const isOnlyPhoto = ({ layers }: Document): boolean => layers.length === 1 && layers.every((layer) => layer.type === 'raster' && !layer.text && !layer.vector && !layer.hasMask && layer.effects.length + layer.styles.length === 0);

/** The steps that brought something over from another size: the link is a part of what they changed. */
const sizeUpdates = new WeakSet<Command>();
export const noteSizeUpdate = (command: Command): void => { sizeUpdates.add(command); };

/** What a replay of `command` published, with the link the picture had just before unless the step was about that. */
export function withSizeLinkKept(command: Command, before: Document, replayed: Document): Document {
  const { sizeLink } = before;
  return !sizeLink || sizeLink === replayed.sizeLink || sizeUpdates.has(command) ? replayed : { ...replayed, sizeLink };
}

export function createParkedTabCommands(ports: ParkedTabPorts): ParkedTabCommands {
  const steps = new WeakMap<Command, { readonly before: Document; readonly after: Document }>();

  const readSession = (tabId: string): (EditorDocumentSession & { document: Document }) | null => {
    const { activeTabId, busy, tabs, transitioning } = useDocumentTabsStore.getState();
    const session = tabs.find(({ id }) => id === tabId)?.session;
    if (busy || transitioning || tabId === activeTabId || !session?.document || session.effectDraft || session.opacityDraft) return null;
    return { ...session, document: session.document };
  };
  const publish = (tabId: string, session: EditorDocumentSession): void => {
    const { publish: publishTabs, tabs } = useDocumentTabsStore.getState();
    // Before the tab list is read again: the copy made for the step holds its selection unpacked.
    ports.park(session);
    publishTabs(tabs.map((tab) => (tab.id === tabId ? { ...tab, dirty: session.dirty, session } : tab)));
  };

  return {
    commitToParkedTab: (tabId, label, buildNext, held) => {
      ports.assertIdle();
      const session = readSession(tabId);
      if (!session) return null;
      const before = session.document;
      const built = buildNext(before);
      if (built === before) return null;
      const after = built.revision > before.revision ? built : bumpRevision(built);
      const command: Command = {
        icon: 'adjustment',
        ...held,
        label,
        do: () => ports.publishFromCommand(after, session.selectedLayerIds),
        undo: () => ports.publishFromCommand(before, session.selectedLayerIds),
      };
      steps.set(command, { before, after });
      if (after.sizeLink !== before.sizeLink) noteSizeUpdate(command);
      const plan = planPushCommand(session.history, command);
      ports.recordCommit(command, before, after, plan, session.history);
      publish(tabId, { ...session, document: after, history: plan.history, dirty: true, effectSoloTarget: null });
      ports.settle(plan);
      return command;
    },
    undoInParkedTab: (tabId, command) => {
      ports.assertIdle();
      const session = readSession(tabId);
      const step = steps.get(command);
      if (!session || !step || session.document !== step.after || session.history.undoStack.at(-1) !== command) return false;
      const { history } = undoCommand(session.history);
      const isSaved = ports.recordUndo(command, session.history, history);
      publish(tabId, { ...session, document: withSizeLinkKept(command, session.document, step.before), history, dirty: !isSaved, effectSoloTarget: null });
      return true;
    },
    linkSizes: (tabId, sizeLink, isKept = false) => {
      ports.assertIdle();
      const isOpen = tabId === useDocumentTabsStore.getState().activeTabId, session = isOpen ? null : readSession(tabId), before = isOpen ? ports.shown() : session?.document;
      if (!before) return;
      const after = { ...before, sizeLink }, isNews = !before.sizeLink && (isKept || !isOnlyPhoto(before));
      if (!session) { ports.publishUnseen(before, after, isNews); return; }
      ports.carryHistory(before, after);
      // A step whose Undo is still offered goes on from here too.
      const newest = session.history.undoStack.at(-1), step = newest && steps.get(newest);
      if (step?.after === before) steps.set(newest!, { before: step.before, after });
      publish(tabId, { ...session, document: after, dirty: session.dirty || isNews });
    },
  };
}
