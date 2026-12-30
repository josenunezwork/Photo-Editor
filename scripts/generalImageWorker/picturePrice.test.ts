import { describe, expect, it } from 'vitest';
import { IMAGE_PRICES } from './imagePrices';
import { PICTURE_SOURCES } from '@/ui/dialogs/accounts/accountsCopy';
import { ABOUT_A_PICTURE, PICTURE_HOLD_USD, PICTURE_PRICE, PICTURE_USD } from '@/lib/automation/askChain/picturePrice';

describe('the price of a picture', () => {
  it('is one and the same in the price table, in Ask and in Power', () => {
    expect(IMAGE_PRICES['gemini-nano-banana-3']).toMatchObject(PICTURE_PRICE);
    expect(PICTURE_SOURCES.gemini.cost).toBe(ABOUT_A_PICTURE);
    expect(ABOUT_A_PICTURE).toBe('About 5 cents a picture');
  });
  it('is counted with all that comes with it, and held for with room', () => {
    expect([PICTURE_USD, PICTURE_HOLD_USD]).toEqual([0.07, 0.1]);
  });
});
