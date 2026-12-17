// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';

// Only the panel's inputs are under test: the panel itself records the selection the dialog hands it.
const seen = vi.hoisted(() => ({ selectedIds: [] as (readonly string[])[] }));
vi.mock('./ProjectRoleMethods', () => ({
  ProjectRoleMethods: ({ selectedIds }: { readonly selectedIds: readonly string[] }) => {
    seen.selectedIds.push(selectedIds);
    return <p>role panel</p>;
  },
}));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(),
  readSavedProjectMethods: vi.fn(async () => ({ methods: [] })),
}));
vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({ useProjectMethodCoverage: () => new Map() }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }) }));

const project = {
  id: 'p1', name: 'Shop', createdAt: 1, updatedAt: 1,
  documents: ['a', 'b', 'c'].map(id => ({ id, title: `${id}.png`, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: id } })),
} as unknown as LibraryProject;

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); seen.selectedIds.length = 0; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('Run Automation… on a recorded automation hands the panel the photos selected in the project (audit F1)', async () => {
  render(<TooltipProvider><ProjectMethodsDialog actions={null} project={project} selectedIds={['b', 'c']}
    repeatGoal="Brighten" recipeAutomationId="r1" onClose={vi.fn()} /></TooltipProvider>);
  await screen.findByText('role panel');
  expect(seen.selectedIds.at(-1)).toEqual(['b', 'c']);
});

it('a remembered edit repeated from the editor still runs on the whole project', async () => {
  render(<TooltipProvider><ProjectMethodsDialog actions={null} project={project} selectedIds={['b']}
    repeatGoal="Brighten" onClose={vi.fn()} /></TooltipProvider>);
  await screen.findByText('role panel');
  expect(seen.selectedIds.at(-1)).toEqual([]);
});
