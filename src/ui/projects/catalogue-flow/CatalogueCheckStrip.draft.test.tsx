// @vitest-environment jsdom
import { Profiler } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { CATALOGUE_CHECK_STRIP_COPY as COPY } from './catalogueCheckStripCopy';
import type { CatalogueCheckEntry } from './useCatalogueCheckQueue';

interface Pending { readonly ordinal: number; resolve(value: unknown): void }
const reads = vi.hoisted(() => ({ calls: [] as Pending[] }));
const queue = vi.hoisted(() => ({ entries: [] as unknown[] }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  readMethodCandidate: (_jobId: string, ordinal: number) => new Promise(resolve => { reads.calls.push({ ordinal, resolve }); }),
} }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
// The queue's own reading is covered by the strip's other tests; here it hands over rows that carry drafts.
vi.mock('./useCatalogueCheckQueue', async importOriginal => ({
  ...await importOriginal<typeof import('./useCatalogueCheckQueue')>(),
  useCatalogueCheckQueue: () => ({ entries: queue.entries, unavailable: false, live: false,
    decide: () => null, decideGroup: () => ({ ok: false }), undo: () => 0, beginAsk: () => undefined }),
}));
vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
// jsdom has no 2D canvas; the draft's pixels are not what these tests look at.
Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => null });
const { CatalogueCheckStrip } = await import('./CatalogueCheckStrip');

const entryFor = (ordinal: number, hasCandidate = true) => ({
  row: { ordinal, documentRefId: `p${ordinal}`, state: 'needs-check', reason: null, ...(hasCandidate ? { hasCandidate: true } : {}) },
  group: { kind: 'other', groupKey: `g${ordinal}`, title: 'Held for a check', fix: '' }, detail: null, decidable: true,
}) as unknown as CatalogueCheckEntry;
const candidate = { candidate: { preview: { width: 8, height: 8, rgba: new Uint8Array(8 * 8 * 4) } } };
const photo = (ordinal: number) => ({ id: `p${ordinal}`, title: `Photo ${ordinal}`, width: 640, height: 640, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${ordinal}` } });

/** Every commit's picture row: which photo, and what the draft frame showed in that same commit. */
let commits: { photo: string | null; draft: string | null; label: string | null }[] = [];
const snapshot = () => ({
  photo: document.querySelector('[data-catalogue-check-photo]')?.getAttribute('data-catalogue-check-photo') ?? null,
  draft: document.querySelector('[data-catalogue-check-draft]')?.getAttribute('data-catalogue-check-draft') ?? null,
  label: [COPY.beforeLabel, COPY.originalLabel].find(label => document.querySelector('[data-catalogue-check-photo]')?.textContent?.includes(label)) ?? null,
});
function mount(entries: CatalogueCheckEntry[]) {
  queue.entries = entries;
  const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: entries.map(entry => photo(entry.row.ordinal)) } as unknown as LibraryProject;
  render(<Profiler id="strip" onRender={() => { commits.push(snapshot()); }}>
    <CatalogueCheckStrip project={project} jobId="job" onClose={() => undefined} onOpenFullReview={() => undefined} onPosition={() => undefined} />
  </Profiler>);
}
const settle = async (ordinal: number, value: unknown = candidate) => {
  const call = reads.calls.find(item => item.ordinal === ordinal);
  if (!call) throw new Error(`no read for ${ordinal}`);
  await act(async () => { call.resolve(value); await Promise.resolve(); });
};
const press = (key: string) => act(() => { fireEvent.keyDown(document.activeElement!, { key }); });

beforeEach(() => { reads.calls = []; commits = []; });
afterEach(() => { cleanup(); });

describe('CatalogueCheckStrip: the draft frame holds its place', () => {
  it('keeps the draft frame and the Before label while the draft is read, then fills it', async () => {
    mount([entryFor(0), entryFor(1)]);
    expect(snapshot()).toEqual({ photo: 'p0', draft: 'pending', label: COPY.beforeLabel });
    await settle(0);
    expect(snapshot()).toEqual({ photo: 'p0', draft: 'true', label: COPY.beforeLabel });
    expect(commits.every(commit => commit.draft !== null && commit.label === COPY.beforeLabel)).toBe(true);
  });

  it('moving to the next photo with a draft read ahead renders it in the same commit', async () => {
    mount([entryFor(0), entryFor(1), entryFor(2), entryFor(3)]);
    await settle(0);
    await settle(1);
    await settle(2);
    await settle(3);
    commits = [];
    press('ArrowRight');
    press('ArrowRight');
    press('ArrowLeft');
    const moved = commits.filter(commit => commit.photo !== 'p0');
    expect(moved.length).toBeGreaterThan(0);
    // No commit shows a photo without its draft: no single frame, no Original label, no pending frame.
    expect(commits.every(commit => commit.draft === 'true' && commit.label === COPY.beforeLabel)).toBe(true);
    expect(reads.calls.map(call => call.ordinal).sort()).toEqual([0, 1, 2, 3]);
  });

  it('falls back to the single Original frame when the draft cannot be read', async () => {
    mount([entryFor(0), entryFor(1)]);
    await settle(0, null);
    expect(snapshot()).toEqual({ photo: 'p0', draft: null, label: COPY.originalLabel });
  });

  it('a photo without a draft never shows the draft frame', async () => {
    mount([entryFor(0, false), entryFor(1)]);
    await settle(1);
    expect(commits.every(commit => commit.draft === null && commit.label === COPY.originalLabel)).toBe(true);
    commits = [];
    press('ArrowRight');
    expect(snapshot()).toEqual({ photo: 'p1', draft: 'true', label: COPY.beforeLabel });
    press('ArrowRight');
    expect(snapshot()).toEqual({ photo: 'p0', draft: null, label: COPY.originalLabel });
  });
});

describe('CatalogueCheckStrip: the pending draft frame', () => {
  it('holds the sheen while the draft is read and drops it once the pixels arrive', async () => {
    mount([entryFor(0)]);
    const frame = () => document.querySelector('[data-catalogue-check-draft]')!;
    expect(frame().getAttribute('data-catalogue-check-draft')).toBe('pending');
    expect(frame().querySelector('[data-skeleton-sheen]')).toBeTruthy();
    await settle(0);
    expect(frame().getAttribute('data-catalogue-check-draft')).toBe('true');
    expect(frame().querySelector('[data-skeleton-sheen]')).toBeNull();
  });
});
