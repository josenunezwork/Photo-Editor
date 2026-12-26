import { create } from 'zustand';

/** The photo that waits for a press on what to move (Edit ▸ Move a Thing…), by its document. What takes the press loads on first use. */
export const useMoveThing = create<{ readonly documentId: string | null }>(() => ({ documentId: null }));

export const openMoveThing = (documentId: string): void => useMoveThing.setState({ documentId });
export const closeMoveThing = (): void => useMoveThing.setState({ documentId: null });
