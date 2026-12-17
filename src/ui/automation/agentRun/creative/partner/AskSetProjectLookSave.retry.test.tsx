// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';

const tried = vi.hoisted(() => [] as string[][]);
const failNext = vi.hoisted(() => ({ on: false }));
const saveCalls = vi.hoisted(() => ({ prove: 0, save: 0, gate: null as null | Promise<void>, status: 'saved' }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => ({
  listProjectMethods: async () => ({ status: 'ready', fence: { incarnation: 'i' } }),
  saveProjectRecipeMethod: async () => {
    saveCalls.save += 1;
    if (saveCalls.gate) await saveCalls.gate;
    return { status: saveCalls.status };
  },
}));
vi.mock('@/lib/library/libraryDb', () => ({ readProjectIncarnationV1: async () => 'i' }));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', () => ({ readProjectMethodSource: async () => null }));
vi.mock('@/lib/platform/fsAccess', () => ({ ensureReadPermission: async () => true }));
vi.mock('@/ui/projects/project-methods-lazy/ProjectMethodComparison', () => ({
  ProjectMethodComparison: ({ title }: { title: string }) => <div>{title}</div>,
  prepareMethodComparison: () => null,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodBrandMarks', () => ({
  learnProjectBrandMarks: async () => ({ templates: [], photos: 0, distinctPhotos: 0 }),
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodBrowserSubject', () => ({ browserProjectMethodSubjectEvidence: {} }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodPreviewThumb', () => ({ rgbaPreviewDataUrl: () => null }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', () => ({
  acceptProjectSample: async () => true,
  prewarmProjectMethodSampleTrials: () => () => {},
  proveProjectMethod: async () => {
    saveCalls.prove += 1;
    return { context: { version: { definition: { name: 'Look' } } }, proof: {} };
  },
  tryProjectMethodOnSamples: async (_p: unknown, _v: unknown, _o: unknown, ids: string[]) => {
    tried.push([...ids]);
    if (failNext.on) { failNext.on = false; throw new Error('read'); }
    return ids.map(refId => ({ refId, trial: { result: { status: 'checks-passed', candidate: {}, receipt: {} } } }));
  },
}));

import { TooltipProvider } from '@/ui/primitives/Tooltip';
import AskSetProjectLookSave from './AskSetProjectLookSave';
import { ASK_SET_PROJECT_LOOK_COPY as COPY } from './askSetProjectLookCopy';

afterEach(() => {
  cleanup(); tried.length = 0; failNext.on = false;
  saveCalls.prove = 0; saveCalls.save = 0; saveCalls.gate = null; saveCalls.status = 'saved';
});

const doc = (id: string) => ({ id, title: id, addedAt: 1, thumbnail: null, layerCount: 1, width: 8, height: 8,
  source: { kind: 'snapshot' as const, tileDocumentId: id } });

function renderThree(onSaved: (name: string) => void = () => {}) {
  const photos = ['a', 'b', 'c'].map(doc);
  const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: photos } as unknown as LibraryProject;
  const sample = (photo: (typeof photos)[number]) => ({ photo });
  render(<TooltipProvider><AskSetProjectLookSave onClose={() => {}} onSaved={onSaved} offer={{
    project, samples: photos.map(sample), isCurrent: () => true,
    settings: { name: 'Look', request: 'r', margin: 0.1, background: '#ffffff', shadow: 'keep', size: { width: 32, height: 32 } },
  }} /></TooltipProvider>);
}
const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: COPY.acceptAndSave });

it('offers Try Again when the trial run fails with no picker, and reruns it', async () => {
  failNext.on = true;
  renderThree();
  expect(await screen.findByText(COPY.readFailed)).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(tried).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: COPY.retryPrepare }));
  await waitFor(() => expect(tried).toHaveLength(2));
  await waitFor(() => expect(saveButton().getAttribute('aria-disabled')).toBe('false'));
  expect(screen.queryByText(COPY.readFailed)).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.retryPrepare })).toBeNull();
});

it('says why Save is off when the name is blank, and a click does nothing', async () => {
  const saved = vi.fn();
  renderThree(saved);
  await waitFor(() => expect(saveButton().getAttribute('aria-disabled')).toBe('false'));
  fireEvent.change(screen.getByLabelText(COPY.name), { target: { value: '   ' } });
  const reason = screen.getByText(COPY.nameRequired);
  expect(saveButton().getAttribute('aria-disabled')).toBe('true');
  expect(saveButton().disabled).toBe(false);
  expect(saveButton().getAttribute('aria-describedby')).toBe(reason.id);
  fireEvent.click(saveButton());
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(saveCalls.prove).toBe(0);
  expect(saveCalls.save).toBe(0);
  expect(saved).not.toHaveBeenCalled();
});

it('keeps focus on Save through a save that ends with the quota message', async () => {
  saveCalls.status = 'quota';
  let release = () => {};
  saveCalls.gate = new Promise<void>(resolve => { release = resolve; });
  renderThree();
  await waitFor(() => expect(saveButton().getAttribute('aria-disabled')).toBe('false'));
  saveButton().focus();
  fireEvent.click(saveButton());
  await waitFor(() => expect(saveCalls.save).toBe(1));
  const busy = screen.getByRole<HTMLButtonElement>('button', { name: COPY.saving });
  expect(busy.disabled).toBe(false);
  expect(busy.getAttribute('aria-disabled')).toBe('true');
  // A browser drops focus to the page when a control under it goes away; emulate that, then expect it back.
  busy.blur();
  expect(document.activeElement).toBe(document.body);
  release();
  expect(await screen.findByText(COPY.quota)).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(saveButton()));
});
