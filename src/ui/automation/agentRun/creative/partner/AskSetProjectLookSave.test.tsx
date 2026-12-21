// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';

const tried = vi.hoisted(() => [] as string[][]);
const failNext = vi.hoisted(() => ({ on: false, gate: null as null | Promise<void> }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => ({
  listProjectMethods: async () => ({ status: 'ready', fence: { incarnation: 'i' } }),
  saveProjectRecipeMethod: async () => ({ status: 'saved' }),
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
  proveProjectMethod: async () => null,
  tryProjectMethodOnSamples: async (_p: unknown, _v: unknown, _o: unknown, ids: string[]) => {
    tried.push([...ids]);
    if (failNext.on) { failNext.on = false; throw new Error('read'); }
    if (failNext.gate) await failNext.gate;
    return ids.map(refId => ({ refId, trial: { result: { status: 'checks-passed', candidate: {}, receipt: {} } } }));
  },
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodHandBuilt', () => ({
  handBuiltMethodVersion: async () => ({ methodId: 'm' }),
}));

import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import AskSetProjectLookSave from './AskSetProjectLookSave';
import { ASK_SET_PROJECT_LOOK_COPY as COPY } from './askSetProjectLookCopy';

afterEach(() => { cleanup(); tried.length = 0; failNext.on = false; failNext.gate = null; });

const doc = (id: string) => ({ id, title: id, addedAt: 1, thumbnail: null, layerCount: 1, width: 8, height: 8,
  source: { kind: 'snapshot' as const, tileDocumentId: id } });

it('tries the default three, then reruns on the photos the person swapped in', async () => {
  const photos = ['a', 'b', 'c', 'd', 'e'].map(doc);
  const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: photos } as unknown as LibraryProject;
  const sample = (photo: (typeof photos)[number]) => ({ photo });
  render(<TooltipProvider><AskSetProjectLookSave onClose={() => {}} onSaved={() => {}} offer={{
    project, samples: photos.slice(0, 3).map(sample), candidates: photos.map(sample), isCurrent: () => true,
    settings: { name: 'Look', request: 'r', margin: 0.1, background: '#ffffff', shadow: 'keep', size: { width: 32, height: 32 } },
  }} /></TooltipProvider>);
  const accept = await screen.findByRole<HTMLButtonElement>('button', { name: COPY.acceptAndSave });
  await waitFor(() => expect(accept.getAttribute('aria-disabled')).toBe('false'));
  expect(tried).toEqual([['a', 'b', 'c']]);

  chooseSelectOption(screen.getByRole('combobox', { name: COPY.swapWith('b') }), 'e');
  await waitFor(() => expect(tried).toHaveLength(2));
  expect(tried[1]).toEqual(['a', 'c', 'e']);

  fireEvent.click(screen.getByRole('checkbox', { name: 'd' }));
  await waitFor(() => expect(tried).toHaveLength(3));
  expect(tried[2]).toEqual(['a', 'c', 'd', 'e']);

  fireEvent.click(screen.getByRole('checkbox', { name: 'a' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'c' }));
  expect(await screen.findByText(COPY.pickTooFew)).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: COPY.acceptAndSave }).getAttribute('aria-disabled')).toBe('true');
});

it('names one step, says saving changes no photo, and states the five-photo limit once', async () => {
  const photos = ['a', 'b', 'c', 'd', 'e', 'f'].map(doc);
  const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: photos } as unknown as LibraryProject;
  const sample = (photo: (typeof photos)[number]) => ({ photo });
  render(<TooltipProvider><AskSetProjectLookSave onClose={() => {}} onSaved={() => {}} offer={{
    project, samples: photos.slice(0, 3).map(sample), candidates: photos.map(sample), isCurrent: () => true,
    settings: { name: 'Look', request: 'r', margin: 0.1, background: '#ffffff', shadow: 'keep', size: { width: 32, height: 32 } },
  }} /></TooltipProvider>);
  const dialog = await screen.findByRole('dialog', { name: 'Save as Look' });
  expect(screen.getByText('Tried on 3 photos from this project at 32 × 32 px. Saving adds a look to this project. No photo changes.')).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Save Look' })).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: 'd' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'e' }));
  const legend = dialog.querySelector('legend')!;
  expect(legend.textContent).toBe('Sample photos 5 of 5');
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'f' }).disabled).toBe(true);
  expect(dialog.textContent).not.toContain('Clear one to pick another');
  expect(COPY.changed).toBe('The set or project changed. Open Save as Look again to review it.');
});

it('drops an old read error when a swapped sample reruns, and shows preparing until the trials land', async () => {
  const photos = ['a', 'b', 'c', 'd'].map(doc);
  const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: photos } as unknown as LibraryProject;
  const sample = (photo: (typeof photos)[number]) => ({ photo });
  failNext.on = true;
  render(<TooltipProvider><AskSetProjectLookSave onClose={() => {}} onSaved={() => {}} offer={{
    project, samples: photos.slice(0, 3).map(sample), candidates: photos.map(sample), isCurrent: () => true,
    settings: { name: 'Look', request: 'r', margin: 0.1, background: '#ffffff', shadow: 'keep', size: { width: 32, height: 32 } },
  }} /></TooltipProvider>);
  expect(await screen.findByText(COPY.readFailed)).toBeTruthy();

  let release = () => {};
  failNext.gate = new Promise<void>(resolve => { release = resolve; });
  fireEvent.click(screen.getByRole('checkbox', { name: 'c' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'd' }));
  await waitFor(() => expect(tried.length).toBeGreaterThanOrEqual(2));
  expect(screen.queryByText(COPY.readFailed)).toBeNull();
  expect(screen.getByText(COPY.preparing)).toBeTruthy();
  release();
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: COPY.acceptAndSave }).getAttribute('aria-disabled')).toBe('false'));
  expect(screen.queryByText(COPY.readFailed)).toBeNull();
  expect(screen.queryByText(COPY.preparing)).toBeNull();
});

it('can swap in a candidate photo whose id matches the sentinel prefix', async () => {
  const photos = ['a', 'b', 'c', '__swap__'].map(doc);
  const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: photos } as unknown as LibraryProject;
  const sample = (photo: (typeof photos)[number]) => ({ photo });
  render(<TooltipProvider><AskSetProjectLookSave onClose={() => {}} onSaved={() => {}} offer={{
    project, samples: photos.slice(0, 3).map(sample), candidates: photos.map(sample), isCurrent: () => true,
    settings: { name: 'Look', request: 'r', margin: 0.1, background: '#ffffff', shadow: 'keep', size: { width: 32, height: 32 } },
  }} /></TooltipProvider>);
  const accept = await screen.findByRole<HTMLButtonElement>('button', { name: COPY.acceptAndSave });
  await waitFor(() => expect(accept.getAttribute('aria-disabled')).toBe('false'));

  chooseSelectOption(screen.getByRole('combobox', { name: COPY.swapWith('b') }), '__swap__');
  await waitFor(() => expect(tried).toHaveLength(2));
  expect(tried[1]).toEqual(['a', 'c', '__swap__']);
});
