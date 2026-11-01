// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { CollectionSampleOption } from './CollectionSampleOption';
import { COLLECTION_SAMPLE_COPY as COPY } from './collectionSampleCopy';

afterEach(cleanup);
const method = { definition: { artifact: { kind: 'python' } } } as unknown as GeneralImageMethodVersion;
const status = { runtime: 'ready', providerReady: true, provider: 'openai', modelRouting: GENERAL_IMAGE_TEST_POLICY, collection: { version: 'general-image-collection-v1', ready: true }, collectionSelection: { version: 'general-image-collection-sample-trial-v1', ready: true }, imageService: null } as unknown as GeneralImageWorkerStatus;
const census = ['a', 'b'].map((hash, ordinal) => ({ memberId: `member-${ordinal}`, ordinal, name: `Photo ${ordinal}`, status: 'ready', descriptor: { memberId: `member-${ordinal}`, ordinal, sourceIdentity: { originalSha256: hash.repeat(64), sourcePixelDigest: hash.repeat(64), width: 1, height: 1, encodedBytes: 80, decodeRevision: 'general-image-raster-decode-v1' } } })) as unknown as readonly CollectionCensusEntry[];
const budgets = { modelMicros: 20_000_000, imageMicros: 0, totalMicros: 20_000_000 };

describe('initial sample trial choice', () => {
  it('starts unchecked and changes only the draft through an explicit gesture', () => {
    const change = vi.fn();
    render(<CollectionSampleOption status={status} method={method} census={census} budgets={budgets} value={false} disabled={false} onChange={change} />);
    const checkbox = screen.getByLabelText(COPY.option) as HTMLInputElement;
    expect(checkbox.checked).toBe(false); expect(checkbox.disabled).toBe(false);
    expect(change).not.toHaveBeenCalled(); expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(COPY.meaning)).toBeTruthy(); expect(screen.getByText(COPY.coverage)).toBeTruthy();
    fireEvent.click(checkbox); expect(change).toHaveBeenCalledWith(true);
  });
  it('does not infer sample support from the ordinary collection capability', () => {
    render(<CollectionSampleOption status={{ ...status, collectionSelection: undefined }} method={method} census={census} budgets={budgets} value={false} disabled={false} onChange={vi.fn()} />);
    expect((screen.getByLabelText(COPY.option) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(COPY.capabilityUnavailable)).toBeTruthy();
  });
  it('keeps first-eligible available when only duplicate pixels were selected', () => {
    render(<CollectionSampleOption status={status} method={method} census={[census[0]!, { ...census[0]!, memberId: 'duplicate', ordinal: 1 }]} budgets={budgets} value={false} disabled={false} onChange={vi.fn()} />);
    expect((screen.getByLabelText(COPY.option) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(COPY.sampleUnavailable)).toBeTruthy();
  });
  it('does not increase the parent allowance to offer sample selection', () => {
    const low = { modelMicros: 0, imageMicros: 0, totalMicros: 0 };
    render(<CollectionSampleOption status={status} method={method} census={census} budgets={low} value={false} disabled={false} onChange={vi.fn()} />);
    expect((screen.getByLabelText(COPY.option) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(COPY.allowanceUnavailable)).toBeTruthy(); expect(low).toEqual({ modelMicros: 0, imageMicros: 0, totalMicros: 0 });
  });
});
