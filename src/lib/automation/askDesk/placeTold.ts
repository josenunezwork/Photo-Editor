/** The unit at the desk, and a place that somebody doubts as a sentence names it. */
import type { Doubt } from '@/lib/automation/askLook/look';
import type { Front } from '@/lib/automation/programBox/programBox';
import { toldPlace, type CountedAs } from '@/lib/automation/programBox/seenUnit';

/** Under front 4 a place counts on the picture as it is shown, at every door; before that the desk's ruler counts the picture's own pixels. */
export const countedAt = (front: Front | undefined): CountedAs => (front === 4 ? 4 : 'own');
/** Under front 4 it takes the size of the picture it lies in (`sized`), else no number would be true: without one no place is named. */
export const toldDoubt = ({ place }: Pick<Doubt, 'place'>, counted: CountedAs): string => (!place ? '' : counted === 'own' ? toldPlace(place.box, null, 'own') : place.on ? toldPlace(place.box, place.on, counted) : '');
/** With the size of the picture that was looked at beside each place, unless it stands there already. */
export const sized = <T extends Doubt>(doubts: readonly T[], { height, width }: { readonly width: number; readonly height: number }): readonly T[] => doubts.map((doubt) => (doubt.place && !doubt.place.on ? { ...doubt, place: { ...doubt.place, on: { width, height } } } : doubt));
