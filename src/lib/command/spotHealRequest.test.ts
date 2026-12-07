import { describe, expect, it } from 'vitest';
import { isRetouchRemoveRequest, isSpotHealRequest, readRetouchRemoveTarget } from './spotHealRequest';

describe('spot repair phrasings', () => {
  it.each([
    'fix the scratch', 'repair this dent', 'retouch the scuffs', 'buff out the scratches', 'heal the dust specks', 'remove the smudge',
    'get rid of the stain', 'touch up the chip', 'patch the gouge', 'fix the crease',
  ])('recognizes %s', words => {
    expect(isSpotHealRequest(words)).toBe(true);
  });
  it.each(['add a scratch', 'remove the whole table', 'fix the lighting', 'fix the scratch and make it warmer', 'recolor the dent'])('leaves %s alone', words => {
    expect(isSpotHealRequest(words)).toBe(false);
  });
});

describe('spot repair requests', () => {
  it.each(['remove the spot', 'remove this blemish', 'clean up the dust', 'Please remove these spots.'])('recognizes %s', words => {
    expect(isSpotHealRequest(words)).toBe(true);
    expect(isRetouchRemoveRequest(words)).toBe(false);
  });
  it.each(['remove the background', 'remove the spot and make it warmer', 'add a spot', 'do not remove the spot', 'remove the car'])('leaves %s in Ask', words => {
    expect(isSpotHealRequest(words)).toBe(false);
  });
});

describe('retouch text, logo, and object removal requests', () => {
  it('names the direct target and distinguishes a small corner mark from a larger retouch request', () => {
    expect(readRetouchRemoveTarget('Please remove the red promotional text.')).toEqual({ target: 'text', toolsOnly: false });
    expect(readRetouchRemoveTarget('remove the logo in the corner')).toEqual({ target: 'logo', toolsOnly: true });
    expect(readRetouchRemoveTarget('remove the blue badge in the bottom-right corner')).toEqual({ target: 'badge', toolsOnly: true });
    expect(readRetouchRemoveTarget('remove the colour cast from the logo')).toBeNull();
    expect(readRetouchRemoveTarget('remove the logo in the corner and brighten the photo')).toBeNull();
  });
  it.each([
    'remove the red promotional text',
    'remove the logo in the corner',
    'remove the badge in the corner',
    'erase the emblem',
    'erase the watermark',
    'delete the stamp',
    'remove the label',
    'clean up the lettering',
    'get rid of the promo words',
    'remove this object',
    'erase the mark',
  ])('matches "%s" for Heal and Clone offers', words => {
    expect(isRetouchRemoveRequest(words)).toBe(true);
    expect(isSpotHealRequest(words)).toBe(false);
  });

  it.each([
    'remove the background',
    'remove the car',
    'remove the person',
    'delete the sky',
    'add text',
    'add the text and remove the car',
    'remove the colour cast',
    'remove the vignette',
  ])('does not misclassify "%s" as retouch removal', words => {
    expect(isRetouchRemoveRequest(words)).toBe(false);
  });
});
