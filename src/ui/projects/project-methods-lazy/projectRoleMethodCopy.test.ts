import { describe, expect, it } from 'vitest';

import { RECORDED_HOLD_REASON_COPY } from '@/lib/automation/recorded/recordedAutomationCopy';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';

describe('PROJECT_ROLE_METHOD_COPY (Run Automation review)', () => {
  it('uses the menu name, not saved edit or method', () => {
    expect(COPY.heading).toBe('Run Automation');
    expect(COPY.exportMethod).toBe('Save to File…');
    expect(JSON.stringify([COPY.heading, COPY.open, COPY.selectMethod, COPY.save, COPY.description])).not.toMatch(/method|saved edit/i);
  });
  it('hides the version until there is a second one', () => {
    expect(COPY.method('My automation', 1)).toBe('My automation');
    expect(COPY.method('My automation', 2)).toBe('My automation · Version 2');
  });
  it('gives one plain reason per held photo and no confidence', () => {
    expect('confidence' in COPY).toBe(false);
    expect(COPY.reasons(['required-role-missing', 'subject-unreliable'])).toBe("Couldn't find the product's outline.");
    expect(COPY.reasons(['person-detected'])).toMatch(/person/);
  });
  it('gives every reason code the role runner can emit a sentence, never the code', () => {
    const codes = [
      'people-unchecked', 'person-detected', 'outside-matte-delta', 'required-role-missing', 'subject-unreliable',
      'more-than-one-product', 'place-outside', 'place-too-small',
      'operation-not-supported', 'output-size-mismatch', 'enlargement-exceeded', 'no-measured-change',
      'source-unavailable', 'render-unavailable', 'tone-set-unavailable', 'tone-check-unsupported',
      'method-not-approved', 'outside-set-median:exposureLog2', 'measurement-missing:exposureLog2',
      'outside-approved-range:fill',
    ];
    for (const code of codes) {
      const text = COPY.reason(code);
      expect(text, code).toMatch(/^[A-Z].*\.$/);
      expect(text, code).not.toMatch(/[a-z]-[a-z]|exposureLog2|:/);
    }
    expect(COPY.reason('more-than-one-product')).toBe(`${RECORDED_HOLD_REASON_COPY['more-than-one-product']}.`);
    expect(COPY.reason('place-outside')).toBe(`${RECORDED_HOLD_REASON_COPY['box-outside']}.`);
    expect(COPY.reason('place-too-small')).toBe(`${RECORDED_HOLD_REASON_COPY['box-too-thin']}.`);
    expect(COPY.reason('outside-set-median:exposureLog2')).toBe('Brightness differs from the rest of the set.');
    expect(COPY.reason('tone-set-unavailable')).toBe('Brightness could not be matched across these photos.');
    expect(COPY.reason('method-not-approved')).toBe('Approve the samples again before checking photos.');
  });
  it('says where a stopped batch ended', () => {
    expect(COPY.stoppedAfter(4, 12)).toBe('Stopped after 4 of 12 photos.');
  });
  it('names the list buttons plainly and hints how to save', () => {
    expect(COPY.saveQueue).toBe('Save This List');
    expect(COPY.openQueue).toBe('Open a Saved List…');
    expect(COPY.saveHint).toBe('Approve at least one sample to save.');
    expect(COPY.batchScope(8, 2)).toBe('Checks 8 photos in this project, including your 2 samples.');
    expect(COPY.batchScope(8, 0)).toBe('Checks 8 photos in this project.');
    expect(COPY.batchScopeSelected(3, 1)).toBe('Checks 3 selected photos, including your sample.');
    // Also shown when a selection holds only photos that can't be read, so it can't speak for the project.
    expect(COPY.batchNone).toBe('There are no photos to check.');
    expect(COPY.summary(6, 0)).toBe('6 of 6 ready');
    expect(COPY.summary(4, 2)).toBe('4 of 6 ready · 2 held for review');
  });
});
