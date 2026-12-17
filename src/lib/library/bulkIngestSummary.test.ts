import { describe, expect, it } from 'vitest';

import { classifyError } from './bulkIngestSummary';

describe('the reason an imported file was skipped', () => {
  it('asks for a connection when the HEIC decoder did not download', () => {
    const error = Object.assign(new Error('HEIC photos need a one-time download before they open.'), { name: 'HeicDecoderUnavailableError' });
    expect(classifyError(error)).toBe('HEIC photos need an internet connection the first time');
    expect(classifyError(new Error(''))).toBe('could not be read');
  });
});
