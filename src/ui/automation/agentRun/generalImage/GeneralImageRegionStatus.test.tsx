// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeneralImagePreview } from '@/lib/automation/generalImage/types';
import type { GeneralImageRegionCapability, GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import { GeneralImageRegionStatus } from './GeneralImageRegionStatus';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';

afterEach(cleanup);

const capabilities: readonly GeneralImageRegionCapability[] = [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }, { promptKind: 'text', scoreKind: 'detector-confidence' }] }];
const region: GeneralImageRegionReference = { id: 'region-1', taskId: 'task-1', intentEpoch: 2, sourceAssetId: 'source', sourceSha256: 'b'.repeat(64), maskSha256: 'c'.repeat(64), width: 100, height: 80, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), version: 2, bounds: { x: 5, y: 7, width: 30, height: 20 }, coverage: 0.2, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: 'region-1' };
const preview: GeneralImagePreview = { assetId: 'region-1', role: 'region', dataUrl: 'data:image/png;base64,AAAA', width: 100, height: 80 };

describe('GeneralImageRegionStatus', () => {
  it('shows factual region progress without presenting a score as correctness', () => {
    render(<GeneralImageRegionStatus regions={[region]} capabilities={capabilities} activeRequest={{ kind: 'region', startedAt: 1 }} previews={[preview]} />);
    expect(screen.getByRole('region', { name: COPY.regions })).toBeTruthy();
    expect(screen.getByText(COPY.regionName(1))).toBeTruthy();
    expect(screen.queryByText(/refinement/i)).toBeNull();
    expect(screen.getByText(COPY.modelRegion)).toBeTruthy();
    expect(screen.getByRole('img', { name: COPY.regionOverlay(region.id) })).toBeTruthy();
    expect(screen.queryByText('0.9')).toBeNull();
  });

  it('keeps an admitted region preview visible locally without an external sharing grant', () => {
    render(<GeneralImageRegionStatus regions={[region]} capabilities={capabilities} activeRequest={null} previews={[preview]} />);
    expect(screen.getByRole('img', { name: COPY.regionOverlay(region.id) })).toBeTruthy();
  });

  it('does not describe sibling result versions as refinement counts', () => {
    render(<GeneralImageRegionStatus regions={[region, { ...region, id: 'region-2', version: 3, overlayPreviewId: null }, { ...region, id: 'region-3', version: 4, overlayPreviewId: null }]} capabilities={capabilities} activeRequest={null} previews={[preview]} />);
    expect(screen.getByText(COPY.regionName(3))).toBeTruthy();
    expect(screen.queryByText(/refinement/i)).toBeNull();
  });

  it('does not render an invalidated preview handle as though it still describes the region', () => {
    render(<GeneralImageRegionStatus regions={[region]} capabilities={capabilities} activeRequest={null} previews={[{ ...preview, assetId: 'other-region' }]} />);
    expect(screen.queryByRole('img', { name: COPY.regionOverlay(region.id) })).toBeNull();
    expect(screen.getByText(COPY.regionOverlayUnavailable)).toBeTruthy();
  });

  it('marks a derived region without inventing model confidence', () => {
    const derived: GeneralImageRegionReference = { ...region, provenance: 'derived', modelId: 'derived', checkpointSha256: null, score: null, scoreKind: null, parentIds: ['region-parent'], overlayPreviewId: null };
    render(<GeneralImageRegionStatus regions={[derived]} capabilities={capabilities} activeRequest={null} />);
    expect(screen.getByText(COPY.derivedRegion)).toBeTruthy();
    expect(screen.queryByText('0.9')).toBeNull();
  });

  it('shows detected and inferred counts when a detection union carries provenance', () => {
    const withProvenance: GeneralImageRegionReference = {
      ...region,
      scoreKind: 'detector-confidence',
      detectionUnion: {
        basis: 'all-instances',
        instances: 47,
        detectedCount: 43,
        inferredCount: 4,
        inferredRects: [
          { x: 1, y: 1, width: 4, height: 4 },
          { x: 10, y: 1, width: 4, height: 4 },
          { x: 20, y: 1, width: 4, height: 4 },
          { x: 30, y: 1, width: 4, height: 4 },
        ],
      },
    };
    render(<GeneralImageRegionStatus regions={[withProvenance]} capabilities={capabilities} activeRequest={null} previews={[preview]} />);
    expect(screen.getByText(COPY.regionProvenanceSummary(43, 4))).toBeTruthy();
  });
});
