import { bumpRevision, type Document } from '@/model/Document';
import { useDocumentTabsStore } from './documentTabsStore';
import type { EditorDocumentSession } from './editorStore';
import { planPushCommand, undoCommand, type Command, type HistoryPushPlan } from './history';

/**
 * One History step in a photo that is open in another tab, without bringing it to the front. Only for changes to the
 * document model: a parked photo's pixels are paged out, so a step that needs them has to go through a tab switch.
 */
export interface ParkedTabCommands {
  /** Null when the tab cannot take a step now, or `buildNext` returned the same document. */
  commitToParkedTab: (tabId: string, label: string, buildNext: (document: Document) => Document) => Command | null;
  /** Takes that step back while it is still the newest thing done in the photo. */
  undoInParkedTab: (tabId: string, command: Command) => boolean;
}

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
    commitToParkedTab: (tabId, label, buildNext) => {
      ports.assertIdle();
      const session = readSession(tabId);
      if (!session) return null;
      const before = session.document;
      const built = buildNext(before);
      if (built === before) return null;
      const after = built.revision > before.revision ? built : bumpRevision(built);
      const command: Command = {
        icon: 'adjustment',
        label,
        do: () => ports.publishFromCommand(after, session.selectedLayerIds),
        undo: () => ports.publishFromCommand(before, session.selectedLayerIds),
      };
      steps.set(command, { before, after });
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
      publish(tabId, { ...session, document: step.before, history, dirty: !isSaved, effectSoloTarget: null });
      return true;
    },
  };
}
