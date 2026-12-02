import { describe, expect, it } from 'vitest';
import { readMarkRemovalRequest } from './markRemovalRequest';

/** The corner-logo prompts of the census dev set (C11–C24), verbatim. */
const CORNER_LOGO_PROMPTS = [
  'Remove the Mailboxes logo in the lower-right margin. Keep the tall bank of doors and all number tags.',
  'Remove the lower-right Mailboxes logo. Keep the open column and the cabinet outline.',
  'Remove the lower-right Mailboxes logo. Keep the sandstone face, label slot, and keyed lock.',
  'Remove the lower-right Mailboxes logo. Preserve the grey replacement door, lock, and label slot.',
  'Remove the lower-right Mailboxes logo. Keep the black combination lock and the sandstone door.',
  'Remove the lower-right Mailboxes logo. Keep every line of the connector diagram.',
  'Remove the lower-right Mailboxes logo. Keep the four doors, seams, and hardware.',
  'Remove the lower-right Mailboxes logo. Preserve the pedestal and the sandstone finish.',
  'Remove the lower-right Mailboxes logo. Keep both columns, handles, and visible door numbering.',
  'Remove the lower-right Mailboxes logo. Preserve the narrow cabinet and open compartments.',
  'Remove the lower-right Mailboxes logo. Keep the door bank, mail slot, and original identifying tag.',
  'Remove the lower-right Mailboxes logo. Keep the small cabinet outline and plates crisp.',
  'Remove the lower-right Mailboxes logo. Keep the brass name plate and its edges.',
  'Remove the lower-right Mailboxes logo. Preserve the lock and its reflections.',
] as const;

/** Census prompts whose keep lists protect marks or positions, or whose removal is not a separate mark. */
const PROTECTION_PROMPTS = [
  'Remove the grey ordering note next to the brass key. Preserve the key and corner logo.',
  'Remove the diagonal red CUSTOM. Keep both grey captions, the corner logo, and the aluminium cabinet.',
  'Remove the four lines of red Custom Configurations text. Keep the cabinet, hardware, and lower-right branding.',
  'Remove the stacked red words. Preserve both columns, the parcel doors, and every original numbered tag.',
  'Remove the stacked red words from the tall cabinet. Keep the door seams and leave the corner logo alone.',
] as const;

describe('readMarkRemovalRequest', () => {
  it.each(CORNER_LOGO_PROMPTS)('reads “%s” as the same corner-logo repair as its first sentence', words => {
    const request = readMarkRemovalRequest(words);
    expect(request).toEqual({ target: 'logo', corner: 'bottom-right', cornerOnly: true, red: false, supported: true });
    // The repair is a function of the photo and this reading, so an equal reading is a byte-identical patch.
    expect(request).toEqual(readMarkRemovalRequest(words.split('. ')[0]!));
  });

  it.each(PROTECTION_PROMPTS)('does not read “%s” as a local repair', words => {
    expect(readMarkRemovalRequest(words)?.supported ?? false).toBe(false);
  });

  it.each([
    // A keep list that names a mark could name the mark the repair erases.
    'Remove the lower-right Mailboxes logo. Keep the door text and the lock.',
    'Remove the lower-right Mailboxes logo. Keep the lettering on the plate.',
    'Remove the lower-right Mailboxes logo. Keep the words on the door.',
    'Remove the lower-right Mailboxes logo. Keep the writing, caption and tagline.',
    'Remove the lower-right Mailboxes logo. Preserve the other logos.',
    'Remove the lower-right Mailboxes logo. Keep the wordmark and slogan.',
    'Remove the lower-right Mailboxes logo. Keep the badge, emblem and sticker.',
    'Remove the lower-right Mailboxes logo. Keep the watermark.',
    // A keep list that names a place could overlap the repair.
    'Remove the lower-right Mailboxes logo. Keep the top-left corner.',
    'Remove the lower-right Mailboxes logo. Keep the lower margin.',
    'Remove the lower-right Mailboxes logo. Keep the bottom of the cabinet.',
    'Remove the lower-right Mailboxes logo. Keep the right edge and the background.',
    // A second edit is not a protection.
    'Remove the lower-right Mailboxes logo. Keep the lock and brighten the doors.',
    'Remove the lower-right Mailboxes logo. Keep the lock and make it warmer.',
    'Remove the lower-right Mailboxes logo. Keep the lock and remove the stain.',
    'Remove the lower-right Mailboxes logo. Keep the lock, then crop it square.',
    'Remove the lower-right Mailboxes logo. Keep the lock. Leave the doors.',
    'Remove the lower-right Mailboxes logo. Keep the lock; sharpen the doors.',
    // Only known product parts may be set aside: an unknown word can hide a second edit or protect a mark.
    'Remove the bottom-right logo. Keep the image sharper and brighter.',
    'Remove the bottom-right logo. Keep the doors whiter.',
    'Remove the bottom-right logo, keep the colours more vivid.',
    'Remove the bottom-right logo. Leave out the reflection.',
    'Remove the text. Keep the brand name.',
    'Remove the text. Keep the company name and phone number.',
    'Remove the text. Keep the signage.',
    'Remove the text. Keep the graphics.',
    'Remove the watermark. Keep the decal.',
    'Remove the bottom-right logo. Keep the print on the door.',
    'Remove the lower-right Mailboxes logo. Keep the name and the lock.',
    'Remove the lower-right Mailboxes logo. Keep the price tags.',
    'Remove the lower-right Mailboxes logo. Keep its edges.',
    'Remove the lower-right Mailboxes logo. Keep the constructor.',
  ])('refuses the keep strip for “%s”', words => {
    expect(readMarkRemovalRequest(words)?.supported ?? false).toBe(false);
  });

  it('reads a position margin as the corner it names', () => {
    expect(readMarkRemovalRequest('Remove the logo in the lower-right margin')).toEqual(
      { target: 'logo', corner: 'bottom-right', cornerOnly: true, red: false, supported: true });
    expect(readMarkRemovalRequest('remove the watermark from the top-left margin of the photo')).toMatchObject(
      { target: 'watermark', corner: 'top-left', supported: true });
  });

  it('keeps the earlier keep-the-rest clause and the marked-area reading', () => {
    expect(readMarkRemovalRequest('Remove the little logo in the bottom right. Keep the rest of the locker photo exactly the same.'))
      .toMatchObject({ target: 'logo', corner: 'bottom-right', supported: true });
    expect(readMarkRemovalRequest('Remove this. Keep everything else unchanged', { markedArea: true })).toMatchObject({ supported: true });
    // A product-part keep list is set aside only for a named mark; with a brushed area it still reads as before.
    expect(readMarkRemovalRequest('Remove this. Keep the lock', { markedArea: true })).toBeNull();
    expect(readMarkRemovalRequest('Remove this. Keep the text', { markedArea: true })?.supported ?? false).toBe(false);
  });
});
