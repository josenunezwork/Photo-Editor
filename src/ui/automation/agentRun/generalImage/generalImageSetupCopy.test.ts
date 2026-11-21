import { expect, it } from 'vitest';
import { GENERAL_IMAGE_PROGRESS_COPY as PROGRESS, GENERAL_IMAGE_SETUP_COPY as SETUP } from './generalImageSetupCopy';

it('keeps setup and progress labels free of internal nouns and uses a Unicode ellipsis', () => {
  const copy = [
    ...Object.values(SETUP), ...Object.values(PROGRESS), ...Object.values(PROGRESS.stage),
    ...Object.values(SETUP.engineStart), ...Object.values(SETUP.engineRestart),
    PROGRESS.request(1, 3), PROGRESS.attemptEntry(1, 'experiment', 'candidate'),
    PROGRESS.attemptDraft('1'), PROGRESS.attemptNote('Critics check candidates across tasks.'),
  ];
  for (const value of copy) {
    if (typeof value === 'string') expect(value).not.toMatch(/\b(?:candidates?|critics?|tasks?)\b|\.{3}/i);
  }
  expect(SETUP.setup).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
  expect(SETUP.engineReconnecting.endsWith('…')).toBe(true);
});
