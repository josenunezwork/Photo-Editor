// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { photoMeasurementSourceKey } from '@/lib/library/photoMeasurementCache';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { CATALOGUE_CHECK_STRIP_COPY as COPY } from './catalogueCheckStripCopy';

const items = vi.hoisted(() => ({ value: [] as unknown[] }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: async () => null,
} }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
const { CatalogueCheckStrip } = await import('./CatalogueCheckStrip');

afterEach(() => { cleanup(); useAutomationJobsStore.setState({ jobs: [] }); });

const head = { headTileDocumentId: 't-0', revisionAtAdd: null, versionCount: 0 };

async function show(failures: string[], method: 'plain-background' | 'local-segmentation', opts: { readonly look?: 'none'; readonly twice?: boolean } = {}) {
  const ref = { id: 'p0', title: 'Photo 0', width: 320, height: 320, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: 't-0' } };
  const key = photoMeasurementSourceKey(ref);
  const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: [{ ...ref, photoMeasurements: { sourceKey: key, fileKey: key, evidence: {
    version: 1, width: 320, height: 320, sharpness: 1, sharpnessRegion: 'subject', noise: 1, hash: '0123456789abcdef',
    exposure: { mean: 0.5, median: 0.5, highlightsClipped: 0, shadowsClipped: 0 },
    colourCast: { red: 0, green: 0, blue: 0, strength: 0 },
    subject: { area: 0.3, x: 0.5, y: 0.5, method },
  } } }] } as unknown as LibraryProject;
  // The same photo listed twice has left the project's method photos (`projectMethodPhotos`).
  if (opts.twice) (project as { documents: unknown[] }).documents.push({ ...project.documents[0]! });
  items.value = [{ jobId: 'job', ordinal: 0, attachmentId: 'm:0', documentRefId: 'p0', startedAt: 1, endedAt: 2, exportCount: 0,
    status: 'skipped', needsCheck: true, skipReason: 'x', methodFailureSourceHead: head, methodFailureJson: JSON.stringify({ failures }) }];
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
    plan: { projectMethod: { versionJson: opts.look === 'none' ? '{}' : JSON.stringify(await sampleTestVersion()), projectCreatedAt: 1,
      targets: [{ documentRefId: 'p0', ...head }] } } } as unknown as AutomationJobRecord] });
  render(<CatalogueCheckStrip project={project} jobId="job" onPosition={vi.fn()} onClose={vi.fn()} onOpenFullReview={vi.fn()} />);
  await screen.findByText(/^Check \d of \d$/);
  return document.querySelector('[data-catalogue-check-strip]')?.textContent ?? '';
}
const fullReview = () => document.querySelector('[data-catalogue-check-full-review]')?.getAttribute('data-catalogue-check-full-review');

describe('CatalogueCheckStrip: the click-the-product fix is the suggested step', () => {
  it('a person-or-animal photo on a plain backdrop points at the click fix', async () => {
    const text = await show(['person-or-animal'], 'plain-background');
    expect(text).toContain('click the product');
    expect(text).toContain('This may show a person or animal');
    expect(fullReview()).toBe('suggested');
    expect(screen.getByRole('button', { name: COPY.fullReviewClickFix })).toBeTruthy();
  });

  it('a person-or-animal photo on a busy backdrop does not, and still says "may"', async () => {
    const text = await show(['person-or-animal'], 'local-segmentation');
    expect(text).not.toContain('click the product');
    expect(text).toContain('This may show a person or animal');
    expect(fullReview()).toBe('true');
  });

  it('an outline-uncertain photo points at the click fix', async () => {
    const text = await show(['not-separated'], 'local-segmentation');
    expect(text).toContain('click the product');
    expect(fullReview()).toBe('suggested');
  });

  const ordinary = (text: string) => {
    expect(text).not.toContain('click the product');
    expect(fullReview()).toBe('true');
    const keys = [...document.querySelectorAll('[data-catalogue-check-action]')].map(node => node.getAttribute('data-catalogue-check-action'));
    expect(keys[0]).toBe('original');
  };

  it('a photo held under a Look that is not a current Look is not sent to a click Review will not offer', async () => {
    ordinary(await show(['not-separated'], 'local-segmentation', { look: 'none' }));
  });

  it('a photo that has left the project\'s method photos is not sent to a click Review will not offer', async () => {
    ordinary(await show(['not-separated'], 'local-segmentation', { twice: true }));
  });
});
