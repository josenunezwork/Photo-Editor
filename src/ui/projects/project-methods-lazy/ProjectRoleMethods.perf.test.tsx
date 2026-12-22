// @vitest-environment jsdom
import { Profiler } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';

import { RECORDED_HOLD_REASON_COPY } from '@/lib/automation/recorded/recordedAutomationCopy';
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

/** Synthetic pixels only. Guards the run-time cost of a 300-photo Check Photos / recorded run. */
const batchHook = vi.hoisted(() => ({ rows: [] as RecordedProjectRunRowV1[], delayMs: 0, useReal: false }));
const state = vi.hoisted(() => ({
  method: null as ProjectRoleMethod | null,
  peopleCalls: 0,
  peopleMode: 'detected' as 'detected' | 'clear' | 'error',
  peopleSequence: [] as Array<'detected' | 'clear' | 'error'>,
}));
const roleHook = vi.hoisted(() => ({ rows: [] as ProjectRoleBatchRow[] }));
vi.mock('@/lib/automation/recorded/recordedProjectRun', async (orig) => {
  const real = await orig<typeof import('@/lib/automation/recorded/recordedProjectRun')>();
  return {
    ...real,
    runRecordedProjectBatchV1: async (...args: Parameters<typeof real.runRecordedProjectBatchV1>) => {
      if (batchHook.useReal || !batchHook.rows.length) return real.runRecordedProjectBatchV1(...args);
      const visit = args[3];
      const signal = args[4];
      for (const row of batchHook.rows) {
        signal?.throwIfAborted();
        await Promise.resolve();
        await visit(row, null);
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
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({
  runPeopleCheckWorker: async () => {
    state.peopleCalls += 1;
    const mode = state.peopleSequence.length ? state.peopleSequence.shift()! : state.peopleMode;
    if (mode === 'error') throw new Error('people-check-unavailable');
    return mode;
  },
}));
vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({
  LocalSegmentationRuntime: class {
    constructor() {
      throw new Error('LocalSegmentationRuntime must never run on the page main thread in ProjectRoleMethods');
    }
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  cleanup();
  localStorage.clear();
  batchHook.rows = [];
  batchHook.delayMs = 0;
  batchHook.useReal = false;
  roleHook.rows = [];
  state.method = null;
  state.peopleCalls = 0;
  state.peopleMode = 'detected';
  state.peopleSequence = [];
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

    const simulatedMs = await pumpUntil(() => screen.queryByText(/200 of 300 ready · 100 held/i) !== null);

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
      expect(screen.getByText(/0 of 15 ready · 15 held for review/i)).toBeTruthy();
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
    await pumpUntil(() => screen.queryByText(/^Checked [1-9]\d* of 300/) !== null);
    await pumpFor(500);
    fireEvent.click(screen.getByRole('button', { name: RUN_COPY.recipeStop }));
    await pumpUntil(() => screen.queryByText(/^Stopped after \d+ of 300 photos\./) !== null);
    const stopped = screen.getByText(/^Stopped after \d+ of 300 photos\./);
    const done = Number(/after (\d+) of/.exec(stopped.textContent ?? '')?.[1]);
    expect(done).toBeGreaterThan(0);
    expect(done).toBeLessThan(300);
    // The held rows on screen are exactly the ones counted: nothing finished was left in a pending flush.
    await pumpUntil(() => screen.queryByText(new RegExp(`^0 of ${done} ready · ${done} held for review`)) !== null, 1000);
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
    const simulatedMs = await pumpUntil(() => screen.queryByText(/^0 of 300 ready · 300 held for review/) !== null);
    console.log(`[perf] role run N=300 commits=${commits} simulatedMs=${simulatedMs}`);
    // ~simulatedMs / 150 progress flushes plus the start and end commits; 30 stays the cap.
    expect(simulatedMs).toBeGreaterThanOrEqual(THROTTLE_MS);
    expect(commits).toBeLessThanOrEqual(30);
  }, 30_000);
});

describe('Card 5: off-main people checks, WebP object-URL thumbnails, and 300-row windowing', () => {
  it('delegates recorded people-checks to subjectCutoutWorkerClient with detected/clear/unavailable parity', async () => {
    batchHook.useReal = true;
    state.peopleSequence = ['detected', 'clear', 'error'];
    const brighten: RecordedStepV1 = {
      id: 's1',
      say: 'Brighten product',
      from: { historyIndex: 1, producer: 'operator-add-adjustment' },
      kind: 'role-layer',
      literal: {
        id: 's1',
        kind: 'adjust',
        intent: 'Brighten',
        where: { role: 'subject' },
        node: { type: 'exposure', params: { exposure: 0.3 } },
      },
      binding: { kind: 'role', where: { role: 'subject' } },
      status: 'decided',
    };
    const auto: RecordedAutomationV1 = {
      schema: 'recorded-automation-v1',
      id: 'rec-people-3',
      name: 'Skip people brighten',
      createdAt: '2026-12-12T00:00:00.000Z',
      steer: null,
      constraints: [{ kind: 'hold-if', role: 'person', present: true }],
      steps: [brighten],
    };
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([auto]));
    const project = {
      id: 'proj-people',
      createdAt: '2026-12-01T00:00:00.000Z',
      documents: ['p-person', 'p-clear', 'p-err'].map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
    } as unknown as LibraryProject;
    const px = syntheticPhoto(128);
    render(
      <ProjectRoleMethods
        project={project}
        selectedIds={[]}
        repeatGoal="Skip people brighten"
        recipeAutomationId="rec-people-3"
        readSource={(async () => px) as never}
        onOpenInEditor={() => undefined}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: RUN_COPY.recipeRun }));
    await waitFor(() => {
      expect(screen.getByText(/1 of 3 ready · 2 held for review/i)).toBeTruthy();
    }, { timeout: 10_000 });
    expect(state.peopleCalls).toBe(3);
    // Detected photo held for person, error photo held fail-closed for people-unchecked, clear photo ready.
    expect(screen.getByText(RUN_COPY.heldGroup(RECORDED_HOLD_REASON_COPY['has-person'], 1))).toBeTruthy();
    expect(screen.getByText(RUN_COPY.heldGroup(RECORDED_HOLD_REASON_COPY['people-unchecked'], 1))).toBeTruthy();
    expect(screen.getByText('p-clear.png')).toBeTruthy();
  }, 20_000);

  it('encodes WebP blob object URLs via OffscreenCanvas and revokes them on rerun and unmount', async () => {
    (globalThis as { indexedDB?: unknown }).indexedDB = {};
    const samplePx = syntheticPhoto(128);
    const sample = await prepareProjectRoleSample(program, {
      photoId: 'sample-0',
      source: { width: 128, height: 128, data: samplePx.rgba },
      peopleChecked: 'clear',
    });
    state.method = await synthesizeProjectRoleMethod(program, [sample]);
    state.peopleMode = 'clear';

    const created: string[] = [];
    const revoked: string[] = [];
    const convertTypes: string[] = [];
    vi.stubGlobal('ImageData', class FakeImageData {
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
    });
    vi.stubGlobal('OffscreenCanvas', class FakeOffscreenCanvas {
      constructor(public width: number, public height: number) {}
      getContext() {
        return { putImageData: () => undefined };
      }
      async convertToBlob(options?: { type?: string; quality?: number }) {
        convertTypes.push(`${options?.type}:${options?.quality}`);
        return new Blob([new Uint8Array([1, 2, 3])], { type: options?.type ?? 'image/webp' });
      }
    });
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    let urlSerial = 0;
    URL.createObjectURL = vi.fn(() => {
      const u = `blob:role-thumb-${++urlSerial}`;
      created.push(u);
      return u;
    });
    URL.revokeObjectURL = vi.fn((u: string) => {
      revoked.push(u);
    });

    try {
      const project = {
        id: 'p-blob',
        createdAt: '2026-12-01T00:00:00.000Z',
        documents: ['a', 'b'].map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
      } as unknown as LibraryProject;
      const px = syntheticPhoto(128);
      const { unmount } = render(
        <ProjectRoleMethods
          project={project}
          selectedIds={[]}
          readSource={(async () => px) as never}
        />,
      );
      chooseSelectOption(await screen.findByRole('combobox'), state.method!.program.name);
      const runBtn = await screen.findByRole('button', { name: COPY.run });

      // First run: 2 ready rows -> 4 blob URLs (before + after for each) encoded as image/webp @ 0.85.
      fireEvent.click(runBtn);
      await waitFor(() => expect(screen.getByText(/^2 of 2 ready$/i)).toBeTruthy(), { timeout: 10_000 });
      await waitFor(() => expect(document.querySelectorAll('img[src^="blob:role-thumb-"]').length).toBe(4), { timeout: 10_000 });
      expect(convertTypes.every(t => t === 'image/webp:0.85')).toBe(true);
      const firstRunUrls = [...created];
      expect(firstRunUrls).toHaveLength(4);
      expect(revoked).toHaveLength(0);

      // Rerun: every first-run blob URL is revoked immediately; 4 fresh URLs are created.
      fireEvent.click(screen.getByRole('button', { name: COPY.runAgain }));
      await waitFor(() => expect(created.length).toBe(8), { timeout: 10_000 });
      for (const u of firstRunUrls) expect(revoked).toContain(u);
      const secondRunUrls = created.slice(4);
      await waitFor(() => {
        const srcs = [...document.querySelectorAll('img')].map(img => img.getAttribute('src'));
        expect(srcs).toEqual(expect.arrayContaining(secondRunUrls));
      }, { timeout: 10_000 });

      // Unmount: every second-run blob URL is revoked too.
      unmount();
      for (const u of secondRunUrls) expect(revoked).toContain(u);
      expect(revoked).toHaveLength(8);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  }, 20_000);

  it('windows 300-row Ready, Held, and sample lists when scroll containers have measured viewport height', async () => {
    const N = 300;
    const caption: RecordedStepV1 = {
      id: 't1', say: 'Add caption', from: { historyIndex: 1, producer: 'operator-add-text' }, kind: 'document',
      literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } }, binding: { kind: 'literal' }, status: 'decided',
    };
    const auto: RecordedAutomationV1 = {
      schema: 'recorded-automation-v1', id: 'cap-win', name: 'Batch caption', createdAt: '2026-12-12T00:00:00.000Z',
      steer: null, constraints: [], steps: [caption],
    };
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([auto]));
    const documents = Array.from({ length: N }, (_, i) => ({
      id: `photo-${i}`, title: `product-${i}.png`, source: { kind: 'file' },
    }));
    const project = { id: 'proj-win', createdAt: '2026-12-01T00:00:00.000Z', documents } as unknown as LibraryProject;
    batchHook.rows = documents.map((d): RecordedProjectRunRowV1 => ({
      photoId: d.id, holds: [], output: { sourceDigest: 'a'.repeat(64), outputDigest: 'b'.repeat(64) },
    }));

    // Stub non-zero viewport dimensions on the scroll host (matches a 1440x900 desktop panel).
    const origHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    const origWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) { return this.hasAttribute('data-role-scroll') ? 384 : 0; },
    });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) { return this.hasAttribute('data-role-scroll') ? 640 : 0; },
    });

    try {
      render(
        <ProjectRoleMethods
          project={project}
          selectedIds={[]}
          repeatGoal="Batch caption"
          recipeAutomationId="cap-win"
          readSource={() => Promise.reject(new Error('unused'))}
          onOpenInEditor={() => undefined}
        />,
      );
      fireEvent.click(await screen.findByRole('button', { name: RUN_COPY.recipeRun }));
      await waitFor(() => expect(screen.getByText(/^300 of 300 ready$/i)).toBeTruthy(), { timeout: 10_000 });

      const scrollHost = document.querySelector<HTMLDivElement>('[data-role-scroll="recipe-ready"]')!;
      expect(scrollHost).toBeTruthy();
      const initialItems = scrollHost.querySelectorAll('li');
      console.log(`[perf] windowed 300-row Ready: mounted=${initialItems.length} of ${N}`);
      // Viewport 384px / 128px stride = 3 rows + overscan, 3 cols: about 18 mounted items (vs 300 unwindowed).
      expect(initialItems.length).toBeGreaterThan(0);
      expect(initialItems.length).toBeLessThan(60);
      expect(scrollHost.textContent).toContain('product-0.png');
      expect(scrollHost.textContent).not.toContain('product-299.png');

      // Scrolling down to the bottom renders the tail rows instead of the head rows.
      Object.defineProperty(scrollHost, 'scrollTop', { configurable: true, writable: true, value: 12_400 });
      fireEvent.scroll(scrollHost);
      await waitFor(() => expect(scrollHost.textContent).toContain('product-299.png'));
      expect(scrollHost.textContent).not.toContain('product-0.png');
      expect(scrollHost.querySelectorAll('li').length).toBeLessThan(60);

      // Role method 300-row Held list is also windowed.
      cleanup();
      (globalThis as { indexedDB?: unknown }).indexedDB = {};
      const samplePx = syntheticPhoto(128);
      const sample = await prepareProjectRoleSample(program, {
        photoId: 'sample-0', source: { width: 128, height: 128, data: samplePx.rgba }, peopleChecked: 'clear',
      });
      state.method = await synthesizeProjectRoleMethod(program, [sample]);
      roleHook.rows = documents.map((d): ProjectRoleBatchRow => ({
        photoId: d.id, output: null, confidence: { tier: 'hold', reasons: ['person-detected'] } as unknown as ProjectRoleBatchRow['confidence'],
      }));
      render(<ProjectRoleMethods project={project} selectedIds={[]} readSource={(async () => syntheticPhoto(8)) as never} />);
      chooseSelectOption(await screen.findByRole('combobox'), state.method!.program.name);
      fireEvent.click(await screen.findByRole('button', { name: COPY.run }));
      await waitFor(() => expect(screen.getByText(/0 of 300 ready · 300 held/i)).toBeTruthy(), { timeout: 10_000 });
      const heldHost = document.querySelector<HTMLDivElement>('[data-role-scroll="held"]')!;
      const mountedHeld = heldHost.querySelectorAll('li').length;
      console.log(`[perf] windowed 300-row Held: mounted=${mountedHeld} of ${N}`);
      expect(mountedHeld).toBeGreaterThan(0);
      expect(mountedHeld).toBeLessThan(30);
    } finally {
      if (origHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', origHeight);
      else delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
      if (origWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origWidth);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    }
  }, 20_000);
});
