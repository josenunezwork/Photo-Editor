import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

import {
  sourceRasterEditSessionBlocksTransientDocument,
  sourceDocumentDraftBlocksTransientDocument,
  liveSessionIsTransientDocument,
} from './spatialContentAwareFill';

describe('opening a transient document', () => {
  it('blocks opening a transient document while the source has an active raster edit session', () => {
    expect(sourceRasterEditSessionBlocksTransientDocument(null, null, null)).toBe(false);
    expect(sourceRasterEditSessionBlocksTransientDocument({ layerId: 'source-layer' }, null, null)).toBe(true);
    expect(sourceRasterEditSessionBlocksTransientDocument(null, { layerId: 'source-layer' }, null)).toBe(true);
    expect(sourceRasterEditSessionBlocksTransientDocument(null, null, { layerId: 'source-layer' })).toBe(true);
  });

  it('blocks source move, transform, opacity, and effect drafts before a transient tab can open', () => {
    expect(sourceDocumentDraftBlocksTransientDocument({ move: false, transform: false, opacityDraft: false, effectDraft: false })).toBe(false);
    expect(sourceDocumentDraftBlocksTransientDocument({ move: true, transform: false, opacityDraft: false, effectDraft: false })).toBe(true);
    expect(sourceDocumentDraftBlocksTransientDocument({ move: false, transform: true, opacityDraft: false, effectDraft: false })).toBe(true);
    expect(sourceDocumentDraftBlocksTransientDocument({ move: false, transform: false, opacityDraft: true, effectDraft: false })).toBe(true);
    expect(sourceDocumentDraftBlocksTransientDocument({ move: false, transform: false, opacityDraft: false, effectDraft: true })).toBe(true);
  });

  it('routes Creative Studio capture through the same complete source-edit fence', () => {
    const source = readFileSync(new URL('../CanvasView.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('const readCreativeStudioEnvironment');
    const end = source.indexOf('const createCreativeStudioReview', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(source.slice(start, end)).toContain('sourceDocumentEditIsActive()');
  });

  it('never disposes a mismatched live source session while tearing down transient resources', () => {
    expect(liveSessionIsTransientDocument('transient', 'transient')).toBe(true);
    expect(liveSessionIsTransientDocument('source', 'transient')).toBe(false);
    expect(liveSessionIsTransientDocument(null, 'transient')).toBe(false);
  });
});
