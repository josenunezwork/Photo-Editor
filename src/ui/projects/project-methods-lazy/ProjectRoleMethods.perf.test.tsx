// @vitest-environment jsdom
import { Profiler } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';

import { RECORDED_AUTOMATIONS_STORAGE_KEY } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { RecordedProjectRunRowV1 } from '@/lib/automation/recorded/recordedProjectRun';
import {
  prepareProjectRoleSample,
  synthesizeProjectRoleMethod,
  type ProjectRoleMethod,
} from '@/lib/automation/generalImage/projectMethodSynthesis';
import { ROLE_PROGRAM_SCHEMA, type RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import type { ProjectRoleBatchRow } from '@/lib/automation/generalImage/projectRoleBatch';
import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_RUN_AUTOMATION_COPY as RUN_COPY } from '@/ui/projects/recorded-lazy/projectRunAutomationCopy';
import { ProjectRoleMethods } from '@/ui/projects/project-methods-lazy/ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as COPY } from '@/ui/projects/project-methods-lazy/projectRoleMethodCopy';

/** Synthetic pixels only. Guards the run-time cost of a 300-photo Check Other Photos / recorded run. */
const batchHook = vi.hoisted(() => ({ rows: [] as RecordedProjectRunRowV1[], delayMs: 0 }));
const state = vi.hoisted(() => ({ method: null as ProjectRoleMethod | null, peopleCalls: 0 }));
const roleHook = vi.hoisted(() => ({ rows: [] as ProjectRoleBatchRow[] }));
vi.mock('@/lib/automation/recorded/recordedProjectRun', async (orig) => {
  const real = await orig<typeof import('@/lib/automation/recorded/recordedProjectRun')>();
  return {
    ...real,
    runRecordedProjectBatchV1: async (_auto: unknown, _ids: unknown, _read: unknown, visit: (row: RecordedProjectRunRowV1, raster: null) => void, signal?: AbortSignal) => {
      for (const row of batchHook.rows) {
        signal?.throwIfAborted();
        await Promise.resolve();
        visit(row, null);
        await new Promise((resolve) => setTimeout(resolve, batchHook.delayMs));
      }
    },
  };
});
vi.mock('@/lib/automation/generalImage/projectRoleBatch', async (orig) => {
  const real = await orig<typeof import('@/lib/automation/generalImage/projectRoleBatch')>();
  return {
    ...real,
    // Only the 300-row commit test supplies rows; every other test runs the real batch.
    runProjectRoleBatch: (...args: Parameters<typeof real.runProjectRoleBatch>) => {
      if (!roleHook.rows.length) return real.runProjectRoleBatch(...args);
      const visit = args[3];
      return (async () => {
        for (const row of roleHook.rows) {
          await Promise.resolve();
          await visit(row, null, null);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      })();
    },
  };
});
vi.mock('@/lib/automation/generalImage/projectRoleMethodLibrary', async (orig) => {
  const real = await orig<typeof import('@/lib/automation/generalImage/projectRoleMethodLibrary')>();
  return {
    ...real,
    listProjectRoleMethods: async () => ({ incarnation: 1, methods: state.method ? [state.method] : [], queues: new Map() }),
  };
});
vi.mock('@/ui/canvas/segmentation-lazy/projectPhotoSubjectAnalyzer', () => ({
  localProjectPhotoPeopleModel: () => ({}),
  detectProjectPhotoPeople: async () => { state.peopleCalls += 1; return 'detected'; },
}));
vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({ LocalSegmentationRuntime: class {} }));

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  localStorage.clear();
  batchHook.rows = [];
  batchHook.delayMs = 0;
  roleHook.rows = [];
  state.method = null;
  state.peopleCalls = 0;
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
});

/**
 * The progress throttle (`throttledUpdate`, 150 ms) reads performance.now and setTimeout, so under machine load a
 * wall-clock run commits ~wall/150 times. These tests run the click-to-finish part on a simulated clock instead: only
 * setTimeout/clearTimeout/performance are faked (React's scheduler and microtasks stay real), and time moves in fixed
 * steps, so the commit count depends on simulated duration / 150 ms and not on how busy the machine is.
 */
const THROTTLE_MS = 150;
const STEP_MS = 10;
function useSimulatedClock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
}
/** Advances simulated time in STEP_MS steps until `done()`; returns the simulated ms that passed. */
async function pumpUntil(done: () => boolean, maxMs = 120_000) {
  let elapsed = 0;
  while (!done()) {
    if (elapsed >= maxMs) throw new Error(`not finished after ${maxMs} simulated ms`);
    await act(async () => { await vi.advanceTimersByTimeAsync(STEP_MS); });
    elapsed += STEP_MS;
  }
  return elapsed;
}
async function pumpFor(ms: number) {
  for (let t = 0; t < ms; t += STEP_MS) await act(async () => { await vi.advanceTimersByTimeAsync(STEP_MS); });
}

function syntheticPhoto(size: number) {
  const rgba = new Uint8Array(size * size * 4);
  const lo = size >> 2, hi = size - lo;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4;
      const inside = x >= lo && x < hi && y >= lo && y < hi;
      rgba[p] = inside ? 60 : 246;
      rgba[p + 1] = inside ? 80 : 246;
      rgba[p + 2] = inside ? 110 : 246;
      rgba[p + 3] = 255;
    }
  }
  return { width: size, height: size, rgba };
}

const program: RoleProgram = {
  schema: ROLE_PROGRAM_SCHEMA,
  templateId: 'audit-held-thumbs',
  name: 'Brighten subject',
  description: 'Brighten the product.',
  execution: 'device-local',
  parameters: [],
  pre: [
    {
      id: 'brighten',
      kind: 'adjust',
      intent: 'Brighten product',
      where: { role: 'subject' },
      node: { type: 'exposure', params: { exposure: 0.4 } },
    },
  ],
  reframe: null,
  post: [],
  policies: { personProtection: 'fail-closed', browserFallback: 'degrade' },
};


describe('recorded run commits', () => {
  it('batches row updates instead of committing 300 full re-renders with linear title() scans', async () => {
    const N = 300;
    const caption: RecordedStepV1 = {
      id: 't1',
      say: 'Add caption',
      from: { historyIndex: 1, producer: 'operator-add-text' },
      kind: 'document',
      literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
      binding: { kind: 'literal' },
      status: 'decided',
    };
    const auto: RecordedAutomationV1 = {
      schema: 'recorded-automation-v1',
      id: 'cap-300',
      name: 'Batch caption',
      createdAt: '2026-12-12T00:00:00.000Z',
      steer: null,
      constraints: [],
      steps: [caption],
    };
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([auto]));

    const documents = Array.from({ length: N }, (_, i) => ({
      id: `photo-${i}`,
      title: `product-${i}.png`,
      source: { kind: 'file' },
    }));
    const selectedIds = documents.map((d) => d.id);
    const project = {
      id: 'proj-300',
      createdAt: '2026-12-01T00:00:00.000Z',
      documents,
    } as unknown as LibraryProject;

    batchHook.rows = documents.map((d, i): RecordedProjectRunRowV1 =>
      i % 3 === 0
        ? { photoId: d.id, holds: [{ stepId: 't1', reason: 'text-does-not-fit' }], output: null }
        : { photoId: d.id, holds: [], output: { sourceDigest: 'a'.repeat(64), outputDigest: 'b'.repeat(64) } },
    );

    let commitCount = 0;
    let runCommits = 0;
    let runActualMs = 0;
    let countingRun = false;

    render(
      <Profiler
        id="ProjectRoleMethods"
        onRender={(_id, _phase, actualDuration) => {
          commitCount += 1;
          if (countingRun) {
            runCommits += 1;
            runActualMs += actualDuration;
          }
        }}
      >
        <ProjectRoleMethods
          project={project}
          selectedIds={selectedIds}
          repeatGoal="Batch caption"
          recipeAutomationId="cap-300"
          readSource={() => Promise.reject(new Error('unused'))}
          onOpenInEditor={() => undefined}
        />
      </Profiler>,
    );

    const runBtn = await screen.findByRole('button', { name: RUN_COPY.recipeRun });
    countingRun = true;
    useSimulatedClock();
    fireEvent.click(runBtn);

    const simulatedMs = await pumpUntil(() => screen.queryByText(/200 ready · 100 held/i) !== null);

    console.log(
      `[perf] N=${N} recorded batch (0ms image work): runCommits=${runCommits} (totalCommits=${commitCount}), reactActualDuration=${runActualMs.toFixed(1)}ms, simulatedMs=${simulatedMs}`,
    );

    // Updating UI once per photo causes 300+ full commits and >1s of pure React/DOM churn (O(N^3) photos.find + O(N^2) selectedIds.includes).
    // Progress updates during a 300-photo run should be throttled/batched (e.g. <= 30 commits).
    // On the simulated clock the run takes ~simulatedMs, so the throttle allows ~simulatedMs / 150 flushes; 30 stays the cap.
    expect(simulatedMs).toBeGreaterThanOrEqual(THROTTLE_MS);
    expect(runCommits).toBeLessThanOrEqual(30);
  }, 30_000);
});


describe('held rows', () => {
  it('generates held row before-thumbnails from the source already read in runProjectRoleBatch instead of re-reading every held photo', async () => {
    // Provide minimal indexedDB sentinel so ProjectRoleMethods reads stored methods
    (globalThis as { indexedDB?: unknown }).indexedDB = {};

    const samplePx = syntheticPhoto(128);
    const sample = await prepareProjectRoleSample(program, {
      photoId: 'sample-0',
      source: { width: samplePx.width, height: samplePx.height, data: samplePx.rgba },
      peopleChecked: 'clear',
    });
    expect(sample.raster).not.toBeNull();
    state.method = await synthesizeProjectRoleMethod(program, [sample]);
    expect(state.method).not.toBeNull();

    const N = 15;
    const documents = Array.from({ length: N }, (_, i) => ({
      id: `held-${i}`,
      title: `held-${i}.png`,
      source: { kind: 'file' },
    }));
    const project = {
      id: 'p-held',
      createdAt: '2026-12-01T00:00:00.000Z',
      documents,
    } as unknown as LibraryProject;

    const px = syntheticPhoto(64);
    let readSourceCalls = 0;
    const readSource = async () => {
      readSourceCalls += 1;
      return px;
    };

    let postRunThumbCommits = 0;
    let afterBatch = false;

    render(
      <Profiler
        id="ProjectRoleMethods-held"
        onRender={() => {
          if (afterBatch) postRunThumbCommits += 1;
        }}
      >
        <ProjectRoleMethods
          project={project}
          selectedIds={[]}
          readSource={readSource as never}
        />
      </Profiler>,
    );

    chooseSelectOption(await screen.findByRole('combobox'), state.method!.program.name);

    const runBtn = await screen.findByRole('button', { name: COPY.run });
    fireEvent.click(runBtn);

    // Wait for batch to finish
    await waitFor(() => {
      expect(screen.getByText(/0 ready · 15 held for review/i)).toBeTruthy();
    }, { timeout: 10_000 });
    afterBatch = true;

    // Wait for the post-batch useEffect to finish re-reading every held photo and rendering its <img>
    await waitFor(() => {
      expect(document.querySelectorAll('img').length).toBe(N);
    }, { timeout: 10_000 });

    console.log(
      `[perf] N=${N} held photos: readSourceCalls=${readSourceCalls} (expected ${N}), peopleDetectionCalls=${state.peopleCalls} (expected ${N}), postBatchThumbCommits=${postRunThumbCommits}`,
    );

    // Each held photo's source raster was already passed to visit(row, raster, source) at ProjectRoleMethods.tsx:492.
    // Re-reading every held photo in the post-run useEffect doubles full image decodes + ML people-detection calls.
    expect(readSourceCalls).toBe(N);
    expect(state.peopleCalls).toBe(N);
  }, 20_000);
});


describe('progress is flushed in batches and at the end', () => {
  const caption: RecordedStepV1 = {
    id: 't1', say: 'Add caption', from: { historyIndex: 1, producer: 'operator-add-text' }, kind: 'document',
    literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } }, binding: { kind: 'literal' }, status: 'decided',
  };
  const auto: RecordedAutomationV1 = {
    schema: 'recorded-automation-v1', id: 'cap-300', name: 'Batch caption', createdAt: '2026-12-12T00:00:00.000Z',
    steer: null, constraints: [], steps: [caption],
  };
  const photos300 = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `photo-${i}`, title: `product-${i}.png`, source: { kind: 'file' } }));

  it('recorded run: Cancel keeps every finished row and says how many were done', async () => {
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([auto]));
    const documents = photos300(300);
    const project = { id: 'proj-cancel', createdAt: '2026-12-01T00:00:00.000Z', documents } as unknown as LibraryProject;
    batchHook.delayMs = 15;
    batchHook.rows = documents.map((d): RecordedProjectRunRowV1 => ({ photoId: d.id, holds: [{ stepId: 't1', reason: 'text-does-not-fit' }], output: null }));
    render(<ProjectRoleMethods project={project} selectedIds={[]} recipeAutomationId="cap-300" readSource={() => Promise.reject(new Error('unused'))} onOpenInEditor={() => undefined} />);
    const runButton = await screen.findByRole('button', { name: RUN_COPY.recipeRun });
    useSimulatedClock();
    fireEvent.click(runButton);
    await pumpUntil(() => screen.queryByText(/^Checking photo [1-9]\d* of 300/) !== null);
    await pumpFor(500);
    fireEvent.click(screen.getByRole('button', { name: RUN_COPY.recipeCancel }));
    await pumpUntil(() => screen.queryByText(/^Stopped after \d+ of 300 photos\./) !== null);
    const stopped = screen.getByText(/^Stopped after \d+ of 300 photos\./);
    const done = Number(/after (\d+) of/.exec(stopped.textContent ?? '')?.[1]);
    expect(done).toBeGreaterThan(0);
    expect(done).toBeLessThan(300);
    // The held rows on screen are exactly the ones counted: nothing finished was left in a pending flush.
    await pumpUntil(() => screen.queryByText(new RegExp(`^0 ready · ${done} held for review`)) !== null, 1000);
    await pumpFor(400);
    expect(screen.getByText(/^Stopped after \d+ of 300 photos\./).textContent).toBe(stopped.textContent);
  }, 30_000);

  it('role method run: a 300-photo run commits at most 30 times and ends on the full summary', async () => {
    (globalThis as { indexedDB?: unknown }).indexedDB = {};
    const samplePx = syntheticPhoto(128);
    const sample = await prepareProjectRoleSample(program, { photoId: 'sample-0', source: { width: 128, height: 128, data: samplePx.rgba }, peopleChecked: 'clear' });
    state.method = await synthesizeProjectRoleMethod(program, [sample]);
    const documents = photos300(300);
    const project = { id: 'p-role-300', createdAt: '2026-12-01T00:00:00.000Z', documents } as unknown as LibraryProject;
    roleHook.rows = documents.map((d): ProjectRoleBatchRow => ({
      photoId: d.id, output: null, confidence: { tier: 'hold', reasons: ['person-detected'] } as unknown as ProjectRoleBatchRow['confidence'],
    }));
    let commits = 0;
    let counting = false;
    render(<Profiler id="role-300" onRender={() => { if (counting) commits += 1; }}>
      <ProjectRoleMethods project={project} selectedIds={[]} readSource={(async () => syntheticPhoto(8)) as never} />
    </Profiler>);
    chooseSelectOption(await screen.findByRole('combobox'), state.method!.program.name);
    const run = await screen.findByRole('button', { name: COPY.run });
    counting = true;
    useSimulatedClock();
    fireEvent.click(run);
    const simulatedMs = await pumpUntil(() => screen.queryByText(/^0 ready · 300 held for review/) !== null);
    console.log(`[perf] role run N=300 commits=${commits} simulatedMs=${simulatedMs}`);
    // ~simulatedMs / 150 progress flushes plus the start and end commits; 30 stays the cap.
    expect(simulatedMs).toBeGreaterThanOrEqual(THROTTLE_MS);
    expect(commits).toBeLessThanOrEqual(30);
  }, 30_000);
});
