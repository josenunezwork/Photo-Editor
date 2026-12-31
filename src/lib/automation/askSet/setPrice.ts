/**
 * What a set costs that is worked out group by group, in cents, said before anything is sent. The card in the app and the command line both read it
 * here, and the purse of such a set is held to `most`: a change of either number is a change of what a person is told and of what they can be charged.
 * `about`: a look at all, a line for each group, two pairs to a question. `most`: with up to 12 cents for each photo that is sent back, and no more
 * than 2 dollars for 20 photos: past that the photos that are left are named and not mended.
 */
export interface SetPrice { readonly about: number; readonly most: number }
export const setPrice = (photos: number): SetPrice => ({ about: 20 + photos * 3, most: 140 + photos * 3 });
