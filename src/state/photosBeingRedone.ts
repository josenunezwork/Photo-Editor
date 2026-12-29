import { create } from 'zustand';

/** Held photos the look is on again with an outline the person gave: the page counts them as being made, not as needing the person. */
export const usePhotosBeingRedone = create<{ readonly ids: ReadonlySet<string> }>(() => ({ ids: new Set() }));
