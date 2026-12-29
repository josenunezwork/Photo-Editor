// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { LOOK_CHANGE_COPY } from '@/ui/projects/look-versions/lookVersionCopy';
import type { LookVersionUse } from '@/ui/projects/look-versions/lookVersionUse';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectLooksDialog } from './ProjectLooksDialog';

const ports = vi.hoisted(() => ({ saved: vi.fn(), coverage: vi.fn(), use: vi.fn(), kept: vi.fn(), pubs: vi.fn() }));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(),
  readSavedProjectMethods: ports.saved,
}));
vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({ useProjectMethodCoverage: ports.coverage }));
vi.mock('@/ui/projects/look-versions/lookVersionUse', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/look-versions/lookVersionUse')>(),
  readLookVersionUse: ports.use,
  readLookKeptPhotos: ports.kept,
  readLookKeptPublications: ports.pubs,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }) }));

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); });
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); useAutomationJobsStore.setState({ jobs: [] }); });

async function openLooks(use: ReadonlyMap<string, LookVersionUse> | null,
  kept: ReadonlyMap<string, string> | null = null, selectedIds: readonly string[] = []) {
  const version = await sampleTestVersion();
  const { proof, sources } = await sampleTestProof(version, 5);
  const project: LibraryProject = { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: sources.map(source => ({
    id: source.identity, title: source.identity, width: source.width, height: source.height, layerCount: 1,
    thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: source.identity },
  })) };
  // The newer version has other content (its digest differs and its name is the same).
  const newer = { ...version, version: version.version + 1, contentDigest: `${version.contentDigest.slice(0, -1)}${version.contentDigest.endsWith('0') ? '1' : '0'}` };
  const method = { methodId: version.methodId, name: version.definition.name,
    versions: [{ version, proof, stale: false }, { version: newer, proof, stale: false }] };
  ports.saved.mockResolvedValue({ methods: [method] });
  ports.coverage.mockReturnValue(new Map());
  ports.use.mockResolvedValue(use);
  ports.kept.mockResolvedValue(kept);
  ports.pubs.mockResolvedValue(new Map());
  render(<TooltipProvider><ProjectLooksDialog actions={null} onClose={vi.fn()} project={project} selectedIds={selectedIds} /></TooltipProvider>);
  await screen.findByText(method.name);
  const row = document.querySelector<HTMLElement>(`[data-project-method-saved="${method.methodId}"]`)!;
  return { project, row, version, newer };
}

it('says under the look how many kept photos the newest version would redo, counted from the same runs as Delete', async () => {
  const version = await sampleTestVersion();
  const newerDigest = `${version.contentDigest.slice(0, -1)}${version.contentDigest.endsWith('0') ? '1' : '0'}`;
  const { project, row } = await openLooks(new Map([
    [version.contentDigest, { kept: 3, drafts: 2, running: false }],
    [newerDigest, { kept: 4, drafts: 0, running: false }],
  ]));
  await waitFor(() => expect(row.querySelector('[data-look-change-line]')).not.toBeNull());
  const line = row.querySelector<HTMLElement>('[data-look-change-line]')!;
  expect(ports.use).toHaveBeenCalledWith(project.id, version.methodId);
  expect(within(line).getByRole('status').textContent).toBe(LOOK_CHANGE_COPY.line(3));
  // It sits directly under the look's own row, before anything else in the card.
  expect(line.previousElementSibling).toBe(row.firstElementChild);
  // No way back is offered: making an earlier version current would need a new proof run.
  expect(within(line).queryByRole('button')).toBeNull();
});

it('draws no line when every kept photo was made with the newest version', async () => {
  const version = await sampleTestVersion();
  const newerDigest = `${version.contentDigest.slice(0, -1)}${version.contentDigest.endsWith('0') ? '1' : '0'}`;
  const { row } = await openLooks(new Map([
    [version.contentDigest, { kept: 0, drafts: 1, running: false }],
    [newerDigest, { kept: 5, drafts: 0, running: false }],
  ]));
  await waitFor(() => expect(ports.use).toHaveBeenCalled());
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(row.querySelector('[data-look-change-line]')).toBeNull();
});

it('draws no line when the runs could not be read', async () => {
  const { row } = await openLooks(null);
  await waitFor(() => expect(ports.use).toHaveBeenCalled());
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(row.querySelector('[data-look-change-line]')).toBeNull();
});

async function openApply(keptBy: (ids: readonly string[], older: string, newer: string) => ReadonlyMap<string, string>, select = 0) {
  const version = await sampleTestVersion();
  const { sources } = await sampleTestProof(version, 5);
  const ids = sources.map(source => source.identity);
  const newerDigest = `${version.contentDigest.slice(0, -1)}${version.contentDigest.endsWith('0') ? '1' : '0'}`;
  const opened = await openLooks(new Map(), keptBy(ids, version.contentDigest, newerDigest), ids.slice(0, select));
  fireEvent.click(within(opened.row).getByRole('button', { name: COPY.apply }));
  const step = await waitFor(() => {
    const section = document.querySelector<HTMLElement>('section[aria-labelledby="project-methods-run"]');
    expect(section).not.toBeNull();
    return section!;
  });
  return { ...opened, ids, step };
}

it('says on Apply how many kept photos in the whole project the applied version would redo', async () => {
  const { project, step, version } = await openApply((ids, older, newer) => new Map([[ids[0]!, older], [ids[1]!, older], [ids[2]!, newer]]));
  await waitFor(() => expect(step.querySelector('[data-look-change-line]')).not.toBeNull());
  expect(ports.kept).toHaveBeenCalledWith(project.id, version.methodId);
  const line = step.querySelector<HTMLElement>('[data-look-change-line]')!;
  // The same sentence as the saved look's row, unchanged, and nothing to press.
  expect(within(line).getByRole('status').textContent).toBe(LOOK_CHANGE_COPY.line(2));
  expect(within(line).queryByRole('button')).toBeNull();
});

it('counts only kept photos inside the chosen scope', async () => {
  const { step } = await openApply((ids, older) => new Map([[ids[0]!, older], [ids[3]!, older], [ids[4]!, older]]), 2);
  await waitFor(() => expect(step.querySelector('[data-look-change-line]')).not.toBeNull());
  // Two photos are selected and one of them was kept with the older version; the other two kept photos are outside.
  expect(within(step.querySelector<HTMLElement>('[data-look-change-line]')!).getByRole('status').textContent).toBe(LOOK_CHANGE_COPY.line(1));
});

it('draws no line on Apply when every kept photo was made with the version being applied', async () => {
  const { step } = await openApply((ids, _older, newer) => new Map([[ids[0]!, newer], [ids[1]!, newer]]));
  await waitFor(() => expect(ports.kept).toHaveBeenCalled());
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(step.querySelector('[data-look-change-line]')).toBeNull();
});

it('offers Edit Look directly on the saved look row and names hand-corrected kept photos on Apply', async () => {
  const { row, step, ids } = await openApply((photoIds, older) => new Map([[photoIds[0]!, older], [photoIds[1]!, older]]));
  expect(within(row).getByRole('button', { name: 'Edit Look…' })).toBeTruthy();
  ports.pubs.mockResolvedValue(new Map([
    [ids[0]!, { headTileDocumentId: 'earlier-kept-head', documentRevision: 1 }],
    [ids[1]!, { headTileDocumentId: ids[1]!, documentRevision: 0 }],
  ]));
  // Re-open Apply with hand-corrected publication metadata.
  cleanup();
  const opened = await openLooks(new Map(), new Map([[ids[0]!, 'a'.repeat(64)], [ids[1]!, 'a'.repeat(64)]]));
  ports.pubs.mockResolvedValue(new Map([
    [ids[0]!, { headTileDocumentId: 'earlier-kept-head', documentRevision: 1 }],
  ]));
  fireEvent.click(within(opened.row).getByRole('button', { name: COPY.apply }));
  const applyStep = await waitFor(() => {
    const section = document.querySelector<HTMLElement>('section[aria-labelledby="project-methods-run"]');
    expect(section).not.toBeNull();
    return section!;
  });
  await waitFor(() => expect(applyStep.querySelector('[data-look-change-line]')).not.toBeNull());
  expect(within(applyStep.querySelector<HTMLElement>('[data-look-change-line]')!).getByRole('status').textContent)
    .toBe(LOOK_CHANGE_COPY.line(2, 1));
  void step;
});
