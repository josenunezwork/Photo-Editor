import { describe, expect, it } from 'vitest';

import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';

import { GENERAL_IMAGE_COMPOUND_QUALIFICATION_FIXTURE, GENERAL_IMAGE_QUALIFICATION_FIXTURES, generalImageQualificationFixtureDigest } from './fixtures';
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

  it('keeps the six-fixture manifest frozen while exposing a separately digested two-step fixture', () => {
    const fixture = GENERAL_IMAGE_COMPOUND_QUALIFICATION_FIXTURE;
    expect(generalImageQualificationFixtureDigest()).toBe('9461464f08efc0bd44c285920d6794b33e27cf8b209f97c1f3a7f82acbc6b332');
    expect(fixture.digest).toBe('5f075d22d2d172a2f83692f9f725430f9dfd0b9b12c5de2e9c249822507be23a');
    expect(fixtureReceipt(fixture.stepOne, fixture.stepOne.expected).oracle.passed).toBe(true);
    expect(fixtureReceipt(fixture.stepTwo, fixture.stepTwo.expected).oracle.passed).toBe(true);
  });

  it('captures the first composite after an opaque overlay and permits the next source revision once', async () => {
    const fixture = GENERAL_IMAGE_COMPOUND_QUALIFICATION_FIXTURE;
    const assets = qualificationFixtureAssets(fixture.stepOne);
    const canvas = createQualificationCanvasStub(assets.find(asset => asset.role === 'source')!);
    const first = await canvas.port.publish({ binding: { documentId: 'qualification-document', revision: 1, generation: 1 }, pixels: encodeGeneralImagePixels(fixture.stepOne.expected.width, fixture.stepOne.expected.height, fixture.stepOne.expected.rgba)!, name: 'opaque', form: 'overlay', signal: new AbortController().signal });
    expect(first).toMatchObject({ status: 'published', form: 'overlay', sourceKey: 'qualification-source-1' });
    const captured = await canvas.port.capture(new AbortController().signal);
    expect(captured).toMatchObject({ binding: { revision: 2 }, sourceKey: 'qualification-source-2' });
    expect(decodeGeneralImagePixels(captured!.asset)).toEqual(fixture.stepOne.expected.rgba);
    const second = await canvas.port.publish({ binding: captured!.binding, pixels: encodeGeneralImagePixels(fixture.stepTwo.expected.width, fixture.stepTwo.expected.height, fixture.stepTwo.expected.rgba)!, name: 'alpha', form: 'replacement', signal: new AbortController().signal });
    expect(second).toMatchObject({ status: 'published', form: 'replacement' });
    await expect(canvas.port.publish({ binding: captured!.binding, pixels: assets[0]!, name: 'duplicate', form: 'replacement', signal: new AbortController().signal })).resolves.toEqual({ status: 'invalid' });
  });
});
