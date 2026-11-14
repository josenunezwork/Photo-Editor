import { create } from 'zustand';

/** Eager, text-only ingress. No source binding, execution, persistence, or legacy consumer. */
export const ASK_WORKSPACE_DRAFT_CHAR_CAP = 2_000;
export type AskWorkspaceDraftPublishResult = 'published' | 'empty' | 'too-long' | 'occupied' | 'pending';
/**
 * MAGIC2 P1: what the sender asks Ask to do with the words. `draft` (every sender before MAGIC2) puts them in
 * Ask's box and waits for Send. `send` is published only by Search Commands, and only for words the on-device
 * planner serves (`commandPaletteRequestProbe.ts`): the Ask host submits them as if the person pressed Send,
 * through its on-device route, so the draft appears on the photo in one step. Nothing is kept either way.
 */
export type AskWorkspaceDraftIntent = 'draft' | 'send';
export interface AskWorkspaceDraftPending {
  readonly text: string;
  readonly sequence: number;
  readonly intent: AskWorkspaceDraftIntent;
}
interface AskWorkspaceDraftStore {
  readonly pending: AskWorkspaceDraftPending | null;
  readonly composerOccupied: boolean;
  readonly nextSequence: number;
  publish: (text: string, intent?: AskWorkspaceDraftIntent) => AskWorkspaceDraftPublishResult;
  consume: (sequence: number) => string | null;
  setComposerOccupied: (occupied: boolean) => void;
}

export const useAskWorkspaceDraftStore = create<AskWorkspaceDraftStore>((set, get) => ({
  pending: null,
  composerOccupied: false,
  nextSequence: 1,
  publish: (text, intent = 'draft') => {
    const trimmed = text.trim();
    if (!trimmed) return 'empty';
    if (trimmed.length > ASK_WORKSPACE_DRAFT_CHAR_CAP) return 'too-long';
    const current = get();
    if (current.composerOccupied) return 'occupied';
    if (current.pending) return 'pending';
    set({ pending: Object.freeze({ text: trimmed, sequence: current.nextSequence, intent }), nextSequence: current.nextSequence + 1 });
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

export function publishAskWorkspaceDraft(text: string, intent: AskWorkspaceDraftIntent = 'draft'): AskWorkspaceDraftPublishResult {
  return useAskWorkspaceDraftStore.getState().publish(text, intent);
}
export function consumeAskWorkspaceDraft(sequence: number): string | null {
  return useAskWorkspaceDraftStore.getState().consume(sequence);
}
export function setAskWorkspaceComposerOccupied(occupied: boolean): void {
  useAskWorkspaceDraftStore.getState().setComposerOccupied(occupied);
}
