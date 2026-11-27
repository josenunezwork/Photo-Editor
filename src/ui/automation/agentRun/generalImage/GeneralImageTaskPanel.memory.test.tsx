// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GeneralImageTaskHost } from './GeneralImageTaskHost';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as LAYER_COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import {
  createLocalStorageProgramMemoryStore,
  programMemoryStorageKeyForProject,
} from '@/lib/automation/generalImage/roleProgramMemory';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

beforeEach(() => {
  localStorage.clear();
});

const scene: LayerProgramWireScene = {
  native: { width: 800, height: 800 },
  working: { width: 400, height: 400 },
  backdrop: 'plain',
  subject: { x: 60, y: 60, width: 280, height: 280 },
  tilt: null,
  corners: ['bottom-right'],
  logoReference: false,
  upscale: false,
  parts: [
    { pick: 1, id: 'product', kind: 'product', label: 'Product', box: { left: 1500, top: 1500, right: 8500, bottom: 8500 }, reliable: true },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
    { pick: 3, id: 'corner-mark:bottom-right', kind: 'mark', label: 'Corner badge', box: { left: 8000, top: 8000, right: 9800, bottom: 9800 }, reliable: true },
  ],
};

const program: LayerProgram = {
  programId: 'lp-1',
  sourceSha256: '1'.repeat(64),
  steerEpoch: 0,
  queries: [],
  pre: [{ id: 'clean-corner', kind: 'patch', where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
  reframe: null,
  post: [],
  intent: [{ id: 'i-1', layerId: 'clean-corner', say: 'Remove the corner badge.' }],
  attempts: [],
};

describe('GeneralImageTaskPanel project-scoped remembered edits & clear control', () => {
  it.each([
    { projectId: null, storageKey: 'gimpshop.generalImage.programMemory.v1.standalone' },
    { projectId: 'shop a', storageKey: 'gimpshop.generalImage.programMemory.v1.project:shop_a' },
    { projectId: 'proj-gamma', storageKey: 'gimpshop.generalImage.programMemory.v1.project:proj-gamma' },
  ])('shows and clears saved edits from $storageKey', async ({ projectId, storageKey }) => {
    const store = createLocalStorageProgramMemoryStore(storageKey);
    await store.admitKeptProgram({
      program, scene, goal: 'Remove the corner badge.', keptByPerson: true,
      measuredChecksPassed: true, verdictState: 'clean', sharePreviews: true, nowMs: 1_000,
    });
    expect(localStorage.getItem(storageKey)).not.toBeNull();
    render(<GeneralImageTaskHost initialGoal="" projectId={projectId}
      projects={projectId ? [{ id: projectId, name: 'Shop A', createdAt: 1 }] : []} actions={null} onClose={() => undefined} />);
    expect(screen.getByText(LAYER_COPY.rememberedEditsCount(1, projectId === null))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: LAYER_COPY.clearRememberedEdits }));
    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(screen.queryByRole('button', { name: LAYER_COPY.clearRememberedEdits })).toBeNull();
  });

  it('keeps the standalone key for an empty project ID', () => {
    expect(programMemoryStorageKeyForProject('')).toBe(programMemoryStorageKeyForProject(null));
  });

  it('keeps an ambiguous legacy key out of both projects and leaves other saved edits visible', async () => {
    const originalKey = 'gimpshop.generalImage.programMemory.v1.project:shop_b';
    const ambiguous = createLocalStorageProgramMemoryStore(originalKey);
    const independent = createLocalStorageProgramMemoryStore(programMemoryStorageKeyForProject('shop_b', 3));
    for (const store of [ambiguous, independent]) await store.admitKeptProgram({
      program, scene, goal: 'Remove the corner badge.', keptByPerson: true,
      measuredChecksPassed: true, verdictState: 'clean', sharePreviews: true, nowMs: 1_000,
    });
    const projects = [{ id: 'shop b', name: 'Shop B', createdAt: 1 }, { id: 'shop_b', name: 'Other shop', createdAt: 3 }];
    const common = { initialGoal: '', projects, actions: null, onClose: () => undefined };
    const { rerender } = render(<GeneralImageTaskHost {...common} projectId="shop b" />);
    expect(screen.queryByRole('button', { name: LAYER_COPY.clearRememberedEdits })).toBeNull();
    expect(localStorage.getItem(originalKey)).toBeNull();
    rerender(<GeneralImageTaskHost {...common} projectId="shop_b" />);
    expect(screen.getByText(LAYER_COPY.rememberedEditsCount(1))).toBeTruthy();
  });

  it('isolates remembered edits per project in localStorage and clears only the active project via the visible clear control', async () => {
    const storeA = createLocalStorageProgramMemoryStore(programMemoryStorageKeyForProject('proj-alpha'));
    const storeB = createLocalStorageProgramMemoryStore(programMemoryStorageKeyForProject('proj-beta'));
    await storeA.admitKeptProgram({
      program,
      scene,
      goal: 'Remove the corner badge.',
      keptByPerson: true,
      measuredChecksPassed: true,
      verdictState: 'clean',
      sharePreviews: true,
      nowMs: 1_000,
    });
    await storeB.admitKeptProgram({
      program,
      scene,
      goal: 'Remove the corner badge.',
      keptByPerson: true,
      measuredChecksPassed: true,
      verdictState: 'clean',
      sharePreviews: true,
      nowMs: 1_000,
    });
    expect(storeA.list()).toHaveLength(1);
    expect(storeB.list()).toHaveLength(1);

    const stores = new Map<string | null, typeof storeA>([['proj-alpha', storeA], ['proj-beta', storeB]]);
    const projects = [{ id: 'proj-alpha', name: 'Alpha' }, { id: 'proj-beta', name: 'Beta' }];
    const onClear = vi.fn((id: string | null) => stores.get(id)?.clear());
    const { rerender } = render(
      <GeneralImageTaskPanel
        initialGoal=""
        projectId="proj-alpha"
        onClose={() => undefined}
        pairWorker={async () => null}
        readAsset={async () => null}
        captureCurrentPhoto={async () => null}
        projects={projects}
        countRememberedEdits={id => stores.get(id)?.list().length ?? 0}
        clearProjectRememberedEdits={onClear}
      />,
    );

    expect(screen.getByText(LAYER_COPY.rememberedEditsCount(1))).toBeTruthy();
    const clearButton = screen.getByRole('button', { name: LAYER_COPY.clearRememberedEdits });
    fireEvent.click(clearButton);
    expect(onClear).toHaveBeenCalledExactlyOnceWith('proj-alpha');
    expect(storeA.list()).toHaveLength(0);
    // Sibling project memory stays untouched.
    expect(storeB.list()).toHaveLength(1);
    expect(localStorage.getItem(programMemoryStorageKeyForProject('proj-alpha'))).toBeNull();
    expect(localStorage.getItem(programMemoryStorageKeyForProject('proj-beta'))).not.toBeNull();

    rerender(
      <GeneralImageTaskPanel
        initialGoal=""
        projectId="proj-alpha"
        onClose={() => undefined}
        pairWorker={async () => null}
        readAsset={async () => null}
        captureCurrentPhoto={async () => null}
        projects={projects}
        countRememberedEdits={id => stores.get(id)?.list().length ?? 0}
        clearProjectRememberedEdits={onClear}
      />,
    );
    expect(screen.queryByRole('button', { name: LAYER_COPY.clearRememberedEdits })).toBeNull();
  });
});
