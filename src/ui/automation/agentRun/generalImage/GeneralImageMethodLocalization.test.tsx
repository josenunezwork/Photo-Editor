// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { GeneralImageMethodLocalization } from './GeneralImageMethodLocalization';
import { GENERAL_IMAGE_METHOD_LOCALIZATION_COPY as COPY } from './generalImageMethodLocalizationCopy';
import { GENERAL_IMAGE_METHODS_COPY as METHOD_COPY } from './generalImageMethodsCopy';

afterEach(cleanup);
const preparation = { kind: 'sam-text', model: { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'fixed-1' }, queryParts: [{ kind: 'literal', text: '<img src=x> ' }, { kind: 'parameter', name: 'target' }], matches: 'all-complete', target: 'outside' } as const;
const method = { definition: { schema: 'general-image-method-v3', regionPreparation: preparation } } as unknown as GeneralImageMethodVersion;

describe('method localization intent', () => {
  it('distinguishes source-only segmentation and canonical ordinary reference from collection PNG intake', () => {
    const v4 = { definition: { schema: 'general-image-method-v4', regionPreparation: preparation } } as unknown as GeneralImageMethodVersion;
    render(<GeneralImageMethodLocalization method={v4} />);
    expect(screen.getByText(COPY.preparedReference)).toBeTruthy();
    expect(screen.getByText(COPY.canonicalReference)).toBeTruthy();
    expect(screen.getByText(COPY.referenceReview)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('shows frozen query, match and target intent with inert parameter placeholders', () => {
    render(<GeneralImageMethodLocalization method={method} />);
    expect(screen.getByText(COPY.meaning)).toBeTruthy();
    expect(screen.queryByText(COPY.preparedReference)).toBeNull();
    expect(screen.getByText(METHOD_COPY.parameterPlaceholder('target'))).toBeTruthy();
    expect(screen.getByText(COPY.matches['all-complete'])).toBeTruthy();
    expect(screen.getByText(COPY.target.outside)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });
  it('shows each V5 recipe group and separately identifies complete recorded census metadata', async () => {
    const fixture = await createGeneralImageSupportSetFixture([2, 2, 2]);
    const view = render(<GeneralImageMethodLocalization method={fixture.version} observedPreparation={fixture.summary} />);
    expect(screen.getByText(COPY.supportSet)).toBeTruthy();
    expect(screen.getByText(COPY.supportTarget.outside)).toBeTruthy();
    for (const group of fixture.summary.groups) {
      expect(screen.getByText(COPY.group(group.name))).toBeTruthy();
      expect(screen.getByText(COPY.groupCensus(group.name, group.returnedCount))).toBeTruthy();
    }
    expect(screen.getByText(COPY.observedMeaning)).toBeTruthy();
    expect(screen.getByText(COPY.accounting(8, 8, 11))).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    const reused = { ...fixture.summary, supportOrigin: 'same-task-reuse' as const, completedOperations: 0, chargedRegionOperations: 0, registeredRegions: 0 };
    view.rerender(<GeneralImageMethodLocalization method={fixture.version} observedPreparation={reused} />);
    expect(screen.getByText(COPY.reused)).toBeTruthy();
    expect(screen.getByText(COPY.accounting(0, 0, 0))).toBeTruthy();
    expect(screen.getByText(COPY.originAccounting(8, 11))).toBeTruthy();
    view.rerender(<GeneralImageMethodLocalization method={fixture.version} observedPreparation={{ ...fixture.summary, methodContentDigest: '0'.repeat(64) }} />);
    expect(screen.queryByRole('region', { name: COPY.observed })).toBeNull();
    view.rerender(<GeneralImageMethodLocalization method={fixture.version} />);
    expect(screen.queryByRole('region', { name: COPY.observed })).toBeNull();
  });
  it('adds no localization claim to a historical method', () => {
    render(<GeneralImageMethodLocalization method={{ definition: { schema: 'general-image-method-v1' } } as unknown as GeneralImageMethodVersion} />);
    expect(screen.queryByText(COPY.title)).toBeNull();
  });
});
