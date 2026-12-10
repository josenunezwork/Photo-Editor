/** Copy for the photo shown on the Hub while it opens (`HubOpeningPhoto`). */
export const HUB_OPENING_PHOTO_COPY = Object.freeze({
  opening: (name: string) => (name.trim() ? `Opening ${name.trim()}…` : 'Opening your photo…'),
});
