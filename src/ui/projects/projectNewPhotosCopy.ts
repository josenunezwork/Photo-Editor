import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_NEW_PHOTOS_COPY = Object.freeze({
  newPhotosNotice: (count: number, name?: string) =>
    `${countNoun(count, 'new photo')} ${count === 1 ? 'doesn’t' : 'don’t'} have ${name ? `“${name}”` : 'a saved look'} yet.`,
  applyToPhotos: (count: number) => `Apply to ${count} ${count === 1 ? 'Photo' : 'Photos'}`,
  dismissNewPhotos: 'Dismiss new photos reminder',
});
