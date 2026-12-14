// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

const state = vi.hoisted(() => ({
  batchGate: null as Promise<void> | null,
  gateOn: null as string | null,
  hangReproduce: false,
}));

const method = vi.hoisted(() => ({
  methodId: 'm1', version: 1, contentDigest: 'd1',
  program: { name: 'Clean background', description: 'Clean background' }, proof: { samples: [] },
}));

const raster = vi.hoisted(() => (value: number) => ({ width: 2, height: 2, data: new Uint8Array(16).fill(value) }));

vi.mock('@/lib/automation/generalImage/projectRoleMethodLibrary', () => ({
  listProjectRoleMethods: () => Promise.resolve({ incarnation: 'i', methods: [method], queues: new Map() }),
  saveProjectRoleMethod: () => Promise.resolve(true),
  saveProjectRoleQueue: () => Promise.resolve(true),
}));

vi.mock('@/lib/automation/generalImage/projectRoleBatch', () => ({
  previewRoleSample: () => Promise.reject(new Error('unused')),
  reproduceApprovedRoleOutput: () => (state.hangReproduce ? new Promise(() => undefined) : Promise.resolve(raster(200))),
  runProjectRoleBatch: async (_m: unknown, ids: readonly string[], _read: unknown,
    visit: (row: unknown, raster: unknown, source: unknown) => void, signal?: AbortSignal) => {
    for (const photoId of ids) {
      if (photoId === state.gateOn && state.batchGate) await state.batchGate;
      signal?.throwIfAborted();
      visit(
        { photoId, confidence: { tier: 'auto-pass', reasons: [] }, output: { sourceDigest: 's', outputDigest: 'o' } },
        raster(200),
        raster(10),
      );
    }
  },
}));

import { ProjectRoleMethods } from './ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';
import { PROJECT_RUN_AUTOMATION_COPY as RUN_COPY } from '@/ui/projects/recorded-lazy/projectRunAutomationCopy';

const project = {
  id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
  documents: ['a', 'b', 'c'].map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
} as unknown as LibraryProject;

function shot(size: number, noise = false) {
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const inside = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
    rgba.set(inside ? [40, 60, 120, 255] : [242, 242, 242, 255], (y * size + x) * 4);
  }
  if (noise) for (let i = 0; i < rgba.length; i += 4) rgba.set([(i * 7) % 256, (i * 13) % 256, (i * 3) % 256, 255], i);
  return { width: size, height: size, rgba };
}

beforeAll(() => { (globalThis as { indexedDB?: unknown }).indexedDB ??= {}; });
beforeEach(() => { state.batchGate = null; state.gateOn = null; state.hangReproduce = false; });
afterEach(() => {
  cleanup();
  localStorage.clear();
  delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
});

function railSnapshot() {
  const rail = document.querySelector('ol[data-rail]')!;
  return [...rail.querySelectorAll('li')].map(li => ({
    state: li.getAttribute('data-rail-state'),
    name: li.querySelector('button')!.getAttribute('aria-label'),
  }));
}

// Review round 1 of rec-rundesign (agy-neon F1a/F1b/F2/F3, Opus F1, notes): the step rail must not lie while an
// export runs after a finished check, nor before the first row arrives; held groups must look expandable; the reason
// Save is off must be on screen.
describe('rec-rundesign rail and affordances', () => {
  it('Opus F1: Export Copy after a finished check keeps Check: All checked', async () => {
    state.hangReproduce = true;
    render(<ProjectRoleMethods project={project} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
    const select = await screen.findByRole('combobox');
    await waitFor(() => expect(within(select).getAllByRole('option').length).toBe(2));
    fireEvent.change(select, { target: { value: 'm1' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.run }));
    await screen.findByText(COPY.summary(3, 0));
    fireEvent.click(screen.getAllByRole('button', { name: COPY.exportCopy })[0]!);
    await screen.findByRole('button', { name: 'Cancel' });
    expect(screen.getByRole('button', { name: 'Check: All checked' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export: 3 ready' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('the reason Save is off is a visible line, not only a tooltip', async () => {
    render(<ProjectRoleMethods project={project} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
    const select = await screen.findByRole('combobox');
    await waitFor(() => expect(within(select).getAllByRole('option').length).toBe(2));
    fireEvent.change(select, { target: { value: 'm1' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.replace }));
    const hint = await screen.findByText(COPY.saveHint);
    expect(hint.closest('.sr-only')).toBeNull();
  });

  it('F1a: role-method step rail stays at Check:done / Review:done / Export:ready while Export Ready Photos is in progress', async () => {
    let resolvePicker = (_v: unknown) => {};
    (window as { showDirectoryPicker?: unknown }).showDirectoryPicker = () => new Promise(resolve => { resolvePicker = resolve; });

    render(<ProjectRoleMethods project={project} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
    const select = await screen.findByRole('combobox');
    await waitFor(() => expect(within(select).getAllByRole('option').length).toBe(2));
    fireEvent.change(select, { target: { value: 'm1' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.run }));
    await screen.findByText(COPY.summary(3, 0));

    expect(railSnapshot()).toEqual([
      { state: 'done', name: 'Samples: Approved' },
      { state: 'done', name: 'Check: All checked' },
      { state: 'done', name: 'Review: Nothing held' },
      { state: 'ready', name: 'Export: 3 ready' },
    ]);

    fireEvent.click(screen.getByRole('button', { name: COPY.exportReady }));
    await screen.findByRole('button', { name: 'Cancel' });

    try {
      expect(railSnapshot()).toEqual([
        { state: 'done', name: 'Samples: Approved' },
        { state: 'done', name: 'Check: All checked' },
        { state: 'done', name: 'Review: Nothing held' },
        { state: 'ready', name: 'Export: 3 ready' },
      ]);
    } finally {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await act(async () => { resolvePicker({}); await new Promise(r => setTimeout(r, 10)); });
    }
  });

  it('F1b: role-method step rail shows Check as Running while the first photo is still in flight', async () => {
    let release = () => {};
    state.gateOn = 'a';
    state.batchGate = new Promise<void>(resolve => { release = resolve; });

    render(<ProjectRoleMethods project={project} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
    const select = await screen.findByRole('combobox');
    await waitFor(() => expect(within(select).getAllByRole('option').length).toBe(2));
    fireEvent.change(select, { target: { value: 'm1' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.run }));
    await screen.findByText(COPY.checking(0, 3));

    try {
      expect(railSnapshot()[1]).toEqual({ state: 'ready', name: 'Check: Running · 0 of 3' });
    } finally {
      await act(async () => { release(); await new Promise(r => setTimeout(r, 20)); });
    }
  });

  it('F2: recipe held-group <summary> preserves disclosure affordance (either not display:flex or includes a disclosure icon)', async () => {
    const brighten: RecordedStepV1 = {
      id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
      literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
      binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
    };
    const auto: RecordedAutomationV1 = { schema: 'recorded-automation-v1', id: 'r1', name: 'Brighten', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps: [brighten] };
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([auto]));
    const pixels: Record<string, ReturnType<typeof shot>> = { a: shot(64), b: shot(64, true), c: shot(64, true) };

    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Brighten" recipeAutomationId="r1"
      readSource={((_p: unknown, id: string) => Promise.resolve(pixels[id]!)) as never} onOpenInEditor={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: RUN_COPY.recipeRun }));
    await screen.findByText(COPY.summary(1, 2), {}, { timeout: 10_000 });

    const heldSummary = document.querySelector('details.border-l-warn > summary')!;
    const suppressesNativeMarker = heldSummary.className.split(/\s+/).includes('flex');
    const nonReasonIcons = [...heldSummary.querySelectorAll('svg')].filter(svg => !svg.closest('[data-glyph]'));
    expect(!suppressesNativeMarker || nonReasonIcons.length > 0).toBe(true);
  }, 30_000);

  it('F3: recipe step rail never shows checked > total (e.g. "Running · 2 of 1") when selection shrinks mid-run', async () => {
    const brighten: RecordedStepV1 = {
      id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
      literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
      binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
    };
    const auto: RecordedAutomationV1 = { schema: 'recorded-automation-v1', id: 'r1', name: 'Brighten', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps: [brighten] };
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([auto]));
    const pixels: Record<string, ReturnType<typeof shot>> = { a: shot(64), b: shot(64), c: shot(64) };

    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    const slow = (async (_p: unknown, id: string) => { if (id === 'c') await gate; return pixels[id]!; }) as never;

    const { rerender } = render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Brighten" recipeAutomationId="r1"
      readSource={slow} onOpenInEditor={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: RUN_COPY.recipeRun }));
    await screen.findByText(COPY.checking(2, 3), {}, { timeout: 10_000 });

    rerender(<ProjectRoleMethods project={project} selectedIds={['a']} repeatGoal="Brighten" recipeAutomationId="r1"
      readSource={slow} onOpenInEditor={vi.fn()} />);

    try {
      const checkLabel = railSnapshot()[0]!.name!;
      const match = /Running · (\d+) of (\d+)/.exec(checkLabel);
      expect(match).not.toBeNull();
      expect(Number(match![1])).toBeLessThanOrEqual(Number(match![2]));
    } finally {
      await act(async () => { release(); await new Promise(r => setTimeout(r, 50)); });
    }
  }, 30_000);
});
