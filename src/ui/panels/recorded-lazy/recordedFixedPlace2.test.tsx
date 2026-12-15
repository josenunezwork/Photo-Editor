// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { readRecordedAutomationInventory } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from '@/ui/projects/project-methods-lazy/ProjectMethodsDialog';
import { PROJECT_METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { PROJECT_ROLE_METHOD_COPY as ROLE_COPY } from '@/ui/projects/project-methods-lazy/projectRoleMethodCopy';
import { takeProjectRunAutomation } from '@/ui/projects/projectMethodsRequest';
import { ProjectRunAutomationPicker } from '@/ui/projects/recorded-lazy/ProjectRunAutomationPicker';
import type { ProjectRunAutomationRouteV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationCopy';
import { recordedRoleProgramsNamedV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationPrograms';
import { projectRunAutomationBlockerV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationRoute';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { recordedCheckSuggestionsV1, recordedCheckViewV1 } from './recordedSheetModel';

const link = vi.hoisted(() => ({ projectId: null as string | null }));
const hub = vi.hoisted(() => ({ calls: [] as { projectId?: string | null }[] }));
vi.mock('@/ui/projects/projectDocumentLinkage', () => ({
  getProjectDocumentLink: () => (link.projectId ? { projectId: link.projectId, refId: 'r1' } : undefined),
}));
vi.mock('@/lib/shell/projectHub', () => ({
  openProjectHub: (options: { projectId?: string | null; onApplied?: () => void }) => {
    hub.calls.push(options);
    options.onApplied?.();
  },
}));
vi.mock('@/lib/automation/generalImage/projectRoleMethodLibrary', () => ({
  listProjectRoleMethods: () => Promise.resolve({ incarnation: 'inc-1', methods: [], queues: new Map() }),
  saveProjectRoleMethod: () => Promise.resolve(true),
  saveProjectRoleQueue: () => Promise.resolve(true),
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  readSavedProjectMethods: vi.fn(async () => ({ methods: [] })),
}));
vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({ useProjectMethodCoverage: () => new Map() }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }),
}));

const fixedPlaceStep: RecordedStepV1 = {
  id: 's1',
  say: 'Brightness contrast on the same spot on every photo',
  from: { historyIndex: 1, producer: 'operator-add-adjustment' },
  kind: 'role-layer',
  literal: {
    id: 's1',
    kind: 'adjust',
    intent: 'Brighten',
    where: { role: 'full-frame' },
    node: { type: 'brightness-contrast', params: { brightness: 0.4 } },
  },
  binding: { kind: 'relative-box', of: 'canvas', x0: 0.5, y0: 0.5, x1: 1, y1: 1 },
  candidates: [
    { kind: 'relative-box', of: 'canvas', x0: 0.5, y0: 0.5, x1: 1, y1: 1 },
    { kind: 'role', where: { role: 'full-frame' } },
  ],
  status: 'decided',
};

const syntheticProject = {
  id: 'p1',
  name: 'Catalogue',
  createdAt: 1,
  updatedAt: 1,
  documents: ['a', 'b', 'c', 'd'].map((id) => ({
    id,
    title: `${id}.png`,
    width: 64,
    height: 64,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: id },
  })),
} as unknown as LibraryProject;

beforeAll(() => {
  (globalThis as { indexedDB?: unknown }).indexedDB ??= {};
});

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  window.localStorage.clear();
  link.projectId = null;
  hub.calls.length = 0;
  useLibraryStore.setState({ projects: [syntheticProject as never] });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('rec-fixedplace2: Run Automation… → My automation with a fixed-place step opens Repeat a Saved Edit, never Apply Looks', () => {
  it('saves a step left at Same spot, routes My automation via role-method, and opens Repeat a Saved Edit straight into samples', async () => {
    render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[fixedPlaceStep]} onClose={() => undefined} raster={null} />);
    const placeCombo = screen.getByRole('combobox', { name: 'Where: ' + fixedPlaceStep.say });
    expect(placeCombo.textContent).toBe('Same spot');

    const save = screen.getByRole('button', { name: 'Save as Automation' }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(document.body.textContent).toMatch(/Automation saved/u));

    const inventory = readRecordedAutomationInventory();
    if (inventory.status !== 'readable') throw new Error('expected readable inventory');
    expect(inventory.automations).toHaveLength(1);
    const saved = inventory.automations[0]!;
    expect(saved.name).toBe('My automation');
    expect(projectRunAutomationBlockerV1(saved)).toBeNull();
    expect(recordedRoleProgramsNamedV1('My automation')).toHaveLength(1);
    expect(recordedRoleProgramsNamedV1('My automation')[0]?.program.pre[0]?.where).toEqual({
      box: { x0: 0.5, y0: 0.5, x1: 1, y1: 1 },
    });
    cleanup();

    // Run Automation… → My automation
    let routed = null as ProjectRunAutomationRouteV1 | null;
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={(next) => { routed = next; }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'My automation' }));
    expect(routed).toEqual({ route: 'role-method', repeatGoal: 'My automation', automationId: saved.id });
    expect(screen.queryByRole('status')).toBeNull();
    cleanup();

    // Exact ProjectDetail.tsx onRoute -> ProjectMethodsDialog handoff:
    render(
      <TooltipProvider>
        <ProjectMethodsDialog
          actions={null}
          onClose={() => undefined}
          project={syntheticProject}
          recipeAutomationId={routed!.route === 'recipe-batch' ? routed!.automationId : undefined}
          repeatGoal={routed!.repeatGoal}
          reviewJobId={null}
          selectedIds={[]}
        />
      </TooltipProvider>,
    );

    expect(await screen.findByRole('heading', { name: ROLE_COPY.heading })).toBeTruthy();
    expect(await screen.findByText(ROLE_COPY.samples)).toBeTruthy();
    expect(screen.queryByText(ROLE_COPY.noMatch)).toBeNull();
    // Never opens Apply Looks:
    expect(screen.queryByRole('heading', { name: PROJECT_METHODS_COPY.title })).toBeNull();
    expect(screen.queryByRole('button', { name: PROJECT_METHODS_COPY.run })).toBeNull();
  });

  it('keeps role-method routing after an Ask-a-model "no changes" check and through Run on this project (rec-askone + rec-runfromsave)', async () => {
    // Ask-a-model check view where model agrees with choice 0 (Same spot):
    const checkView = recordedCheckViewV1([fixedPlaceStep]);
    expect(checkView[0]?.status).toBe('needs-decision');
    const suggestions = recordedCheckSuggestionsV1([fixedPlaceStep], { answers: [{ stepId: 's1', choice: 0 }] });
    expect(suggestions).toEqual([]);

    link.projectId = 'p1';
    render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[fixedPlaceStep]} onClose={() => undefined} raster={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save as Automation' }));
    const runOnProject = await screen.findByRole('button', { name: 'Run on this project' });
    fireEvent.click(runOnProject);
    await waitFor(() => expect(hub.calls).toHaveLength(1));
    const preselectedId = takeProjectRunAutomation('p1');
    expect(preselectedId).toBeTruthy();
    cleanup();

    const onRoute = vi.fn();
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={onRoute} preselectedId={preselectedId} />);
    const row = await waitFor(() => {
      const found = document.querySelector('[data-preselected]');
      if (!found) throw new Error('waiting for preselected row');
      return found as HTMLButtonElement;
    });
    expect(row.textContent).toContain('My automation');
    fireEvent.click(row);
    expect(onRoute).toHaveBeenCalledWith({ route: 'role-method', repeatGoal: 'My automation', automationId: preselectedId });
  });

  it('also opens Repeat a Saved Edit (never Apply Looks) when a fixed-place step is paired with a text step on recipe-batch', async () => {
    const captionStep: RecordedStepV1 = {
      id: 't1',
      say: 'Add text "SALE"',
      from: { historyIndex: 2, producer: 'operator-add-text' },
      kind: 'document',
      literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12, position: { x: 8, y: 40 } } },
      binding: { kind: 'anchor', of: 'canvas', anchor: 'bottom', offsetX: 0, offsetY: -0.2, size: 0.45 },
      status: 'decided',
    };
    render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[fixedPlaceStep, captionStep]} onClose={() => undefined} raster={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save as Automation' }));
    await waitFor(() => expect(document.body.textContent).toMatch(/Automation saved/u));
    cleanup();

    let routed = null as ProjectRunAutomationRouteV1 | null;
    render(<ProjectRunAutomationPicker onClose={() => undefined} onRoute={(next) => { routed = next; }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'My automation' }));
    expect(routed).toMatchObject({ route: 'recipe-batch', repeatGoal: 'My automation' });
    cleanup();

    render(
      <TooltipProvider>
        <ProjectMethodsDialog
          actions={null}
          onClose={() => undefined}
          project={syntheticProject}
          recipeAutomationId={routed!.route === 'recipe-batch' ? routed!.automationId : undefined}
          repeatGoal={routed!.repeatGoal}
          reviewJobId={null}
          selectedIds={[]}
        />
      </TooltipProvider>,
    );

    expect(await screen.findByRole('heading', { name: ROLE_COPY.heading })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: PROJECT_METHODS_COPY.title })).toBeNull();
    expect(screen.queryByRole('button', { name: PROJECT_METHODS_COPY.run })).toBeNull();
  });
});
