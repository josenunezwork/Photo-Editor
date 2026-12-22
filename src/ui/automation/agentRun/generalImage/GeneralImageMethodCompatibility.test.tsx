// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { GeneralImageMethodCompatibility } from './GeneralImageMethodCompatibility';
import { GENERAL_IMAGE_METHOD_COMPATIBILITY_COPY as COPY } from './generalImageMethodCompatibilityCopy';

const method: GeneralImageMethodVersion = { methodId: 'method', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null, provenance: { model: 'test', route: 'repair' }, definition: {
  schema: 'general-image-method-v2', name: 'Target edit', purpose: '', appliesWhen: '', excludes: '', guidance: '', parameters: [], referenceSlots: [{ name: 'logo', required: true }],
  artifact: { kind: 'image-service', target: 'region-required', promptParts: [] },
} };
afterEach(cleanup);
describe('method compatibility presentation', () => {
  it('presents absent context as unknown without inventing missing inputs', () => {
    render(<GeneralImageMethodCompatibility method={method} />);
    expect(screen.getByText(`${COPY.title}: ${COPY.state.unknown}`)).toBeTruthy();
    expect(screen.getByText(COPY.reasons['references-unknown'])).toBeTruthy();
    expect(screen.getByText(COPY.reasons['region-unknown'])).toBeTruthy();
    expect(screen.queryByText(COPY.reasons['references-missing'])).toBeNull();
  });
});
