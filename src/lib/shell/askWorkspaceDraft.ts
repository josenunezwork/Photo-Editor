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
export type AskWorkspaceDraftIntent = 'draft' | 'send' | 'engine';
/**
 * `engine` is published only by `openHubAskPhotoForEngine` (askEntryRouting.ts), after Ask seated beside a project
 * opened the photo an engine request was for: the photo's Ask opens the engine's review with these words, so the
 * person still presses the card's Send. It names that photo, and any other photo drops it. It goes to the engine's
 * card, not the box, so the box being in use does not refuse it, and any later request replaces it if no Ask took it.
 */
export interface AskWorkspaceDraftPending {
  readonly text: string;
  readonly sequence: number;
  readonly intent: AskWorkspaceDraftIntent;
  readonly documentId?: string;
}
interface AskWorkspaceDraftStore {
  readonly pending: AskWorkspaceDraftPending | null;
  readonly composerOccupied: boolean;
  readonly nextSequence: number;
  publish: (text: string, intent?: AskWorkspaceDraftIntent, documentId?: string) => AskWorkspaceDraftPublishResult;
  consume: (sequence: number) => string | null;
  setComposerOccupied: (occupied: boolean) => void;
}

export const useAskWorkspaceDraftStore = create<AskWorkspaceDraftStore>((set, get) => ({
  pending: null,
  composerOccupied: false,
  nextSequence: 1,
  publish: (text, intent = 'draft', documentId) => {
    const trimmed = text.trim();
    if (!trimmed) return 'empty';
    if (trimmed.length > ASK_WORKSPACE_DRAFT_CHAR_CAP) return 'too-long';
    const current = get();
    if (current.composerOccupied && intent !== 'engine') return 'occupied';
    // Engine words no photo's Ask took (it never opened) never block what comes after: the newest request wins.
    if (current.pending && current.pending.intent !== 'engine') return 'pending';
    set({ pending: Object.freeze({ text: trimmed, sequence: current.nextSequence, intent, ...(documentId ? { documentId } : {}) }),
      nextSequence: current.nextSequence + 1 });
    return 'published';
  },
  consume: (sequence) => {
    const current = get();
    if ((current.composerOccupied && current.pending?.intent !== 'engine') || current.pending?.sequence !== sequence) return null;
    const text = current.pending.text;
    set({ pending: null });
    return text;
  },
  setComposerOccupied: (composerOccupied) => set({ composerOccupied }),
}));

export function publishAskWorkspaceDraft(text: string, intent: AskWorkspaceDraftIntent = 'draft', documentId?: string): AskWorkspaceDraftPublishResult {
  return useAskWorkspaceDraftStore.getState().publish(text, intent, documentId);
}
export function consumeAskWorkspaceDraft(sequence: number): string | null {
  return useAskWorkspaceDraftStore.getState().consume(sequence);
}
export function setAskWorkspaceComposerOccupied(occupied: boolean): void {
  useAskWorkspaceDraftStore.getState().setComposerOccupied(occupied);
}
