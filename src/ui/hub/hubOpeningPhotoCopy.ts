/** Copy for the photo shown on the Hub while it opens (`HubOpeningPhoto`). */
export const HUB_OPENING_PHOTO_COPY = Object.freeze({
  /** Names the photo the way a person would: "Opening mug…", not "Opening mug.png…". */
  opening: (name: string) => {
    const base = name.trim().replace(/\.[a-z0-9]{2,5}$/i, '');
    return base ? `Opening ${base}…` : 'Opening your photo…';
  },
  /** After a long wait: why, in the same words the canvas uses for its own long work. */
  stillOpening: (name: string) => {
    const base = name.trim().replace(/\.[a-z0-9]{2,5}$/i, '');
    return `Still opening ${base || 'your photo'}. Large photos take longer.`;
  },
});
