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

function renderThree(onSaved: (name: string) => void = () => {}, onClose: () => void = () => {}) {
  const photos = ['a', 'b', 'c'].map(doc);
  const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: photos } as unknown as LibraryProject;
  const sample = (photo: (typeof photos)[number]) => ({ photo });
  render(<TooltipProvider><AskSetProjectLookSave onClose={onClose} onSaved={onSaved} offer={{
    project, samples: photos.map(sample), isCurrent: () => true,
    settings: { name: 'Look', request: 'r', margin: 0.1, background: '#ffffff', shadow: 'keep', size: { width: 32, height: 32 } },
  }} /></TooltipProvider>);
}
const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: COPY.acceptAndSave });

const cancelButton = () => screen.getByRole<HTMLButtonElement>('button', { name: COPY.cancel });

it('keeps Cancel focusable while the save runs; clicks do nothing until it ends', async () => {
  saveCalls.status = 'quota';
  let release = () => {};
  saveCalls.gate = new Promise<void>(resolve => { release = resolve; });
  const onClose = vi.fn();
  renderThree(() => {}, onClose);
  await waitFor(() => expect(saveButton().getAttribute('aria-disabled')).toBe('false'));
  fireEvent.click(saveButton());
  await waitFor(() => expect(saveCalls.save).toBe(1));
  const cancel = cancelButton();
  cancel.focus();
  expect(document.activeElement).toBe(cancel);
  expect(cancel.disabled).toBe(false);
  expect(cancel.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(cancel);
  fireEvent.click(cancel);
  expect(document.activeElement).toBe(cancel);
  expect(onClose).not.toHaveBeenCalled();
  // Save itself is guarded too: a second press while busy does not start another save.
  fireEvent.click(screen.getByRole('button', { name: COPY.saving }));
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(saveCalls.save).toBe(1);
  release();
  expect(await screen.findByText(COPY.quota)).toBeTruthy();
  await waitFor(() => expect(cancelButton().hasAttribute('aria-disabled')).toBe(false));
  fireEvent.click(cancelButton());
  expect(onClose).toHaveBeenCalledTimes(1);
});
