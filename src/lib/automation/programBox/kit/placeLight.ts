/** The light of a photo on a thing that was cut out of another one. */
import { inLight as lit } from '@/lib/automation/crafts/inLight';
import { checkedPicture, type Picture } from './pictures';

export function inLight<T extends Picture>(thing: T, photo: Picture): T {
  const { height, left, top, width } = checkedPicture(thing), on = checkedPicture(photo), x = left - on.left, y = top - on.top;
  if (x >= on.width || y >= on.height || x + width <= 0 || y + height <= 0) throw new Error('inLight(thing, photo): the thing does not lie on that photo yet. Set it first: inLight(stand(thing, {centerX, foot, height}), photo).');
  return lit(thing, on);
}
