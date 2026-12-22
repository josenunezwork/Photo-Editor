import { describe, expect, it } from 'vitest';

import { exportTargetValidationError } from '@/lib/export/workspace';

import { contentAwareScaleDocumentChangedMessage } from './contentAwareScaleCopy';
import { PIXEL_EDIT_FAILURE_COPY, selectionApplyFailureMessage } from './pixelEditFailureCopy';

const INTERNAL = /whole-layer|publication|worker|active document|compositor|RGBA|renderer|transaction/i;

describe('messages for an edit that did not happen', () => {
  it('uses no internal words, and says what to do next', () => {
    for (const [name, message] of Object.entries(PIXEL_EDIT_FAILURE_COPY)) {
      expect(message, name).not.toMatch(INTERNAL);
      if (name !== 'cancelled') expect(message, name).toMatch(/try(ing)? again/i);
    }
    expect(contentAwareScaleDocumentChangedMessage).not.toMatch(INTERNAL);
  });

  it('never calls the photo unchanged when the outcome is unknown', () => {
    expect(PIXEL_EDIT_FAILURE_COPY.unconfirmed).toMatch(/^Could not confirm/);
    expect(PIXEL_EDIT_FAILURE_COPY.unconfirmed).not.toMatch(/unchanged|not applied/);
    expect(selectionApplyFailureMessage(true)).toContain('was not applied');
    expect(selectionApplyFailureMessage(false)).toMatch(/^Could not confirm/);
    expect(selectionApplyFailureMessage(false)).not.toMatch(/unchanged|not applied/);
  });

  it('tells a person when it is the photo, not the chosen size, that is too large to export', () => {
    expect(exportTargetValidationError(40_000, 10, 0.1)).toBe('This photo is too large to export on this device.');
    expect(exportTargetValidationError(2_000, 1_341, 8)).toBe('This export size is too large for this device. Choose a smaller size.');
  });
});
