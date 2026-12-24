import { expect, it } from 'vitest';
import { GENERAL_IMAGE_ACTIVITY_COPY } from './generalImageLedgerCopy';

it('a paid picture that came back and was dropped is not headed as declined, skipped or failed', () => {
  expect(GENERAL_IMAGE_ACTIVITY_COPY['image-edit-unused']).toBe('Image edit not used');
});
