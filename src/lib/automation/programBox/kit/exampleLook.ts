/** The light and color of an edited example, for the other photos of a set. */
import { learnLook as learn, withLook as lay, type Look } from '@/lib/automation/crafts/learnLook';
import { checkedPicture, type Picture } from './pictures';

export function learnLook(before: Picture, after: Picture): Look {
  const look = learn(checkedPicture(before), checkedPicture(after));
  if (!look.ok) throw new Error(look.say);
  return look;
}

export function withLook(photo: Picture, look: Look): Picture {
  if (!Array.isArray((look as Partial<Look> | undefined)?.steps)) throw new Error('withLook takes a photo and what learnLook gave: withLook(photo, learnLook(before, after)).');
  return lay(checkedPicture(photo), look);
}
