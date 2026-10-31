// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeneralImageRegionCapability, GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import { GeneralImageRegionStatus } from './GeneralImageRegionStatus';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';

afterEach(cleanup);

const capabilities: readonly GeneralImageRegionCapability[] = [{ modelId: 'SAM 2.1', checkpointSha256: 'a'.repeat(64), promptKinds: ['geometric', 'text'], scoreKind: 'predicted-iou' }];
const region: GeneralImageRegionReference = { id: 'region-1', taskId: 'task-1', sourceAssetId: 'source', sourceSha256: 'b'.repeat(64), maskSha256: 'c'.repeat(64), width: 100, height: 80, modelId: 'SAM 2.1', checkpointSha256: 'a'.repeat(64), version: 2, bounds: { x: 5, y: 7, width: 30, height: 20 }, coverage: 0.2, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreview: 'data:image/png;base64,AAAA' };

describe('GeneralImageRegionStatus', () => {
  it('shows factual region progress without presenting a score as correctness', () => {
    render(<GeneralImageRegionStatus regions={[region]} capabilities={capabilities} activeRequest={{ kind: 'region', startedAt: 1 }} sharePreviews />);
    expect(screen.getByRole('region', { name: COPY.regions })).toBeTruthy();
    expect(screen.getByText(COPY.regionName(1))).toBeTruthy();
    expect(screen.getByText(COPY.regionRefined(1))).toBeTruthy();
    expect(screen.getByRole('img', { name: COPY.regionOverlay(region.id) })).toBeTruthy();
    expect(screen.queryByText('0.9')).toBeNull();
  });

  it('keeps region overlays out of the review surface when visual evidence sharing is off', () => {
    render(<GeneralImageRegionStatus regions={[region]} capabilities={capabilities} activeRequest={null} sharePreviews={false} />);
    expect(screen.queryByRole('img', { name: COPY.regionOverlay(region.id) })).toBeNull();
    expect(screen.getByText(COPY.regionOverlayHidden)).toBeTruthy();
  });
});
