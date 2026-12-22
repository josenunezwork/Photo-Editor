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

// Every photo runs the real role batch, so this is the one full-size run past its 300-photo limit.
describe('Role Methods past 300 photos through the real batch', () => {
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
      const summary = screen.queryByText(/^(\d+) ready · (\d+) held for review$/);
      expect(summary).not.toBeNull();
      const match = /^(\d+) ready · (\d+) held for review$/.exec(summary!.textContent ?? '');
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
