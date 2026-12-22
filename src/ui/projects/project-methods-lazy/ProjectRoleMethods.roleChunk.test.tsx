// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';

import {
  prepareProjectRoleSample,
  synthesizeProjectRoleMethod,
  type ProjectRoleMethod,
} from '@/lib/automation/generalImage/projectMethodSynthesis';
import { ROLE_PROGRAM_SCHEMA, type RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_RUN_AUTOMATION_COPY as RUN_COPY } from '@/ui/projects/recorded-lazy/projectRunAutomationCopy';

const state = vi.hoisted(() => ({
  method: null as ProjectRoleMethod | null,
  useRealBatch: false,
  calls: [] as { ids: readonly string[]; toneSetPhotoIds?: readonly string[] }[],
  gate: null as Promise<void> | null,
  gateOn: null as string | null,
  holdReason: null as string | null,
  failOn: null as string | null,
}));

vi.mock('@/lib/automation/generalImage/projectRoleMethodLibrary', () => ({
  listProjectRoleMethods: () => Promise.resolve({
    incarnation: 'i',
    methods: state.method ? [state.method] : [],
    queues: new Map(),
  }),
  saveProjectRoleMethod: () => Promise.resolve(true),
  saveProjectRoleQueue: () => Promise.resolve(true),
}));

vi.mock('@/lib/automation/generalImage/projectRoleBatch', async (orig) => {
  const real = await orig<typeof import('@/lib/automation/generalImage/projectRoleBatch')>();
  const raster = (value: number) => ({ width: 2, height: 2, data: new Uint8Array(16).fill(value) });
  return {
    ...real,
    runProjectRoleBatch: async (
      method: Parameters<typeof real.runProjectRoleBatch>[0],
      ids: Parameters<typeof real.runProjectRoleBatch>[1],
      read: Parameters<typeof real.runProjectRoleBatch>[2],
      visit: Parameters<typeof real.runProjectRoleBatch>[3],
      signal?: Parameters<typeof real.runProjectRoleBatch>[4],
      options?: Parameters<typeof real.runProjectRoleBatch>[5],
    ) => {
      state.calls.push({
        ids: [...ids],
        ...(options?.toneSetPhotoIds ? { toneSetPhotoIds: [...options.toneSetPhotoIds] } : {}),
      });
      if (state.useRealBatch) {
        return real.runProjectRoleBatch(method, ids, read, visit, signal, options);
      }
      for (const photoId of ids) {
        if (photoId === state.gateOn && state.gate) await state.gate;
        if (photoId === state.failOn) throw new Error('read failed');
        signal?.throwIfAborted();
        const held = state.holdReason !== null;
        await visit(
          {
            photoId,
            confidence: { tier: held ? 'hold' : 'auto-pass', reasons: held ? [state.holdReason!] : [] } as never,
            output: held ? null : { sourceDigest: 's', outputDigest: 'o' },
          },
          held ? null : raster(200),
          held ? null : raster(10),
        );
      }
    },
  };
});

vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({
  runPeopleCheckWorker: async () => 'clear' as const,
}));

import { ProjectRoleMethods } from './ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';

beforeAll(() => { (globalThis as { indexedDB?: unknown }).indexedDB ??= {}; });
afterEach(() => {
  cleanup();
  localStorage.clear();
  state.method = null;
  state.useRealBatch = false;
  state.calls = [];
  state.gate = null;
  state.gateOn = null;
  state.holdReason = null;
  state.failOn = null;
});

function makeProject(count: number, id = 'p-large'): LibraryProject {
  return {
    id,
    createdAt: '2026-12-01T00:00:00.000Z',
    documents: Array.from({ length: count }, (_, i) => ({
      id: `p-${i}`,
      title: `photo-${i}.png`,
      source: { kind: 'file' },
    })),
  } as unknown as LibraryProject;
}

function makeMockMethod(toneSync: 'set-median' | 'preserve' | undefined): ProjectRoleMethod {
  return {
    methodId: 'm-tone',
    version: 1,
    contentDigest: 'd-tone',
    program: {
      name: 'Match brightness',
      description: 'Match brightness',
      policies: { personProtection: 'fail-closed', browserFallback: 'degrade', ...(toneSync ? { toneSync } : {}) },
    },
    proof: { samples: [] },
  } as unknown as ProjectRoleMethod;
}

function syntheticPhoto(size: number, luma = 80) {
  const rgba = new Uint8Array(size * size * 4);
  const lo = size >> 2;
  const hi = size - lo;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const p = (y * size + x) * 4;
      const inside = x >= lo && x < hi && y >= lo && y < hi;
      rgba[p] = inside ? luma : 245;
      rgba[p + 1] = inside ? luma : 245;
      rgba[p + 2] = inside ? luma : 245;
      rgba[p + 3] = 255;
    }
  }
  return { width: size, height: size, rgba };
}

describe('Role Methods chunking above 300 photos (lane K)', () => {
  it('chunks 650 photos into 300+300+50 with one even 300-photo tone sample and shows the sampled-brightness note', async () => {
    state.method = makeMockMethod('set-median');
    render(
      <ProjectRoleMethods
        project={makeProject(650)}
        selectedIds={[]}
        readSource={() => Promise.reject(new Error('unused'))}
      />,
    );
    chooseSelectOption(await screen.findByRole('combobox'), state.method.program.name);

    expect(screen.queryByText(COPY.chooseFewer)).toBeNull();
    const runBtn = screen.getByRole('button', { name: COPY.run }) as HTMLButtonElement;
    expect(runBtn.disabled).toBe(false);

    fireEvent.click(runBtn);
    await screen.findByText(COPY.summary(650, 0));

    // Chunked into 300 + 300 + 50 covering all 650 distinct targets in order.
    expect(state.calls.map(call => call.ids.length)).toEqual([300, 300, 50]);
    expect(state.calls.flatMap(call => call.ids)).toEqual(Array.from({ length: 650 }, (_, i) => `p-${i}`));

    // Every chunk received the exact same even 300-photo sample spanning first to last photo.
    const firstSample = state.calls[0]!.toneSetPhotoIds!;
    expect(firstSample).toHaveLength(300);
    expect(new Set(firstSample).size).toBe(300);
    expect(firstSample[0]).toBe('p-0');
    expect(firstSample[299]).toBe('p-649');
    expect(state.calls[1]!.toneSetPhotoIds).toEqual(firstSample);
    expect(state.calls[2]!.toneSetPhotoIds).toEqual(firstSample);

    // Sample spacing is uniform across the full 650-photo range (stride ~2.17 -> steps of 2 or 3).
    const indices = firstSample.map(id => Number(id.slice(2)));
    for (let i = 1; i < indices.length; i += 1) {
      const gap = indices[i]! - indices[i - 1]!;
      expect(gap).toBeGreaterThanOrEqual(2);
      expect(gap).toBeLessThanOrEqual(3);
    }

    // Result line visibly states brightness used a sample (not hidden in sr-only).
    const note = screen.getByText('Brightness was matched from a sample of 300 photos.');
    expect(note.closest('.sr-only')).toBeNull();
  });

  it('keeps <=300-photo runs identical to single-batch behaviour with no sampled-brightness note', async () => {
    state.method = makeMockMethod('set-median');
    render(
      <ProjectRoleMethods
        project={makeProject(300)}
        selectedIds={[]}
        readSource={() => Promise.reject(new Error('unused'))}
      />,
    );
    chooseSelectOption(await screen.findByRole('combobox'), state.method.program.name);
    fireEvent.click(screen.getByRole('button', { name: COPY.run }));
    await screen.findByText(COPY.summary(300, 0));

    expect(state.calls).toHaveLength(1);
    expect(state.calls[0]!.ids).toHaveLength(300);
    expect(state.calls[0]!.toneSetPhotoIds).toBeUndefined();
    expect(screen.queryByText(/sample of 300 photos/i)).toBeNull();
  });

  it('does not show the sampled-brightness note when the automation does not match brightness or when tone prepass failed', async () => {
    state.method = makeMockMethod('preserve');
    const view = render(
      <ProjectRoleMethods
        project={makeProject(320)}
        selectedIds={[]}
        readSource={() => Promise.reject(new Error('unused'))}
      />,
    );
    chooseSelectOption(await screen.findByRole('combobox'), state.method.program.name);
    fireEvent.click(screen.getByRole('button', { name: COPY.run }));
    await screen.findByText(COPY.summary(320, 0));
    expect(state.calls.map(c => c.ids.length)).toEqual([300, 20]);
    expect(screen.queryByText(/sample of 300 photos/i)).toBeNull();

    // Tone-sync method whose pre-pass failed on every photo must not claim brightness was matched from a sample.
    view.unmount();
    state.calls = [];
    state.method = makeMockMethod('set-median');
    state.holdReason = 'tone-set-unavailable';
    render(
      <ProjectRoleMethods
        project={makeProject(320)}
        selectedIds={[]}
        readSource={() => Promise.reject(new Error('unused'))}
      />,
    );
    chooseSelectOption(await screen.findByRole('combobox'), state.method.program.name);
    fireEvent.click(screen.getByRole('button', { name: COPY.run }));
    await screen.findByText(COPY.summary(0, 320));
    expect(screen.queryByText(/sample of 300 photos/i)).toBeNull();
  });

  it('supports Cancel mid-chunk 2, Continue with the same 300-photo tone sample, enabled Start Over, and clears note on <=300 rerun', async () => {
    state.method = makeMockMethod('set-median');
    let release = () => {};
    state.gateOn = 'p-320';
    state.gate = new Promise<void>(resolve => { release = resolve; });

    const project = makeProject(350);
    const view = render(
      <ProjectRoleMethods
        project={project}
        selectedIds={[]}
        readSource={() => Promise.reject(new Error('unused'))}
      />,
    );
    chooseSelectOption(await screen.findByRole('combobox'), state.method.program.name);
    fireEvent.click(screen.getByRole('button', { name: COPY.run }));

    await waitFor(() => expect(state.calls).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: RUN_COPY.recipeStop }));
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 20)); });
    await screen.findByText(RUN_COPY.recipeStopped(320, 350));

    const firstSample = state.calls[0]!.toneSetPhotoIds!;
    expect(firstSample).toHaveLength(300);
    // Start Over under More is enabled even when targets > 300.
    fireEvent.click(screen.getByText(COPY.more));
    const startOver = screen.getByRole('button', { name: COPY.startOver }) as HTMLButtonElement;
    expect(startOver.disabled).toBe(false);

    // Continue runs only the 30 remaining photos, still passing the 300-photo sample (never all 350).
    state.gate = null;
    fireEvent.click(screen.getByRole('button', { name: COPY.continueRun(30) }));
    await screen.findByText(COPY.summary(350, 0));
    expect(state.calls).toHaveLength(3);
    expect(state.calls[2]!.ids).toEqual(Array.from({ length: 30 }, (_, i) => `p-${320 + i}`));
    expect(state.calls[2]!.toneSetPhotoIds).toEqual(firstSample);
    expect(screen.getByText('Brightness was matched from a sample of 300 photos.')).toBeTruthy();

    // Narrowing selection to <=300 photos and running fresh clears the sampled-brightness note.
    view.rerender(
      <ProjectRoleMethods
        project={project}
        selectedIds={['p-0', 'p-1', 'p-2']}
        readSource={() => Promise.reject(new Error('unused'))}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: COPY.runAgain }));
    await screen.findByText(COPY.summary(3, 0));
    expect(screen.queryByText(/sample of 300 photos/i)).toBeNull();
  });

  it('stops at a failure in chunk 2 without running chunk 3, and a fresh re-run uses the identical tone sample', async () => {
    state.method = makeMockMethod('set-median');
    state.failOn = 'p-450';
    render(
      <ProjectRoleMethods
        project={makeProject(650)}
        selectedIds={[]}
        readSource={() => Promise.reject(new Error('unused'))}
      />,
    );
    chooseSelectOption(await screen.findByRole('combobox'), state.method.program.name);
    fireEvent.click(screen.getByRole('button', { name: COPY.run }));
    await screen.findByText(RUN_COPY.recipeStopped(450, 650));
    // Chunk 3 never ran, and only the 450 photos visited count as checked.
    expect(state.calls.map(call => call.ids.length)).toEqual([300, 300]);
    expect(screen.getByText(COPY.summary(450, 0))).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.continueRun(200) })).toBeTruthy();
    const firstSample = state.calls[0]!.toneSetPhotoIds!;

    // Start Over re-runs every photo once, with the same sample as the first run.
    state.failOn = null;
    state.calls = [];
    fireEvent.click(screen.getByText(COPY.more));
    fireEvent.click(screen.getByRole('button', { name: COPY.startOver }));
    await screen.findByText(COPY.summary(650, 0));
    expect(state.calls.flatMap(call => call.ids)).toEqual(Array.from({ length: 650 }, (_, i) => `p-${i}`));
    for (const call of state.calls) expect(call.toneSetPhotoIds).toEqual(firstSample);
  });

  it('completes a 301-photo set-median run through the real runProjectRoleBatch without throwing on the 300-photo cap', async () => {
    state.useRealBatch = true;
    const toneProgram: RoleProgram = {
      schema: ROLE_PROGRAM_SCHEMA,
      templateId: 'role-chunk-tone',
      name: 'Even brightness',
      description: 'Match brightness across the set.',
      execution: 'device-local',
      parameters: [],
      pre: [
        {
          id: 'tone',
          kind: 'adjust',
          intent: 'Match subject brightness',
          where: { role: 'subject' },
          node: { type: 'exposure', params: { exposure: 0.4, blackLevel: 0 } },
          toneSync: { mode: 'set-median', maxExposureEv: 1, matchWhiteBalance: false, direction: 'neutral' },
        },
      ],
      reframe: null,
      post: [],
      policies: { personProtection: 'fail-closed', browserFallback: 'degrade', toneSync: 'set-median' },
    };
    const samplePx = syntheticPhoto(64, 90);
    const sample = await prepareProjectRoleSample(toneProgram, {
      photoId: 'sample-0',
      source: { width: samplePx.width, height: samplePx.height, data: samplePx.rgba },
      peopleChecked: 'clear',
    });
    expect(sample.raster).not.toBeNull();
    state.method = await synthesizeProjectRoleMethod(toneProgram, [sample]);
    expect(state.method).not.toBeNull();

    const tiny = syntheticPhoto(32, 90);
    render(
      <ProjectRoleMethods
        project={makeProject(301, 'p-real-301')}
        selectedIds={[]}
        readSource={(async () => tiny) as never}
      />,
    );
    chooseSelectOption(await screen.findByRole('combobox'), state.method!.program.name);
    fireEvent.click(screen.getByRole('button', { name: COPY.run }));

    await waitFor(() => {
      const summary = screen.queryByText(/^(\d+) of \d+ ready · (\d+) held for review$/);
      expect(summary).not.toBeNull();
      const match = /^(\d+) of \d+ ready · (\d+) held for review$/.exec(summary!.textContent ?? '');
      expect(Number(match?.[1]) + Number(match?.[2])).toBe(301);
      expect(screen.queryByRole('button', { name: RUN_COPY.recipeStop })).toBeNull();
    }, { timeout: 60_000 });
    expect(state.calls.map(c => c.ids.length)).toEqual([300, 1]);
    expect(state.calls[0]!.toneSetPhotoIds).toHaveLength(300);
    expect(state.calls[1]!.toneSetPhotoIds).toEqual(state.calls[0]!.toneSetPhotoIds);
    expect(screen.queryByText(COPY.loadFailed)).toBeNull();
    expect(screen.queryByText(/Stopped after/)).toBeNull();
    expect(screen.getByText('Brightness was matched from a sample of 300 photos.')).toBeTruthy();
  }, 90_000);
});
