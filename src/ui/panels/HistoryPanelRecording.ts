import { create } from 'zustand';

/** Which document is being recorded in the History panel, so other chrome can show it. */
export interface HistoryRecordingState {
  readonly documentId: string | null;
}

export const useHistoryRecordingStore = create<HistoryRecordingState>(() => ({ documentId: null }));

export function setHistoryRecordingDocument(documentId: string | null): void {
  if (useHistoryRecordingStore.getState().documentId === documentId) return;
  useHistoryRecordingStore.setState({ documentId });
}
