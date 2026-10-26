import { describe, expect, it } from 'vitest';

import { GENERAL_IMAGE_QUALIFICATION_FIXTURES } from './fixtures';
import { createQualificationCanvasStub, expectedFixtureProgram, fixtureReceipt, qualificationFixtureAssets, qualificationProviderResponse } from './harness';

describe('general image qualification harness helpers', () => {
  it('turns each frozen fixture into bounded admitted assets and an independent receipt', () => {
    for (const fixture of GENERAL_IMAGE_QUALIFICATION_FIXTURES) {
      expect(qualificationFixtureAssets(fixture).map(asset => asset.id)).toEqual(expect.arrayContaining(['source']));
      expect(expectedFixtureProgram(fixture)).toContain('def edit(images, context):');
      expect(fixtureReceipt(fixture, fixture.expected).oracle.passed).toBe(true);
    }
  });

  it('records bounded HTTP diagnostics without raw provider fields', () => {
    expect(qualificationProviderResponse(401, { error: { code: 'invalid_api_key', message: 'secret input', param: 'secret key' } })).toEqual({ status: 401, errorCode: 'invalid_api_key' });
    expect(qualificationProviderResponse(400, { error: { code: 'private-code-sentinel', message: 'private-message-sentinel' } })).toEqual({ status: 400, errorCode: 'other' });
    expect(qualificationProviderResponse(200, { output: 'private-output-sentinel' })).toEqual({ status: 200, errorCode: null });
  });

  it('records only one explicit publication under the fixed native-binding witness', async () => {
    const canvas = createQualificationCanvasStub(); const fixture = GENERAL_IMAGE_QUALIFICATION_FIXTURES[0];
    const pixels = qualificationFixtureAssets(fixture)[0]!;
    const binding = { documentId: 'qualification-document', revision: 1, generation: 1 };
    await expect(canvas.port.publish({ binding, pixels, name: 'candidate', form: 'replacement', signal: new AbortController().signal })).resolves.toMatchObject({ status: 'published' });
    await expect(canvas.port.publish({ binding, pixels, name: 'candidate', form: 'replacement', signal: new AbortController().signal })).resolves.toEqual({ status: 'invalid' });
  });
});
