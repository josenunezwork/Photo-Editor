import { create } from 'zustand';

/** Which document is being recorded in the History panel, so other chrome can show it. */
export interface HistoryRecordingState {
  readonly documentId: string | null;
  /** The tab that showed the recording document when recording began; null until the tab strip ties it. */
  readonly tabId: string | null;
}

export const useHistoryRecordingStore = create<HistoryRecordingState>(() => ({ documentId: null, tabId: null }));

export function setHistoryRecordingDocument(documentId: string | null): void {
  if (useHistoryRecordingStore.getState().documentId === documentId) return;
  useHistoryRecordingStore.setState({ documentId, tabId: null });
}

/** Ties the recording to a tab. Only accepted while that tab shows the recording document. */
export function tieHistoryRecordingTab(documentId: string, tabId: string): void {
  const state = useHistoryRecordingStore.getState();
  if (state.documentId !== documentId || state.tabId === tabId) return;
  useHistoryRecordingStore.setState({ tabId });
}
