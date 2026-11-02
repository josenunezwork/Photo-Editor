import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION } from '@/lib/automation/generalImage/errors';
import { ImageServiceFailure, imageFailureForStatus } from './imageServiceFailure';

describe('image service failures', () => {
  it.each([[402, 'billing'], [401, 'auth'], [403, 'auth'], [404, 'model-unavailable'], [429, 'rate'], [400, 'input'], [413, 'input'], [500, 'unknown']] as const)('classifies HTTP %i without provider text', (status, kind) => {
    const failure = imageFailureForStatus(status);
    expect(failure.kind).toBe(kind);
    expect(failure.dispatch).toBe('sent');
    expect(failure.message).toBe('The image service request failed.');
  });
});

it('keeps a closed diagnostic separate from the fixed message and accounting fields', () => {
  const diagnostic = { revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, reason: 'jpeg-profile' as const };
  const failure = new ImageServiceFailure('invalid', 'sent', 'Fixed adapter refusal.', diagnostic);
  expect(failure).toMatchObject({ kind: 'invalid', dispatch: 'sent', message: 'Fixed adapter refusal.', diagnostic });
  expect(new ImageServiceFailure('unknown', 'unknown').diagnostic).toBeUndefined();
});
