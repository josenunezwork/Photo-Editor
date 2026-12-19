import { describe, expect, it } from 'vitest';

import { CULL_PREVIEW_PERMISSION_DENIED } from './cullPreviewCopy';
import { LINKED_FILE_PERMISSION_DENIED_ERROR, linkedReadFailureMessage, PROJECT_DETAIL_COPY } from './projectDetailCopy';

describe('linkedReadFailureMessage', () => {
  it('names a missing file for both kinds of linked photo', () => {
    const missing = new DOMException('gone', 'NotFoundError');
    expect(linkedReadFailureMessage(missing, 'handle')).toBe(PROJECT_DETAIL_COPY.openLinkedFileMissing);
    expect(linkedReadFailureMessage(missing, 'folder')).toBe(PROJECT_DETAIL_COPY.openLinkedFileMissing);
  });

  it('names refused access for a file handle and lost access for a folder file', () => {
    for (const name of ['NotAllowedError', 'SecurityError']) {
      const refused = new DOMException('no', name);
      expect(linkedReadFailureMessage(refused, 'handle')).toBe(PROJECT_DETAIL_COPY.openLinkedPermissionDenied);
      expect(linkedReadFailureMessage(refused, 'handle', CULL_PREVIEW_PERMISSION_DENIED)).toBe(CULL_PREVIEW_PERMISSION_DENIED);
      expect(linkedReadFailureMessage(refused, 'folder')).toBe(PROJECT_DETAIL_COPY.openLinkedFolderAccessLost);
    }
  });

  it('treats a refused read check as denied permission only for a file handle', () => {
    const refused = new Error(LINKED_FILE_PERMISSION_DENIED_ERROR);
    expect(linkedReadFailureMessage(refused, 'handle')).toBe(PROJECT_DETAIL_COPY.openLinkedPermissionDenied);
    expect(linkedReadFailureMessage(new Error(CULL_PREVIEW_PERMISSION_DENIED), 'handle', CULL_PREVIEW_PERMISSION_DENIED))
      .toBe(CULL_PREVIEW_PERMISSION_DENIED);
    // A folder file is refused this way only where folders cannot be read at all: no access claim.
    expect(linkedReadFailureMessage(refused, 'folder')).toBeNull();
  });

  it('leaves other failures and other sources to the caller', () => {
    expect(linkedReadFailureMessage(new TypeError('broken'), 'handle')).toBeNull();
    expect(linkedReadFailureMessage(new DOMException('gone', 'NotFoundError'), 'snapshot')).toBeNull();
  });
});
