// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildApprovedMarginTextSetting, encodeApprovedMarginMarkPng } from '@/lib/automation/generalImage/methodBrandMarks';
import { digestGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { withdrawObjectModelDownload } from '@/ui/projects/away/objectModelAsk';
import { closeObjectModelDevice, objectModelDevice, photoThatNeedsTheModel } from '@/ui/projects/away/objectModelDevice.testFixture';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import type { ProjectSampleTrial } from './projectMethodFlow';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './projectMethodHandBuilt';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

// The three changes a saved look takes in the list. Each proves the changed look on its samples again, so each may need
// the look model: the real subject evidence, page client and model worker run here, with a counted network.

vi.mock('@litertjs/core', () => ({ loadLiteRt: async () => undefined, isWebGPUSupported: () => false, loadAndCompile: vi.fn(), Tensor: class {} }));
const ports = vi.hoisted(() => ({ readSaved: vi.fn(), tryOnSamples: vi.fn(), save: vi.fn(), accept: vi.fn() }));
vi.mock('./projectMethodFlow', async original => ({
  ...await original<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: ports.readSaved,
  tryProjectMethodOnSamples: ports.tryOnSamples, saveProvenProjectMethod: ports.save, acceptProjectSample: ports.accept,
}));
// The fake device stands in for every worker the page makes; the trial pool's early one would reset it.
vi.mock('./projectMethodSampleTrialClient', async original => ({
  ...await original<typeof import('./projectMethodSampleTrialClient')>(), prewarmProjectMethodSampleTrials: () => undefined,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }) }));

const STEP = 'Hold kits';
const ids = ['a', 'b', 'c'];
const project = { id: 'catalogue', documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 2, height: 2,
  source: { kind: 'snapshot', tileDocumentId: id } })) } as LibraryProject;
const signals: (AbortSignal | undefined)[] = [];
let settled = 0;

beforeEach(async () => {
  localStorage.clear();
  signals.length = 0;
  settled = 0;
  const plain = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'White look', request: 'White look' });
  if (plain.definition.schema !== 'general-image-method-v6') throw new Error('Expected a v6 look');
  const rgba = new Uint8Array(12 * 10 * 4);
  for (let i = 0; i < 120; i++) rgba.set(i % 3 ? [255, 255, 255, 255] : [20, 20, 20, 255], i * 4);
  const mark = await encodeApprovedMarginMarkPng({ width: 12, height: 10, rgba });
  const definition = { ...plain.definition, artifact: { ...plain.definition.artifact, marginText: await buildApprovedMarginTextSetting([mark]),
    capabilities: [{ capabilityId: 'hold-kits', name: STEP, sentence: 'Hold kits for review.', runtime: 'capability-js-v1', stdRevision: 'capability-std-v2',
      runtimeDigest: 'a'.repeat(64), stage: 'pre-check', inputKind: 'photo-rgba8', outputKind: 'verdict',
      limits: { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 },
      source: 'function run() { return new Uint8Array([1, 0]); }', sourceDigest: 'b'.repeat(64), proofDigest: 'c'.repeat(64), contentDigest: 'd'.repeat(64) }] } } as typeof plain.definition;
  const version: GeneralImageMethodVersion = { ...plain, definition, contentDigest: await digestGeneralImageMethodDefinition(definition) };
  ports.readSaved.mockResolvedValue({ methods: [{ methodId: version.methodId, name: 'White look',
    versions: [{ version, proof: { parameters: {}, trials: ids.map(id => ({ sample: { id } })) }, stale: false }] }] });
  ports.tryOnSamples.mockImplementation(async (_project, next: GeneralImageMethodVersion, _parameters, refIds: readonly string[], _read, _onProgress,
    signal: AbortSignal | undefined, evidence: NonNullable<ProjectMethodExecutionPorts['subjectEvidence']>) => {
    signals.push(signal);
    const trials: ProjectSampleTrial[] = [];
    try {
      for (const refId of refIds) {
        await evidence(next.definition, photoThatNeedsTheModel() as LocalMethodSource, signal);
        trials.push({ refId, witness: null, trial: null, reason: 'No product was found.' });
      }
    } catch { /* The real one stops at an abort too. */ } finally { settled += 1; }
    return trials;
  });
});
afterEach(async () => {
  cleanup();
  sessionStorage.clear();
  withdrawObjectModelDownload();
  await closeObjectModelDevice();
  // The stopped download still reports through the fake device's page.
  await new Promise(resolve => setTimeout(resolve, 50));
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const actions = [
  ['remove a margin mark', () => screen.findByRole('button', { name: COPY.removeApprovedMarginMarkLabel(0) })],
  ['switch a step', () => screen.findByRole('switch', { name: COPY.stepSwitchLabel(STEP) })],
  ['remove a step', () => screen.findByRole('button', { name: COPY.removeStepLabel(STEP) })],
] as const;
const open = () => render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
const need = () => document.querySelector<HTMLElement>('[data-object-model-need]')!;

it.each(actions)('%s: asks, requests nothing before Download, and saves nothing', async (_name, control) => {
  const device = objectModelDevice();
  open();
  fireEvent.click(await control());
  await vi.waitFor(() => expect(need()).not.toBeNull(), 10_000);
  const download = await within(need()).findByRole('button', { name: 'Download' });
  expect(settled).toBe(1);
  expect(device.modelRequests()).toBe(0);
  fireEvent.click(within(need()).getByRole('button', { name: 'Not Now' }));
  expect(need().textContent).toContain('3 photos can’t get this look without the download.');
  expect(device.modelRequests()).toBe(0);
  fireEvent.click(within(need()).getByRole('button', { name: 'Download…' }));
  expect(download.isConnected).toBe(false);
  fireEvent.click(within(need()).getByRole('button', { name: 'Download' }));
  await vi.waitFor(() => expect(device.modelRequests()).toBe(1));
  expect(ports.save).not.toHaveBeenCalled();
});

it.each(actions)('%s: pressed while the download runs, it ends when the dialog closes, and saves nothing', async (_name, control) => {
  const device = objectModelDevice();
  const view = open();
  fireEvent.click(await control());
  await vi.waitFor(() => expect(need()).not.toBeNull(), 10_000);
  fireEvent.click(await within(need()).findByRole('button', { name: 'Download' }));
  await vi.waitFor(() => expect(device.modelRequests()).toBe(1));
  // Switching or removing a step whose samples failed leads to the samples; the list holds the control again after a reopen.
  view.unmount();
  open();
  fireEvent.click(await control());
  await vi.waitFor(() => expect(ports.tryOnSamples).toHaveBeenCalledTimes(2));
  await new Promise(resolve => setTimeout(resolve, 300));
  expect(settled).toBe(1);
  cleanup();
  await vi.waitFor(() => expect(settled).toBe(2));
  expect(signals[1]?.aborted).toBe(true);
  expect(ports.accept).not.toHaveBeenCalled();
  expect(ports.save).not.toHaveBeenCalled();
});
