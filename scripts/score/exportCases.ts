/** The 24 pictures of `export.ts`: demo photos, and what a shop makes of them: words, a red sign, an even sky, grain, a cut-out. */
export type Kind = 'product on white' | 'photo' | 'words on a photo' | 'thin colored words' | 'red sign' | 'evening sky' | 'grain' | 'skin and hair' | 'cut-out';
export interface Case { readonly name: string; readonly photo: string; readonly kind: Kind; readonly half: 'work' | 'count' }

const of = (kind: Kind, half: Case['half'], ...photos: string[]): Case[] => photos.map((photo) => ({ name: `${kind}: ${photo}`, photo, kind, half }));
/** The encoder was made with the work half and with `alpine-lake`, `city-rain`, `clay-mug`, `portrait-day`; the count half was only counted. */
export const exportCases: readonly Case[] = [
  ...of('product on white', 'work', 'coral-shoe', 'cream-headphones'), ...of('product on white', 'count', 'steel-bottle', 'new-sneaker'),
  ...of('skin and hair', 'work', 'portrait-curls'), ...of('skin and hair', 'count', 'beach-dog', 'cat-cushion'),
  ...of('photo', 'work', 'watch-desk'), ...of('photo', 'count', 'brunch', 'green-sofa', 'candle-fur', 'desk-lamp'),
  ...of('words on a photo', 'work', 'city-rain'), ...of('words on a photo', 'count', 'mug-spoon'),
  ...of('thin colored words', 'work', 'coral-shoe'), ...of('thin colored words', 'count', 'cat-bowl'),
  ...of('red sign', 'work', 'city-rain'), ...of('red sign', 'count', 'desk-lamp2'),
  ...of('evening sky', 'work', 'alpine-lake'), ...of('evening sky', 'count', 'seaside-1960s'),
  ...of('grain', 'work', 'alpine-lake'), ...of('grain', 'count', 'old-print'),
  ...of('cut-out', 'work', 'ribbed-vase'), ...of('cut-out', 'count', 'navy-backpack'),
];
export const SIZES = [1080, 2048, 'full'] as const;
/** What the app's own choices ask for: Web 82 at 2048, Shop and Full size 92, Print 95, WebP 82. */
export const SETTINGS = [{ format: 'jpeg', quality: 0.82 }, { format: 'jpeg', quality: 0.92 }, { format: 'jpeg', quality: 0.95 }, { format: 'webp', quality: 0.82 }, { format: 'png' }, { format: 'avif', quality: 0.82 }] as const;
