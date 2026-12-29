import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { nextRedoLabel, nextUndoLabel, type Command } from '@/state/history';
import {
  dismissHistoryReplayNotice,
  formatHistoryReplayNotice,
  getHistoryReplayNotice,
  isHistoryReplayPending,
  reconcileHistoryReplayWait,
  subscribeHistoryReplayNotice,
} from '@/state/historyReplayQueue';

import { APP_SHELL_HISTORY_COPY, HISTORY_ANNOUNCEMENT_REPEAT_MARK } from './appShellHistoryCopy';
import { retryableSurface } from './LazySurfaceBoundary';

const HistoryReplayNotice = retryableSurface(
  async () => ({ default: (await import('./HistoryReplayNotice')).HistoryReplayNotice }),
  'History status',
  'corner',
  false,
  { quietOffline: true },
);

/** Long enough for a notice about the same step to be heard instead, and for a run of steps to end. */
const NEW_STEP_DELAY_MS = 400;
/** Controls whose own new value or state is read out when they change; the step's name after it would be the same news twice. */
const SELF_SPEAKING = '[role="slider"], [role="spinbutton"], [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"], [aria-pressed], input[type="number"], input[type="range"], select';

function isAlreadyTold(): boolean {
  return document.activeElement?.matches(SELF_SPEAKING) === true
    || document.querySelector('[data-notification-announcer] p') !== null;
}

/*
 * A new step is said by its History name ("Add layer."): a layer added or a crop applied from the keyboard changes
 * nothing a screen reader can read. Undo and Redo used to say nothing on any route — keyboard, Edit menu or the
 * History panel's own buttons. This is the one announcement for all three.
 *
 * Its own component so only it re-renders on history churn, and mounted here,
 * outside the `zenMode || hubOpen` conditionals, because the StatusBar — the
 * other plausible host — is unmounted in both. It is mounted at rest with empty
 * text: a live region created together with its text is announced by nothing.
 */
export function HistoryTransitionAnnouncer() {
  const history = useEditorStore((state) => state.history);
  const automationDocumentIsolationActive = useEditorStore(
    (state) => state.automationDocumentIsolationActive,
  );
  const replayNotice = useSyncExternalStore(
    subscribeHistoryReplayNotice,
    getHistoryReplayNotice,
    getHistoryReplayNotice,
  );
  const shownReplayNotice = automationDocumentIsolationActive ? null : replayNotice;
  const previousRef = useRef({
    redoLength: history.redoStack.length,
    redoTop: history.redoStack[history.redoStack.length - 1] ?? null,
    undoLength: history.undoStack.length,
    undoTop: history.undoStack[history.undoStack.length - 1] ?? null,
  });
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const documentIdRef = useRef(documentId);
  const newStepTimerRef = useRef<number | undefined>(undefined);
  const repeatRef = useRef(0);
  const announcedReplayIdRef = useRef<number | null>(null);
  const takenSnapshotRef = useRef<{
    id: number;
    documentId: string | null;
    undoLength: number;
    redoLength: number;
    undoTop: Command | null;
    redoTop: Command | null;
  } | null>(null);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    const previous = previousRef.current;
    const undoLength = history.undoStack.length;
    const redoLength = history.redoStack.length;
    const undoTop = history.undoStack[undoLength - 1] ?? null;
    const redoTop = history.redoStack[redoLength - 1] ?? null;
    const isSamePhoto = documentIdRef.current === documentId;
    documentIdRef.current = documentId;
    previousRef.current = { redoLength, redoTop, undoLength, undoTop };
    if (!isSamePhoto) window.clearTimeout(newStepTimerRef.current);

    if (shownReplayNotice?.kind === 'waiting') {
      reconcileHistoryReplayWait();
    }

    // An agent's own revert loop must not narrate itself to the operator.
    if (automationDocumentIsolationActive) return;

    const say = (sentence: string) => {
      repeatRef.current = (repeatRef.current + 1) % 2;
      setAnnouncement(sentence + (repeatRef.current === 1 ? HISTORY_ANNOUNCEMENT_REPEAT_MARK : ''));
    };

    if (shownReplayNotice !== null && announcedReplayIdRef.current !== shownReplayNotice.id) {
      announcedReplayIdRef.current = shownReplayNotice.id;
      window.clearTimeout(newStepTimerRef.current);
      if (shownReplayNotice.kind === 'taken') {
        takenSnapshotRef.current = { id: shownReplayNotice.id, documentId, undoLength, redoLength, undoTop, redoTop };
      } else {
        takenSnapshotRef.current = null;
      }
      const message = formatHistoryReplayNotice(shownReplayNotice);
      if (message) say(message);
      // A multi-step taken notice already names every step from this transition.
      if (shownReplayNotice.kind === 'taken') return;
    } else if (
      shownReplayNotice?.kind === 'taken'
      && takenSnapshotRef.current?.id === shownReplayNotice.id
      && (
        takenSnapshotRef.current.documentId !== documentId
        || takenSnapshotRef.current.undoLength !== undoLength
        || takenSnapshotRef.current.redoLength !== redoLength
        || takenSnapshotRef.current.undoTop !== undoTop
        || takenSnapshotRef.current.redoTop !== redoTop
      )
    ) {
      // Async memory-accounting updates replace the history object without moving its cursor; only a real move dismisses the line.
      takenSnapshotRef.current = null;
      dismissHistoryReplayNotice(shownReplayNotice.id);
    }

    /*
     * Mirrored stack lengths alone are not the signal, and reading them as one
     * makes the announcer lie: a divergent edit made after exactly one undo
     * pushes onto the undo stack and clears a one-entry redo stack, which is
     * arithmetically identical to a redo, and the app would say "Redid Crop."
     * about a command the user never redid.
     *
     * So the guard reads the thing itself — command identity. `undoCommand` and
     * `redoCommand` MOVE the same object between the stacks, and a push always
     * puts a brand-new command on top. The entry that appeared on one stack must
     * be the exact entry that left the other.
     *
     * Every other transition fails this test and stays silent here: a depth
     * or memory trim, a tombstone sanitize, a branch detach, and a redo that had to trim the far end of the undo stack. For an announcement,
     * quiet is the safe direction to fail in.
     */
    const undone =
      undoLength === previous.undoLength - 1
      && redoLength === previous.redoLength + 1
      && redoTop === previous.undoTop;
    const redone =
      redoLength === previous.redoLength - 1
      && undoLength === previous.undoLength + 1
      && undoTop === previous.redoTop;
    // A new step stands directly on the one that was newest. Another photo's history does not count as steps.
    if (isSamePhoto && undoTop !== null && redoLength === 0 && undoTop !== previous.undoTop && undoTop !== previous.redoTop
      && (history.undoStack.at(-2) ?? null) === previous.undoTop) {
      // The last step of a burst is the one worth hearing.
      window.clearTimeout(newStepTimerRef.current);
      newStepTimerRef.current = window.setTimeout(() => {
        if (!isAlreadyTold()) say(APP_SHELL_HISTORY_COPY.done(undoTop.label));
      }, NEW_STEP_DELAY_MS);
      return;
    }
    if (!undone && !redone) return;
    // While another queued step in the same run is still loading from disk, wait for the combined line at the end.
    if (isHistoryReplayPending()) return;
    window.clearTimeout(newStepTimerRef.current);
    // After an undo the reversed command is on top of the redo stack, and after
    // a redo the reapplied one is on top of the undo stack. Neither sentence
    // invents a name the History panel does not already show.
    const label = undone ? nextRedoLabel(history) : nextUndoLabel(history);
    if (!label) return;
    say(undone ? APP_SHELL_HISTORY_COPY.undone(label) : APP_SHELL_HISTORY_COPY.redone(label));
  }, [automationDocumentIsolationActive, documentId, history, shownReplayNotice]);
  useEffect(() => () => window.clearTimeout(newStepTimerRef.current), []);

  // Showing or hiding a layer adds no History step, so it is told from the layers themselves,
  // unless the Layers panel has just told it (its text differs each time it speaks).
  const layers = useEditorStore((state) => state.document?.layers);
  const shownRef = useRef({ documentId, layers, undoTop: history.undoStack.at(-1) });
  const panelToldRef = useRef('');
  useEffect(() => {
    const previous = shownRef.current;
    const undoTop = history.undoStack.at(-1);
    shownRef.current = { documentId, layers, undoTop };
    // Read on every change: the panel also tells locks and the like, and an old sentence must not pass for this one.
    const panelTold = document.querySelector('[data-layers-panel-told]')?.textContent ?? '';
    const isToldByPanel = panelTold !== panelToldRef.current;
    panelToldRef.current = panelTold;
    if (previous.layers === layers || !previous.layers || !layers || previous.documentId !== documentId
      || previous.undoTop !== undoTop || automationDocumentIsolationActive) return;
    const wasShown = new Map(previous.layers.map((layer) => [layer.id, layer.visible]));
    const changed = layers.filter((layer) => (wasShown.get(layer.id) ?? layer.visible) !== layer.visible);
    if (changed.length === 0) return;
    if (!isToldByPanel) setAnnouncement(APP_SHELL_HISTORY_COPY.shown(changed.map((layer) => layer.name), changed.at(-1)!.visible));
  }, [automationDocumentIsolationActive, documentId, history, layers]);

  return (
    <>
      <span aria-atomic="true" aria-live="polite" className="sr-only" role="status">
        {announcement}
      </span>
      {shownReplayNotice ? (
        <Suspense fallback={null}>
          <HistoryReplayNotice notice={shownReplayNotice} />
        </Suspense>
      ) : null}
    </>
  );
}
