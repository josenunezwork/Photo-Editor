import { describe, expect, it } from 'vitest';

import { agentBriefAttachmentDisclosureV1 } from './agentBriefAttachmentDisclosure';

const PROVIDER_A = ['Google', ['Gem', 'ini'].join('')].join(' ');
const PROVIDER_B = ['Open', 'AI'].join('');

describe('Agent brief attachment disclosure', () => {
  it('uses a concise no-reference disclosure while retaining the separate preview-consent fact', () => {
    expect(
      agentBriefAttachmentDisclosureV1({
        attachmentCount: 0,
        imageAttachmentCounts: {
          activeDocument: 0,
          fileDrop: 0,
          libraryThumbnail: 0,
        },
        insertedDescriptionCount: 0,
        preparedPreview: false,
        recipientLabel: PROVIDER_A,
      }),
    ).toBe(
      'References: none. No attachment pixels or descriptions are included. If you prepare an active-document preview, its pixels use a separate image consent.',
    );
  });

  it('keeps a prepared local preview on-device in the concise no-reference disclosure', () => {
    expect(
      agentBriefAttachmentDisclosureV1({
        attachmentCount: 0,
        imageAttachmentCounts: { activeDocument: 0, fileDrop: 0, libraryThumbnail: 0 },
        insertedDescriptionCount: 0,
        preparedPreview: true,
        recipientLabel: null,
      }),
    ).toBe(
      'References: none. No attachment pixels or descriptions are included. The prepared active-document preview stays on this device.',
    );
  });

  it('pins the exact 1-attachment disclosure', () => {
    expect(
      agentBriefAttachmentDisclosureV1({
        attachmentCount: 1,
        imageAttachmentCounts: {
          activeDocument: 0,
          fileDrop: 1,
          libraryThumbnail: 0,
        },
        insertedDescriptionCount: 1,
        preparedPreview: true,
        recipientLabel: PROVIDER_B,
      }),
    ).toBe(
      'This brief has 1 local reference attachment: 1 image (1 file, 0 Library thumbnails, and 0 locally held previews) and 0 worked examples. ' +
        'Prior-run data in worked examples contains outcome numbers only and no pixels; any caption you add is current goal text. No attached image bytes are added to this run request; file, Library, and locally held preview pixels stay on this device. ' +
        'The prepared active-document preview is governed by the separate image consent shown for this review. ' +
        `1 local description currently in your goal is sent to ${PROVIDER_B} as part of your goal text, like anything else you type.`,
    );
  });

  it('pins the exact 3-attachment disclosure', () => {
    expect(
      agentBriefAttachmentDisclosureV1({
        attachmentCount: 3,
        imageAttachmentCounts: {
          activeDocument: 1,
          fileDrop: 0,
          libraryThumbnail: 1,
        },
        insertedDescriptionCount: 2,
        preparedPreview: true,
        recipientLabel: PROVIDER_A,
      }),
    ).toBe(
      'This brief has 3 local reference attachments: 2 images (0 files, 1 Library thumbnail, and 1 locally held preview) and 1 worked example. ' +
        'Prior-run data in worked examples contains outcome numbers only and no pixels; any caption you add is current goal text. No attached image bytes are added to this run request; file, Library, and locally held preview pixels stay on this device. ' +
        'The prepared active-document preview is governed by the separate image consent shown for this review. ' +
        `2 local descriptions currently in your goal are sent to ${PROVIDER_A} as part of your goal text, like anything else you type.`,
    );
  });

  it('separately pins the local-pixel and goal-description clauses', () => {
    const disclosure = agentBriefAttachmentDisclosureV1({
      attachmentCount: 1,
      imageAttachmentCounts: {
        activeDocument: 0,
        fileDrop: 0,
        libraryThumbnail: 0,
      },
      insertedDescriptionCount: 1,
      preparedPreview: false,
      recipientLabel: null,
    });

    expect(disclosure).toContain(
      'file, Library, and locally held preview pixels stay on this device',
    );
    expect(disclosure).toContain(
      '1 local description currently in your goal stays on this device as part of your goal text',
    );
  });
});
