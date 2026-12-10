// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { photoMeasurementSourceKey } from '@/lib/library/photoMeasurementCache';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './projectMethodHandBuilt';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { ProjectMethodNeedCheckGroups } from './ProjectMethodNeedCheckGroups';
import * as needCheckModel from './projectMethodNeedCheckModel';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A snapshot photo whose saved measurement found `method` for its subject. */
function project(id: string, method: 'plain-background' | 'local-segmentation'): LibraryProject {
  const ref = {
    id, title: `Photo ${id}`, width: 320, height: 320, layerCount: 1, thumbnail: 'data:image/png;base64,iVBORw0KGgo=', addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}` },
  };
  const key = photoMeasurementSourceKey(ref);
  return { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [{ ...ref, photoMeasurements: { sourceKey: key, fileKey: key, evidence: {
    version: 1, width: 320, height: 320, sharpness: 1, sharpnessRegion: 'subject', noise: 1, hash: '0123456789abcdef',
    exposure: { mean: 0.5, median: 0.5, highlightsClipped: 0, shadowsClipped: 0 },
    colourCast: { red: 0, green: 0, blue: 0, strength: 0 },
    subject: { area: 0.3, x: 0.5, y: 0.5, method },
  } } }] } as LibraryProject;
}

const personRow = (id: string): ProjectMethodResultRow => ({
  ordinal: 0, documentRefId: id, state: 'needs-check', reason: 'Needs check', failure: { failures: ['person-or-animal'] },
});

async function renderCard(method: 'plain-background' | 'local-segmentation') {
  const spy = vi.spyOn(needCheckModel, 'canPointCutoutFix');
  const version = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Review cutouts', request: 'Center the product' });
  render(<ProjectMethodNeedCheckGroups jobId="job-1" project={project('a', method)} lookDefinition={version.definition}
    rows={[personRow('a')]} busy={false} connected={false} terminal />);
  return spy;
}

describe('person-or-animal cards and the click-the-product fix', () => {
  it('offers the click fix on a measured plain backdrop', async () => {
    const spy = await renderCard('plain-background');
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ documentRefId: 'a' }), true, true, expect.anything(), true);
    expect(screen.getByRole('button', { name: REVIEW_COPY.pointCutout })).toBeTruthy();
  });

  it('does not offer it on a busy backdrop', async () => {
    const spy = await renderCard('local-segmentation');
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ documentRefId: 'a' }), false, true, expect.anything(), true);
    expect(screen.queryByRole('button', { name: REVIEW_COPY.pointCutout })).toBeNull();
  });
});
