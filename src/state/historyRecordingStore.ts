import { create } from 'zustand';

import type { Command } from '@/state/history';

/** A running recording: the document, and the steps already in its History when Record was pressed. */
export interface HistoryRecordingSession {
  readonly documentId: string;
  /** Weak, so a step that History drops for memory is really gone. */
  readonly before: WeakSet<Command>;
}

/**
 * The one running recording. It lives here and not in the History panel: the dock folds that panel away while a person
 * works, and Projects and Zen take it off the screen.
 */
export interface HistoryRecordingState {
  readonly session: HistoryRecordingSession | null;
  readonly documentId: string | null;
  /** The tab that showed the recording document when recording began; null until the tab strip ties it. */
  readonly tabId: string | null;
  /** Stop was pressed; the recorder (a chunk of its own) takes it from here. */
  readonly stopAsked: boolean;
}

const IDLE: HistoryRecordingState = { session: null, documentId: null, tabId: null, stopAsked: false };

export const useHistoryRecordingStore = create<HistoryRecordingState>(() => IDLE);

export function startHistoryRecording(documentId: string, undoStack: readonly Command[]): void {
  useHistoryRecordingStore.setState({ ...IDLE, documentId, session: { documentId, before: new WeakSet(undoStack) } });
}

export function endHistoryRecording(): void {
  useHistoryRecordingStore.setState(IDLE);
}

export function askHistoryRecordingToStop(): void {
  if (useHistoryRecordingStore.getState().session) useHistoryRecordingStore.setState({ stopAsked: true });
}

/** Stop was pressed with nothing recorded yet: the recording goes on. */
export function keepHistoryRecording(): void {
  useHistoryRecordingStore.setState({ stopAsked: false });
}

/**
 * Where the recorded steps begin: after the leading steps that were there at Record. Read from the steps themselves, so
 * it stays right when a person undoes past the start and goes on from there, and when History drops its oldest steps.
 */
export function historyRecordingStart(session: HistoryRecordingSession, undoStack: readonly Command[]): number {
  const first = undoStack.findIndex((command) => !session.before.has(command));
  return first < 0 ? undoStack.length : first;
}

/** Ties the recording to a tab. Only accepted while that tab shows the recording document. */
export function tieHistoryRecordingTab(documentId: string, tabId: string): void {
  const state = useHistoryRecordingStore.getState();
  if (state.documentId !== documentId || state.tabId === tabId) return;
  useHistoryRecordingStore.setState({ tabId });
}

/** The steps of a recording that a reload or a closed window ended, for this window only. */
export const ENDED_RECORDING_KEY = 'gimpshop:ended-recording';

export function hasEndedRecording(): boolean {
  try { return sessionStorage.getItem(ENDED_RECORDING_KEY) !== null; } catch { return false; }
}
