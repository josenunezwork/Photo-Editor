import { describe, expect, it } from 'vitest';
import { isSpotHealRequest } from './spotHealRequest';

describe('spot repair requests', () => {
  it.each(['remove the spot', 'remove this blemish', 'clean up the dust', 'Please remove these spots.'])('recognizes %s', words => {
    expect(isSpotHealRequest(words)).toBe(true);
  });
  it.each(['remove the background', 'remove the spot and make it warmer', 'add a spot', 'do not remove the spot', 'remove the car'])('leaves %s in Ask', words => {
    expect(isSpotHealRequest(words)).toBe(false);
  });
});
