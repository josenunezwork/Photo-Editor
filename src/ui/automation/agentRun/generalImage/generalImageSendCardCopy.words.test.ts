// Money words on the send card: money set aside is "reserved", never "held" (a photo state). Every clause stays.

import { describe, expect, it } from 'vitest';

import { GENERAL_IMAGE_SEND_CARD_COPY } from './generalImageSendCardCopy';

describe('send card money words', () => {
  it('says "reserved" for money set aside and keeps every clause of the disclosure', () => {
    expect(GENERAL_IMAGE_SEND_CARD_COPY.sharedImageServiceDetail('svc', '$0.15')).toBe(
      'Image service: svc (up to $0.15 reserved per image; an empty reply may retry once within your image limit; you pay what the service reports).');
    expect(GENERAL_IMAGE_SEND_CARD_COPY.sharedImageServiceRegionalDetail('svc', '$0.15', '$1.50')).toBe(
      'Image service: svc (up to $0.15 reserved per crop; whole-photo edits require a separate click and reserve up to $1.50; an empty reply may retry once within your image limit; you pay what the service reports).');
  });
});
