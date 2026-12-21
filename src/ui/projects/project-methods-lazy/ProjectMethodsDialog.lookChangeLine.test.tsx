// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { LOOK_CHANGE_COPY } from '@/ui/projects/look-versions/lookVersionCopy';
import type { LookVersionUse } from '@/ui/projects/look-versions/lookVersionUse';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';

const ports = vi.hoisted(() => ({ saved: vi.fn(), coverage: vi.fn(), use: vi.fn() }));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(),
  readSavedProjectMethods: ports.saved,
}));
vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({ useProjectMethodCoverage: ports.coverage }));
vi.mock('@/ui/projects/look-versions/lookVersionUse', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/look-versions/lookVersionUse')>(),
  readLookVersionUse: ports.use,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }) }));

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); });
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); useAutomationJobsStore.setState({ jobs: [] }); });

async function openLooks(use: ReadonlyMap<string, LookVersionUse> | null) {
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
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  await screen.findByText(method.name);
  const row = document.querySelector<HTMLElement>(`[data-project-method-saved="${method.methodId}"]`)!;
  return { project, row };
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
