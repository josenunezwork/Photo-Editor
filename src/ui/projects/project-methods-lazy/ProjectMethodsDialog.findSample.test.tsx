// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import type { ProjectSampleSubject } from './projectMethodSampleSubject';
import type { ProjectSampleSubjectRequest } from './projectMethodSampleSubject.worker';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_SAMPLE_FILTER_COPY as FIND } from './projectMethodSampleFilterCopy';

const mocks = vi.hoisted(() => ({ readSaved: vi.fn(), readSource: vi.fn(), save: vi.fn(), submit: vi.fn(), tryOnSamples: vi.fn(), learnBrandMarks: vi.fn(),
  connection: { phase: 'absent' } }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => mocks.connection, subscribe: () => () => undefined, discover: vi.fn(), connect: vi.fn(),
} }));
// Logo learning posts to the same stubbed Worker from a pool sized by the machine's cores, so it would be counted as
// (and hold back) the chosen photos' checks. It has its own tests; here it finds nothing.
vi.mock('./projectMethodBrandMarks', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodBrandMarks')>(), learnProjectBrandMarks: mocks.learnBrandMarks,
}));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: mocks.readSaved,
  tryProjectMethodOnSamples: mocks.tryOnSamples, saveProvenProjectMethod: mocks.save,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>(),
  readProjectMethodSource: mocks.readSource,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: mocks.submit }) }));

const COUNT = 300;
const titleOf = (index: number) => `Box ${String(index).padStart(3, '0')}-${String(index % 50).padStart(2, '0')}-Recessed`;
const project = { id: 'catalogue', documents: Array.from({ length: COUNT }, (_, index) => ({
  id: `p${index}`, title: titleOf(index), width: 2, height: 2, thumbnail: 'data:image/png;base64,AAAx',
  source: { kind: 'snapshot', tileDocumentId: `p${index}` },
})) } as LibraryProject;
const found: ProjectSampleSubject = { subjectConfidence: 0.95, subjectRefusal: null };
const workerReads = vi.fn();

beforeEach(() => {
  mocks.readSaved.mockResolvedValue({ methods: [], unavailableCount: 1 });
  mocks.learnBrandMarks.mockResolvedValue(null);
  mocks.readSource.mockRejectedValue(new Error('Photo unavailable'));
  class TestWorker {
    readonly terminate = vi.fn();
    onmessage: ((event: { data: ProjectSampleSubject | null }) => void) | null = null;
    postMessage(request: ProjectSampleSubjectRequest) { workerReads(request.id); queueMicrotask(() => act(() => this.onmessage?.({ data: found }))); }
  }
  vi.stubGlobal('Worker', TestWorker);
  vi.stubGlobal('Image', class { src = ''; naturalWidth = 32; naturalHeight = 32; async decode() {} });
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage() {}, getImageData() {
      const data = new Uint8ClampedArray(32 * 32 * 4);
      for (let y = 8; y < 24; y++) for (let x = 8; x < 24; x++) data[4 * (y * 32 + x) + 3] = 255;
      return { data }; } }; }
  });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); workerReads.mockReset(); });

const optionIds = () => [...document.querySelectorAll('[data-project-method-sample-option]')].map(node => node.getAttribute('data-project-method-sample-option')!);
const chosen = () => [...document.querySelectorAll('[data-project-method-sample-option][aria-pressed="true"]')].map(node => node.getAttribute('data-project-method-sample-option')!).sort();

async function openPicker() {
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  fireEvent.click(await screen.findByRole('button', { name: COPY.newMethod }));
  await waitFor(() => expect(optionIds()).toHaveLength(COUNT), { timeout: 5000 });
  return screen.getByRole('textbox', { name: FIND.label }) as HTMLInputElement;
}

it('filters 300 options to one match without changing the chosen samples, and restores the order on clear', async () => {
  const user = userEvent.setup();
  const field = await openPicker();
  // Let the chosen photos' checks settle first.
  await waitFor(() => expect(workerReads.mock.calls.length).toBeGreaterThanOrEqual(3), { timeout: 5000 });
  for (let settled = -1; settled !== workerReads.mock.calls.length;) {
    settled = workerReads.mock.calls.length;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 150)); });
  }
  const before = optionIds();
  const picks = chosen();
  const reads = workerReads.mock.calls.length;
  const checked = new Set(workerReads.mock.calls.map(([id]) => id as string));
  expect(picks.length).toBeGreaterThanOrEqual(3);
  expect(picks.filter(id => !checked.has(id))).toEqual([]);
  await user.type(field, 'box 002-02-RECESSED');
  expect(optionIds()).toEqual(['p2']);
  expect(screen.getByText(FIND.matches(1, COUNT))).toBeTruthy();
  expect(chosen()).toEqual(picks.includes('p2') ? ['p2'] : []);
  expect(workerReads.mock.calls.length).toBe(reads);
  expect(mocks.tryOnSamples).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: FIND.clear }));
  expect(optionIds()).toEqual(before);
  expect(chosen()).toEqual(picks);
});

it('keeps a hidden selection counted and the Continue state intact', async () => {
  const user = userEvent.setup();
  const field = await openPicker();
  const picks = chosen();
  expect(picks.length).toBeGreaterThanOrEqual(3);
  const cont = screen.getByRole('button', { name: COPY.continue }) as HTMLButtonElement;
  const enabled = cont.disabled;
  await user.type(field, 'no-such-photo-name');
  expect(optionIds()).toEqual([]);
  expect(screen.getByText(FIND.noMatch)).toBeTruthy();
  expect((screen.getByRole('button', { name: COPY.continue }) as HTMLButtonElement).disabled).toBe(enabled);
  await user.click(screen.getByRole('button', { name: FIND.clear }));
  expect(chosen()).toEqual(picks);
});

it('clears on the first Esc without closing the dialog, and the X hands focus back to the field', async () => {
  const user = userEvent.setup();
  const field = await openPicker();
  await user.type(field, 'x');
  await user.keyboard('{Escape}');
  expect(field.value).toBe('');
  expect(field.isConnected).toBe(true);
  expect(document.activeElement).toBe(field);
  await user.type(field, 'x');
  await user.click(screen.getByRole('button', { name: FIND.clear }));
  expect(document.activeElement).toBe(field);
  expect(screen.queryByRole('button', { name: FIND.clear })).toBeNull();
});

it('shows the same DOM order for an empty query as without the field', async () => {
  const user = userEvent.setup();
  const field = await openPicker();
  const before = optionIds();
  await user.type(field, 'x');
  await user.clear(field);
  expect(optionIds()).toEqual(before);
});
