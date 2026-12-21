// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { ProjectGridTile, type ProjectGridTileHost, type ProjectGridTileProps } from './ProjectGridTile';
import { PROJECT_GRID_COPY, PROJECT_GRID_HOLD_REASONS, projectGridHoldReason } from './projectGridCopy';
import { PROJECT_PHOTO_QUERY_COPY } from './projectPhotoQueryCopy';
import { NEED_YOU_REASON_COPY } from './catalogue-flow/needYouCopy';

const reads = vi.hoisted(() => ({ items: [] as unknown[], count: 0 }));
vi.mock('@/lib/automation/project/jobs/database', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/project/jobs/database')>();
  return { ...actual, automationJobsDatabase: { ...actual.automationJobsDatabase,
    listItems: async () => { reads.count += 1; return { items: reads.items, corruptCount: 0 }; },
    readMethodCandidate: async () => null } };
});
vi.mock('./useProjectPhotoLookStates', async importOriginal => ({
  ...await importOriginal<typeof import('./useProjectPhotoLookStates')>(),
  useProjectReadyDraft: (_project: string, _photo: string, ready: boolean) => ready ? 'blob:draft' : null,
}));

const photo = (id: string): LibraryDocumentRef => ({ id, title: `${id}.png`, width: 8, height: 6, layerCount: 1, thumbnail: null,
  addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } });

function job(id: string, photoIds: readonly string[], updatedAt = 1): AutomationJobRecord {
  return { id, createdAt: 1, updatedAt, status: 'completed',
    plan: { kind: 'project-method-v1', target: { kind: 'project', projectId: 'project' },
      projectMethod: { targets: photoIds.map(documentRefId => ({ documentRefId })) } } } as unknown as AutomationJobRecord;
}

function item(ordinal: number, documentRefId: string, failures: readonly string[] | null, skipReason: string | null = null): AutomationJobItem {
  return { jobId: 'run', ordinal, attachmentId: `a${ordinal}`, documentRefId, status: 'skipped', startedAt: 1, endedAt: 2,
    exportCount: 0, skipReason, needsCheck: true,
    ...(failures ? { methodFailureJson: JSON.stringify({ failures }) } : {}) };
}

function renderTile(ref: LibraryDocumentRef, lookState: ProjectGridTileProps['lookState']) {
  const host = { current: null } as { current: ProjectGridTileHost | null };
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  return render(<ProjectGridTile host={host as ProjectGridTileProps['host']} photo={ref} projectId="project" pane={pane as ProjectGridTileProps['pane']}
    selected={false} searchHit={false} tabStop working={false} selectionMode={false} square={false} thumbnailHeight={120}
    triageReason={undefined} preview={null} edited={false} edits={null} lookState={lookState} detailsOpen={false} details={null} />);
}

beforeEach(() => { reads.items = []; reads.count = 0; useAutomationJobsStore.setState({ jobs: [] }); });
afterEach(cleanup);

describe('one state per grid card', () => {
  it('shows no Draft badge on a Ready photo; the caption alone says Ready', () => {
    const { container } = renderTile(photo('ready'), 'ready');
    expect(container.querySelector('[data-project-doc-draft]')?.getAttribute('src')).toBe('blob:draft');
    expect(container.querySelector('[data-project-doc-draft-badge]')).toBeNull();
    expect(container.querySelector('[data-project-look-state="ready"]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates.ready);
    expect(container.textContent).not.toContain('Draft');
  });

  it('shows a needs-check photo\'s short reason on the caption, the full sentence in the tooltip', async () => {
    useAutomationJobsStore.setState({ jobs: [job('run', ['bottle', 'lamp'])] });
    reads.items = [item(0, 'bottle', ['shadow-policy-conflict']), item(1, 'lamp', ['matte-confidence-too-low'])];
    const { container } = renderTile(photo('bottle'), 'needs-check');
    const state = () => container.querySelector('[data-project-look-state="needs-check"]');
    await waitFor(() => expect(state()?.querySelector('[data-project-look-reason]')?.textContent).toBe('Hard shadow'));
    expect(state()?.getAttribute('title')).toBe(projectGridHoldReason(['shadow-policy-conflict'], null).full);
    // The state word stays for a screen reader, and the caption keeps one line.
    expect(state()?.textContent).toBe(`${PROJECT_GRID_COPY.lookStates['needs-check']}: Hard shadow`);
    expect(state()?.querySelector('[data-project-look-reason]')?.className).toContain('truncate');
    expect(reads.count).toBe(1);
  });

  it('draws the reason in place of the plain dot once it is read, and keeps the dot until then', async () => {
    useAutomationJobsStore.setState({ jobs: [job('run', ['bottle'])] });
    reads.items = [item(0, 'bottle', ['shadow-policy-conflict'])];
    const { container } = renderTile(photo('bottle'), 'needs-check');
    const state = () => container.querySelector('[data-project-look-state="needs-check"]');
    expect(state()?.querySelector('svg[data-project-look-glyph="needs-check"]')).not.toBeNull();
    expect(state()?.querySelector('[data-project-hold-glyph]')).toBeNull();
    await waitFor(() => expect(state()?.querySelector('svg[data-project-hold-glyph="light"]')).not.toBeNull());
    expect(state()?.querySelector('[data-project-look-glyph]')).toBeNull();
    const glyph = state()!.querySelector('svg[data-project-hold-glyph]')!;
    expect(glyph.getAttribute('aria-hidden')).toBe('true');
    expect(glyph.getAttribute('class')).toContain('text-warn');
    expect(state()?.querySelectorAll('svg')).toHaveLength(1);
  });

  it('uses one name, "Needs you", for tile state labels, sr-only text and the filter chip, select and summary', async () => {
    expect(PROJECT_GRID_COPY.lookStates['needs-check']).toBe('Needs you');
    expect(PROJECT_PHOTO_QUERY_COPY.needsCheckLook).toBe('Needs you');
    expect(PROJECT_PHOTO_QUERY_COPY.needsCheckLook).toBe(PROJECT_GRID_COPY.lookStates['needs-check']);
    useAutomationJobsStore.setState({ jobs: [job('run', ['bottle'])] });
    reads.items = [item(0, 'bottle', ['shadow-policy-conflict'])];
    const { container } = renderTile(photo('bottle'), 'needs-check');
    const state = () => container.querySelector('[data-project-look-state="needs-check"]');
    await waitFor(() => expect(state()?.textContent).toBe('Needs you: Hard shadow'));
  });

  it('says Open to check when the held photo carries no reason it can name', async () => {
    useAutomationJobsStore.setState({ jobs: [job('run', ['lamp'], 2)] });
    reads.items = [item(0, 'lamp', null, 'engine said no')];
    const { container } = renderTile(photo('lamp'), 'needs-check');
    await waitFor(() => expect(container.querySelector('[data-project-look-reason]')?.textContent).toBe(PROJECT_GRID_COPY.openToCheck));
  });
});

describe('look-state glyphs', () => {
  it('gives each state its own shape, not just its own colour', () => {
    const shapes = (['ready', 'kept', 'needs-check', 'fixed'] as const).map(state => {
      const { container, unmount } = renderTile(photo(state), state);
      const glyph = container.querySelector(`[data-project-look-state="${state}"] svg[data-project-look-glyph="${state}"]`);
      const shape = glyph ? `${glyph.querySelectorAll('circle').length}c${glyph.querySelectorAll('path').length}p${glyph.querySelector('[stroke-dasharray]') ? 'd' : ''}` : null;
      unmount();
      return shape;
    });
    expect(shapes.every(shape => shape !== null)).toBe(true);
    expect(new Set(shapes).size).toBe(4);
    expect(shapes[0]).toContain('d');
  });
});

describe('projectGridHoldReason', () => {
  it('names a hold reason the same on the tile and on its group line', () => {
    const tile = new Set(PROJECT_GRID_HOLD_REASONS.map(reason => reason.short));
    for (const [kind, label] of [['outline-uncertain', 'Product unclear'], ['low-contrast', 'Blends in'], ['background-check', 'Old background shows'],
      ['framing-check', 'Framing is off'], ['uncertain', 'Interrupted']] as const) {
      expect(NEED_YOU_REASON_COPY[kind].label).toBe(label);
      expect(tile.has(label)).toBe(true);
    }
  });

  it('names the common holds in a few words and never shows a raw token', () => {
    expect(projectGridHoldReason(['shadow-policy-conflict'], null).short).toBe('Hard shadow');
    expect(projectGridHoldReason(['matte-confidence-too-low'], null).short).toBe('Product unclear');
    expect(projectGridHoldReason(['background-residual:outside-method-threshold'], null).short).toBe('Old background shows');
    expect(projectGridHoldReason(['point-cutout-failed; more-than-one-product'], null).short).toBe('Several products');
    expect(projectGridHoldReason(['capability-verdict:Clean margin'], null).short).toBe('Held by a step');
    expect(projectGridHoldReason(['made-up-token'], 'made-up-token').short).toBe(PROJECT_GRID_COPY.openToCheck);
    for (const failures of [['shadow-policy-conflict'], ['low-contrast'], ['tone-clipping:outside-method-threshold'], ['margin-text']]) {
      const reason = projectGridHoldReason(failures, null);
      expect(reason.short.length).toBeLessThanOrEqual(30);
      expect(reason.full).toMatch(/\.$/);
      expect(reason.short).not.toMatch(/-/);
    }
  });
});
