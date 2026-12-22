import { expect, it } from 'vitest';
import { asksToRemoveShadowV1, readContactShadowIntentV1, stepContactShadowV1 } from './contactShadowIntent';

it.each([
  ['add a soft contact shadow', 500],
  ['add a soft contact shadow under this mailbox', 500],
  ['ground the locker with a shadow', 500],
  ['subtle shadow underneath', 300],
])('reads %s', (words, strengthPermille) => {
  expect(readContactShadowIntentV1(words)).toEqual({ kind: 'floor-shadow', strengthPermille, softnessPermille: 1000 });
});

it.each(['lift the shadows', 'remove the contact shadow', 'add a shadow on the wall', 'match the shadow to the scene'])('leaves %s to the existing routes', words => {
  expect(readContactShadowIntentV1(words)).toBeNull();
});

it('steers darkness and softness separately, with context for a bare follow-up', () => {
  const shadow = { kind: 'floor-shadow', strengthPermille: 500, softnessPermille: 1000 } as const;
  expect(stepContactShadowV1('darker shadow', shadow, false)).toEqual({ ...shadow, strengthPermille: 680 });
  expect(stepContactShadowV1('softer shadow', shadow, false)).toEqual({ ...shadow, softnessPermille: 1350 });
  expect(stepContactShadowV1('a bit less', shadow, true)).toEqual({ ...shadow, strengthPermille: 425 });
  expect(stepContactShadowV1('softer', shadow, false)).toBeNull();
});

it('hears a request to take back the shadow, and never the dark tones', () => {
  for (const text of ['remove the shadow', 'take the shadow away', 'get rid of that shadow']) expect(asksToRemoveShadowV1(text), text).toBe(true);
  for (const text of ['remove the shadows', 'lift the shadows', 'add a shadow', 'softer shadow']) expect(asksToRemoveShadowV1(text), text).toBe(false);
});
