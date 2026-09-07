import { create } from 'zustand';

/** Eager, text-only ingress. No source binding, execution, persistence, or legacy consumer. */
export const ASK_WORKSPACE_DRAFT_CHAR_CAP = 2_000;
export type AskWorkspaceDraftPublishResult = 'published' | 'empty' | 'too-long' | 'occupied' | 'pending';
export interface AskWorkspaceDraftPending {
  readonly text: string;
  readonly sequence: number;
}
interface AskWorkspaceDraftStore {
  readonly pending: AskWorkspaceDraftPending | null;
  readonly composerOccupied: boolean;
  readonly nextSequence: number;
  publish: (text: string) => AskWorkspaceDraftPublishResult;
  consume: (sequence: number) => string | null;
  setComposerOccupied: (occupied: boolean) => void;
}

export const useAskWorkspaceDraftStore = create<AskWorkspaceDraftStore>((set, get) => ({
  pending: null,
  composerOccupied: false,
  nextSequence: 1,
  publish: (text) => {
    const trimmed = text.trim();
    if (!trimmed) return 'empty';
    if (trimmed.length > ASK_WORKSPACE_DRAFT_CHAR_CAP) return 'too-long';
    const current = get();
    if (current.composerOccupied) return 'occupied';
    if (current.pending) return 'pending';
    set({ pending: Object.freeze({ text: trimmed, sequence: current.nextSequence }), nextSequence: current.nextSequence + 1 });
    return 'published';
  },
  consume: (sequence) => {
    const current = get();
    if (current.composerOccupied || current.pending?.sequence !== sequence) return null;
    const text = current.pending.text;
    set({ pending: null });
    return text;
  },
  setComposerOccupied: (composerOccupied) => set({ composerOccupied }),
}));

export function publishAskWorkspaceDraft(text: string): AskWorkspaceDraftPublishResult {
  return useAskWorkspaceDraftStore.getState().publish(text);
}
export function consumeAskWorkspaceDraft(sequence: number): string | null {
  return useAskWorkspaceDraftStore.getState().consume(sequence);
}
export function setAskWorkspaceComposerOccupied(occupied: boolean): void {
  useAskWorkspaceDraftStore.getState().setComposerOccupied(occupied);
}
