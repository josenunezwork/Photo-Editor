import { describe, expect, it } from 'vitest';

import { textCommitRefusalMessage, textEditUpdatedMessage, textInputRefusalMessage } from './textEditCopy';

describe('text edit copy', () => {
  it('keeps distinct input, capacity, and stale refusal copy in one module', () => {
    expect(textInputRefusalMessage('unsupported-input-type')).toBe('This text input is not supported here. The draft was restored.');
    expect(textCommitRefusalMessage('run-cap-exceeded')).toBe('This edit would exceed the text layer style limit. The draft is still open.');
    expect(textCommitRefusalMessage('content-stale')).toBe('The text changed while you were editing. Review the draft and try again.');
    expect(textEditUpdatedMessage('Title')).toBe('Updated “Title”.');
  });
});
