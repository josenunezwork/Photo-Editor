import { describe, expect, it } from 'vitest';

import { readTapWish } from './tapWish';

describe('readTapWish', () => {
  it('takes no verb into the name of the thing', () => {
    expect(readTapWish('the photo has turned pink, bring the real colors back')).toBeNull();
    expect(readTapWish('the vase has become too dark')?.thing).not.toBe('the vase has become');
    expect(readTapWish('make the old lamp brighter')).toMatchObject({ thing: 'the old lamp', takesOut: false });
  });
});
