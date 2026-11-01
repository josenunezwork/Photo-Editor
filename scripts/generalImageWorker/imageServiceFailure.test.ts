import { describe, expect, it } from 'vitest';
import { imageFailureForStatus } from './imageServiceFailure';

describe('image service failures', () => {
  it.each([[402, 'billing'], [401, 'auth'], [403, 'auth'], [404, 'model-unavailable'], [429, 'rate'], [400, 'input'], [413, 'input'], [500, 'unknown']] as const)('classifies HTTP %i without provider text', (status, kind) => {
    const failure = imageFailureForStatus(status);
    expect(failure.kind).toBe(kind);
    expect(failure.dispatch).toBe('sent');
    expect(failure.message).toBe('The image service request failed.');
  });
});
