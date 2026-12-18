// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { LOOK_VERSION_FACTS, lookVersionDeleteText } from '@/ui/projects/look-versions/lookVersionCopy';
import type { LookVersionUse } from '@/ui/projects/look-versions/lookVersionUse';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const ports = vi.hoisted(() => ({ saved: vi.fn(), coverage: vi.fn(), remove: vi.fn(), use: vi.fn() }));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(),
  readSavedProjectMethods: ports.saved,
  deleteProjectMethodVersion: ports.remove,
}));
vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({ useProjectMethodCoverage: ports.coverage }));
vi.mock('@/ui/projects/look-versions/lookVersionUse', () => ({ readLookVersionUse: ports.use }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }) }));

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); });
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); useAutomationJobsStore.setState({ jobs: [] }); });

async function openDelete(use: Promise<ReadonlyMap<string, LookVersionUse> | null>) {
  const version = await sampleTestVersion();
  const { proof, sources } = await sampleTestProof(version, 5);
  const project: LibraryProject = { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: sources.map(source => ({
    id: source.identity, title: source.identity, width: source.width, height: source.height, layerCount: 1,
    thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: source.identity },
  })) };
  const method = { methodId: version.methodId, name: version.definition.name, versions: [{ version, proof, stale: false }] };
  ports.saved.mockResolvedValue({ methods: [method] });
  ports.coverage.mockReturnValue(new Map());
  ports.remove.mockResolvedValue(undefined);
  ports.use.mockReturnValue(use);
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  const user = userEvent.setup();
  await screen.findByText(method.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.versions }));
  await user.click(await screen.findByRole('button', { name: COPY.deleteVersion }));
  const dialog = await screen.findByRole('alertdialog');
  return { user, version, project, dialog, confirm: within(dialog).getByRole('button', { name: COPY.deleteAction }) };
}

it('says what was made with the version before Delete is offered, and deletes on the press', async () => {
  let answer: (value: ReadonlyMap<string, LookVersionUse>) => void = () => {};
  const { user, version, project, dialog, confirm } = await openDelete(new Promise(resolve => { answer = resolve; }));
  expect(ports.use).toHaveBeenCalledWith(project.id, version.methodId);
  // Not offered until the read answers.
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  const use = { kept: 2, drafts: 1, running: false };
  answer(new Map([[version.contentDigest, use]]));
  const expected = lookVersionDeleteText(version.definition.name, version.version, use, LOOK_VERSION_FACTS);
  await waitFor(() => expect(dialog.textContent).toContain(expected.text));
  expect((confirm as HTMLButtonElement).disabled).toBe(false);
  await user.click(confirm);
  await waitFor(() => expect(ports.remove).toHaveBeenCalledWith(project.id, version));
});

it('refuses Delete while a run uses the version', async () => {
  const version = await sampleTestVersion();
  const { user, dialog, confirm } = await openDelete(Promise.resolve(new Map([[version.contentDigest, { kept: 0, drafts: 0, running: true }]])));
  const expected = lookVersionDeleteText(version.definition.name, version.version, { kept: 0, drafts: 0, running: true }, LOOK_VERSION_FACTS);
  expect(expected.blocked).toBe(true);
  await waitFor(() => expect(dialog.textContent).toContain(expected.text));
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  await user.click(confirm);
  expect(ports.remove).not.toHaveBeenCalled();
});

it('still offers Delete, and says so, when the runs could not be read', async () => {
  const version = await sampleTestVersion();
  const { dialog, confirm } = await openDelete(Promise.resolve(null));
  await waitFor(() => expect(dialog.textContent).toContain(lookVersionDeleteText(version.definition.name, version.version, null, LOOK_VERSION_FACTS).text));
  expect((confirm as HTMLButtonElement).disabled).toBe(false);
});

it('shows no What It Has Learned list under the saved looks (the Remembered list on the page replaced it)', async () => {
  await openDelete(Promise.resolve(null));
  // The old list loaded lazily: give a lazy import time to land before looking for it.
  for (let tick = 0; tick < 20; tick++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(document.querySelector('[data-project-context-learned]')).toBeNull();
  expect(screen.queryByText('What It Has Learned')).toBeNull();
});
