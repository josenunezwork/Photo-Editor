// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { noteObjectModelRefusal, OBJECT_MODEL_ALLOWED_KEY } from '@/lib/segmentation/objectModelChoice';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { withdrawObjectModelDownload } from '@/ui/projects/away/objectModelAsk';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import AskSetProjectLookSave from './AskSetProjectLookSave';
import { ASK_SET_PROJECT_LOOK_COPY as COPY } from './askSetProjectLookCopy';
import { renderStrict } from './testing/renderStrict';

// Saving a look from Ask tries it on the samples as the dialog opens. On a device without the look model that try stops
// for the question; nothing downloads and nothing is tried again until the person presses.

const mocks = vi.hoisted(() => ({ tried: vi.fn(), prove: vi.fn(), fetchEarly: vi.fn(), stop: vi.fn(), held: false }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => ({
  listProjectMethods: async () => ({ status: 'ready', fence: { incarnation: 'i' } }), saveProjectRecipeMethod: vi.fn(),
}));
vi.mock('@/lib/library/libraryDb', () => ({ readProjectIncarnationV1: async () => 'i' }));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', () => ({ readProjectMethodSource: async () => null }));
vi.mock('@/lib/platform/fsAccess', () => ({ ensureReadPermission: async () => true }));
vi.mock('@/ui/projects/project-methods-lazy/ProjectMethodComparison', () => ({
  ProjectMethodComparison: ({ title }: { title: string }) => <div>{title}</div>, prepareMethodComparison: () => null,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodBrandMarks', () => ({
  learnProjectBrandMarks: async () => ({ templates: [], photos: 0, distinctPhotos: 0 }),
}));
vi.mock('@/ui/canvas/segmentation-lazy/objectSegmentationClient', () => ({
  fetchPageObjectModelEarly: () => { mocks.fetchEarly(); return mocks.stop; },
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodBrowserSubject', () => ({
  browserProjectMethodSubjectEvidence: async () => {
    if (mocks.held) return { alpha: new Uint8Array(1) };
    noteObjectModelRefusal();
    return { refusalReason: 'not-separated; local-object-model-unavailable' };
  },
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodPreviewThumb', () => ({ rgbaPreviewDataUrl: () => null }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', () => ({
  acceptProjectSample: async () => true, prewarmProjectMethodSampleTrials: () => () => {}, proveProjectMethod: mocks.prove,
  tryProjectMethodOnSamples: async (_p: unknown, _v: unknown, _o: unknown, ids: string[], _r: unknown, _progress: unknown, _signal: unknown,
    subject: () => Promise<{ refusalReason?: string }>) => {
    mocks.tried();
    return Promise.all(ids.map(async refId => {
      const failed = Boolean((await subject()).refusalReason);
      return { refId, trial: failed ? null : { result: { status: 'checks-passed', candidate: {}, receipt: {} } } };
    }));
  },
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodHandBuilt', () => ({ handBuiltMethodVersion: async () => ({ methodId: 'm' }) }));

beforeEach(() => {
  mocks.held = false;
  localStorage.clear();
  vi.stubGlobal('caches', { match: async () => mocks.held ? new Response('model') : undefined });
});
afterEach(() => { cleanup(); reportObjectModelDownload(null); withdrawObjectModelDownload(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

const doc = (id: string) => ({ id, title: id, addedAt: 1, thumbnail: null, layerCount: 1, width: 8, height: 8,
  source: { kind: 'snapshot' as const, tileDocumentId: id } });
async function open() {
  const photos = ['a', 'b', 'c'].map(doc);
  const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: photos } as unknown as LibraryProject;
  const offer = { project, samples: photos.map(photo => ({ photo })), isCurrent: () => true,
    settings: { name: 'Look', request: 'r', margin: 0.1, background: '#ffffff', shadow: 'keep' as const, size: { width: 32, height: 32 } } };
  renderStrict(<TooltipProvider><AskSetProjectLookSave onClose={() => {}} onSaved={() => {}} offer={offer} /></TooltipProvider>);
  await screen.findByRole('button', { name: 'Download' });
  mocks.tried.mockClear();
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });

it('asks instead of downloading, and Not Now leaves the dialog usable and says what is missing', async () => {
  await open();
  await settle();
  expect(mocks.fetchEarly).not.toHaveBeenCalled();
  fireEvent.click(button('Not Now'));
  expect(screen.getByText('3 photos can’t get this look without the download.')).toBeTruthy();
  expect(button(COPY.acceptAndSave).getAttribute('aria-disabled')).toBe('true');
  expect(button(COPY.cancel).disabled).toBe(false);
  await settle();
  expect(mocks.fetchEarly).not.toHaveBeenCalled();
  expect(mocks.tried).not.toHaveBeenCalled();
});

it('Cancel asks again; after a finished download the samples are tried only on Try Again, and nothing is saved', async () => {
  await open();
  fireEvent.click(button('Download'));
  await vi.waitFor(() => expect(mocks.fetchEarly).toHaveBeenCalledTimes(1));
  act(() => reportObjectModelDownload({ loaded: 1, total: 100 }));
  // The dialog has a Cancel of its own.
  fireEvent.click(document.querySelector('[data-object-model-ask-control="cancel"]')!);
  expect(mocks.stop).toHaveBeenCalledTimes(1);
  act(() => reportObjectModelDownload(null, 'failed'));
  expect(localStorage.getItem(OBJECT_MODEL_ALLOWED_KEY)).toBeNull();

  fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
  await vi.waitFor(() => expect(mocks.fetchEarly).toHaveBeenCalledTimes(2));
  act(() => reportObjectModelDownload({ loaded: 100, total: 100 }));
  mocks.held = true;
  act(() => reportObjectModelDownload(null, 'ready'));
  await screen.findByText('The download is finished.');
  await settle();
  expect(mocks.tried).not.toHaveBeenCalled();
  fireEvent.click(button('Try Again'));
  await waitFor(() => expect(button(COPY.acceptAndSave).getAttribute('aria-disabled')).toBe('false'));
  expect(mocks.tried).toHaveBeenCalledTimes(1);
  expect(mocks.prove).not.toHaveBeenCalled();
});
