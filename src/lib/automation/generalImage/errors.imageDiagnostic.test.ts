import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION as revision, GeneralImageImageServiceError, parseGeneralImageImageResponseDiagnostic, parseGeneralImageImageServiceFailure } from './errors';
const failure = { code: 'image-service-failed', kind: 'invalid', dispatch: 'sent' };
const geometry = { revision, reason: 'image-geometry' as const, expectedWidth: 1024, expectedHeight: 768, observedWidth: 768, observedHeight: 1024 };
describe('closed image response diagnostics', () => {
  it('admits only closed response stages or exact bounded geometry', () => {
    for (const reason of ['response-json', 'response-envelope', 'image-count', 'image-mime', 'image-encoding', 'jpeg-profile', 'image-decode']) {
      const value = { revision, reason }; expect(parseGeneralImageImageResponseDiagnostic(value)).toEqual(value);
      expect(parseGeneralImageImageResponseDiagnostic({ ...value, expectedWidth: 1 })).toBeNull();
    }
    expect(parseGeneralImageImageResponseDiagnostic(geometry)).toEqual(geometry);
    expect(parseGeneralImageImageResponseDiagnostic({ ...geometry, expectedWidth: 1, observedHeight: 65535 })).not.toBeNull();
    for (const field of ['expectedWidth', 'expectedHeight', 'observedWidth', 'observedHeight']) {
      for (const bad of [0, -1, 65536, 1.5, NaN, Infinity, '1024', null, undefined]) expect(parseGeneralImageImageResponseDiagnostic({ ...geometry, [field]: bad })).toBeNull();
      const missing = { ...geometry } as Record<string, unknown>; delete missing[field]; expect(parseGeneralImageImageResponseDiagnostic(missing)).toBeNull();
    }
  });
  it('rejects raw text, content, unrecognized revisions, extras and accessor payloads', () => {
    for (const value of [null, [], 'image-decode', { revision, reason: 'raw-provider-error' }, { revision: 'unknown', reason: 'image-decode' }, { revision, reason: 'image-geometry' }, { ...geometry, message: 'secret' }, { revision, reason: 'image-decode', url: 'https://provider.example/' }, { revision, reason: 'image-decode', apiKey: 'private' }, { revision, reason: 'image-decode', image: 'x'.repeat(100_000) }]) expect(parseGeneralImageImageResponseDiagnostic(value)).toBeNull();
    const payload = Object.defineProperty({ revision }, 'reason', { enumerable: true, get: () => { throw new Error('must not run'); } });
    expect(parseGeneralImageImageResponseDiagnostic(payload)).toBeNull();
  });
  it('admits closed finishReason and bounded stepSummary only on response-envelope and image-count diagnostics', () => {
    for (const reason of ['response-envelope', 'image-count'] as const) {
      const withSummary = { revision, reason, finishReason: 'MAX_TOKENS', stepSummary: 'status=incomplete;model=match;steps=2(thought:1,model_output:1[text:1]);out=782' };
      expect(parseGeneralImageImageResponseDiagnostic(withSummary)).toEqual(withSummary);
      const summaryOnly = { revision, reason, stepSummary: 'status=completed;model=mismatch;steps=0' };
      expect(parseGeneralImageImageResponseDiagnostic(summaryOnly)).toEqual(summaryOnly);
      for (const bad of [
        { revision, reason, finishReason: 'AIzaSyFakeSecretKey1234' },
        { revision, reason, finishReason: 'raw prose with spaces' },
        { revision, reason, stepSummary: 'https://provider.example/secret' },
        { revision, reason, stepSummary: 'contains spaces' },
        { revision, reason, stepSummary: 'a'.repeat(161) },
        { revision, reason, finishReason: undefined },
      ]) {
        expect(parseGeneralImageImageResponseDiagnostic(bad)).toBeNull();
      }
    }
    for (const reason of ['response-json', 'image-mime', 'image-encoding', 'jpeg-profile', 'image-decode'] as const) {
      expect(parseGeneralImageImageResponseDiagnostic({ revision, reason, finishReason: 'STOP' })).toBeNull();
      expect(parseGeneralImageImageResponseDiagnostic({ revision, reason, stepSummary: 'status=completed;steps=0' })).toBeNull();
    }
  });
  it('preserves legacy failure shape and rejects malformed optional diagnostics rather than stripping them', () => {
    expect(parseGeneralImageImageServiceFailure(failure)).toEqual(failure);
    expect(parseGeneralImageImageServiceFailure(failure)).not.toHaveProperty('diagnostic');
    expect(parseGeneralImageImageServiceFailure({ ...failure, diagnostic: geometry })).toEqual({ ...failure, diagnostic: geometry });
    for (const diagnostic of [null, undefined, 'bad', { ...geometry, secret: 'text' }]) expect(parseGeneralImageImageServiceFailure({ ...failure, diagnostic })).toBeNull();
    expect(parseGeneralImageImageServiceFailure({ ...failure, message: 'raw error' })).toBeNull();
    expect(new GeneralImageImageServiceError('invalid', 'sent')).not.toHaveProperty('diagnostic');
    expect(new GeneralImageImageServiceError('invalid', 'sent', geometry).diagnostic).toEqual(geometry);
  });
});

it('admits only closed actionable image failure reasons', () => {
  const value = { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'token-count-rejected' };
  expect(parseGeneralImageImageServiceFailure(value)).toEqual(value);
  expect(parseGeneralImageImageServiceFailure({ ...value, reason: 'PRIVATE PROVIDER TEXT' })).toBeNull();
  expect(parseGeneralImageImageServiceFailure({ ...value, message: 'PRIVATE PROVIDER TEXT' })).toBeNull();
});
