import { describe, expect, it } from 'vitest';

import { GENERAL_IMAGE_QUALIFICATION_FIXTURES } from './fixtures';
import { createQualificationCanvasStub, expectedFixtureProgram, fixtureReceipt, qualificationFixtureAssets } from './harness';

describe('general image qualification harness helpers', () => {
  it('turns each frozen fixture into bounded admitted assets and an independent receipt', () => {
    for (const fixture of GENERAL_IMAGE_QUALIFICATION_FIXTURES) {
      expect(qualificationFixtureAssets(fixture).map(asset => asset.id)).toEqual(expect.arrayContaining(['source']));
      expect(expectedFixtureProgram(fixture)).toContain('def edit(images, context):');
      expect(fixtureReceipt(fixture, fixture.expected).oracle.passed).toBe(true);
    }
  });

  it('records only one explicit publication under the fixed native-binding witness', async () => {
    const canvas = createQualificationCanvasStub(); const fixture = GENERAL_IMAGE_QUALIFICATION_FIXTURES[0];
    const pixels = qualificationFixtureAssets(fixture)[0]!;
    const binding = { documentId: 'qualification-document', revision: 1, generation: 1 };
    await expect(canvas.port.publish({ binding, pixels, name: 'candidate', signal: new AbortController().signal })).resolves.toMatchObject({ status: 'published' });
    await expect(canvas.port.publish({ binding, pixels, name: 'candidate', signal: new AbortController().signal })).resolves.toEqual({ status: 'invalid' });
  });
});
