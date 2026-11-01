// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { GeneralImageMethodLocalization } from './GeneralImageMethodLocalization';
import { GENERAL_IMAGE_METHOD_LOCALIZATION_COPY as COPY } from './generalImageMethodLocalizationCopy';
import { GENERAL_IMAGE_METHODS_COPY as METHOD_COPY } from './generalImageMethodsCopy';

afterEach(cleanup);
const preparation = { kind: 'sam-text', model: { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'fixed-1' }, queryParts: [{ kind: 'literal', text: '<img src=x> ' }, { kind: 'parameter', name: 'target' }], matches: 'all-complete', target: 'outside' } as const;
const method = { definition: { schema: 'general-image-method-v3', regionPreparation: preparation } } as unknown as GeneralImageMethodVersion;

describe('method localization intent', () => {
  it('shows frozen query, match and target intent with inert parameter placeholders', () => {
    render(<GeneralImageMethodLocalization method={method} />);
    expect(screen.getByText(COPY.meaning)).toBeTruthy();
    expect(screen.getByText(METHOD_COPY.parameterPlaceholder('target'))).toBeTruthy();
    expect(screen.getByText(COPY.matches['all-complete'])).toBeTruthy();
    expect(screen.getByText(COPY.target.outside)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });
  it('adds no localization claim to a historical method', () => {
    render(<GeneralImageMethodLocalization method={{ definition: { schema: 'general-image-method-v1' } } as unknown as GeneralImageMethodVersion} />);
    expect(screen.queryByText(COPY.title)).toBeNull();
  });
});
