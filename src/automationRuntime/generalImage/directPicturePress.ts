import type { DirectPicturePress, DirectPicturePressed } from '@/lib/automation/generalImage/directPicture';

const unused = new WeakSet<DirectPicturePressed>();

/**
 * The person pressed a button that says what it sends. Only that button's own handler calls this
 * (`directPicture.policy.test.ts` reads the sources), so a retry, a follow-up, a batch or a saved task never makes a
 * press by itself.
 */
export function directPicturePressed(press: DirectPicturePress): DirectPicturePressed {
  const made = Object.freeze({ press });
  unused.add(made);
  return made;
}

/** Takes the press for the one task it started. False for one already used, or made anywhere else. */
export function takeDirectPicturePress(pressed: DirectPicturePressed): boolean {
  return unused.delete(pressed);
}
