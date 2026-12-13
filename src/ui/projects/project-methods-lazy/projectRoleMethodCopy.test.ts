import { describe, expect, it } from 'vitest';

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
  it('names the list buttons plainly and hints how to save', () => {
    expect(COPY.saveQueue).toBe('Save This List');
    expect(COPY.openQueue).toBe('Open a Saved List…');
    expect(COPY.saveHint).toBe('Approve at least one sample to save.');
    expect(COPY.batchScope(8)).toBe('Checking 8 photos in this project, not counting the samples.');
  });
});
