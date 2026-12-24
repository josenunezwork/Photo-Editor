import { create } from 'zustand';

/** As long as the engine itself leaves such a service alone (`imageProviderFallback.ts`). */
export const PICTURE_NO_ROOM_REST_MS = 90_000;
export const PICTURE_LIMIT_REST_MS = 15 * 60_000;

/**
 * What a picture service last answered when it had no room or its limit was reached, in Ask's own sentence. Ask sets it and
 * the desktop Power screen, which may not import Ask, shows it. It lasts for this window only and changes nothing about
 * what is sent.
 */
export const usePictureRest = create<{ readonly rest: Readonly<{ provider: string; text: string }> | null }>(() => ({ rest: null }));

let timer = undefined as ReturnType<typeof setTimeout> | undefined;
/** `text` null: this service has just made a picture, so its earlier answer no longer stands. */
export function restPictures(provider: string, text: string | null, ms = 0): void {
  if (text === null && usePictureRest.getState().rest?.provider !== provider) return;
  clearTimeout(timer);
  usePictureRest.setState({ rest: text === null ? null : { provider, text } });
  if (text !== null) timer = setTimeout(() => usePictureRest.setState({ rest: null }), ms);
}
