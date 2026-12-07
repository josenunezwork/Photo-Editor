// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { BRAND_KITS_STORAGE_KEY, saveBrandKit } from '@/lib/library/brandKitStore';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { BRAND_KITS_COPY } from '@/ui/hub/brandKitsCopy';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { readSavedProjectMethods } from './projectMethodFlow';
import { handBuiltMethodVersion } from './projectMethodHandBuilt';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const ports = vi.hoisted(() => ({ readSource: vi.fn(), submit: vi.fn() }));

vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: {
    get: () => ({ phase: 'absent' }),
    subscribe: () => () => undefined,
    discover: vi.fn(),
    connect: vi.fn(),
  },
}));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>(),
  readProjectMethodSource: ports.readSource,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ submitProjectMethod: ports.submit }),
}));

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.stubGlobal('ImageData', class {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8ClampedArray;
    constructor(data: Uint8ClampedArray, width: number, height: number) {
      this.data = data;
      this.width = width;
      this.height = height;
    }
  });
});

afterEach(() => {
  cleanup();
  localStorage.removeItem(BRAND_KITS_STORAGE_KEY);
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function freshProject() {
  const sources = await sampleTestSources(4);
  ports.readSource.mockImplementation(async (_project: LibraryProject, id: string) => {
    const match = sources.find(source => source.identity === id);
    if (!match) throw new Error(`Missing source ${id}`);
    return match;
  });
  const project = await saveProject({
    id: 'fresh',
    name: 'Fresh Shop',
    createdAt: 1,
    updatedAt: 2,
    documents: sources.map(source => ({
      id: source.identity,
      title: `Fresh Shop ${source.identity}.jpg`,
      width: source.width,
      height: source.height,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: `fresh-${source.identity}` },
    })),
  });
  return { project, sources };
}

it('starts a fresh project from a brand kit in one click and still requires sample proof before saving', async () => {
  const canvasContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  try {
    const { project, sources } = await freshProject();
    const built = await handBuiltMethodVersion({
      name: 'Warm Grey Look',
      request: 'Warm Grey Look',
      margin: 0.1,
      background: '#f4f3ef',
      shadow: 'remove',
      size: { width: 32, height: 32 },
    });
    expect(saveBrandKit({ name: 'Storefront B', swatches: ['#f4f3ef'], lookName: 'Warm Grey Look', lookText: JSON.stringify(built.definition) }).status).toBe('saved');

    render(
      <TooltipProvider>
        <ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} />
      </TooltipProvider>,
    );

    // A fresh project with no saved looks anywhere opens on Choose Samples, and the kit is offered there.
    await screen.findByRole('heading', { name: COPY.samplesTitle });
    const start = await screen.findByRole('button', { name: BRAND_KITS_COPY.startKit('Storefront B') });
    fireEvent.click(start);

    await waitFor(() => expect(screen.getByText(COPY.importedLookBanner('Warm Grey Look'))).toBeTruthy());
    expect(screen.queryByRole('button', { name: BRAND_KITS_COPY.startKit('Storefront B') })).toBeNull();
    expect(screen.getByText(/32 × 32 px/)).toBeTruthy();
    expect((await readSavedProjectMethods(project.id))?.methods ?? []).toEqual([]);

    const wanted = new Set(sources.slice(0, 3).map(source => source.identity));
    for (const source of sources) {
      const option = await screen.findByRole('button', { name: COPY.chooseSample(`Fresh Shop ${source.identity}.jpg`) });
      if ((option.getAttribute('aria-pressed') === 'true') !== wanted.has(source.identity)) fireEvent.click(option);
    }
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
    await screen.findByRole('heading', { name: COPY.proofTitle });
    await waitFor(() => expect(document.querySelectorAll('[data-project-method-sample]')).toHaveLength(3));
    await waitFor(() => expect(document.querySelector('[data-project-method-sample-progress="true"]')).toBeNull());
    const saveButton = screen.getByRole('button', { name: COPY.saveLook }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);
    expect((screen.getByRole('textbox', { name: COPY.nameLabel }) as HTMLInputElement).value).toBe('Warm Grey Look');
    expect((await readSavedProjectMethods(project.id))?.methods ?? []).toEqual([]);
  } finally {
    canvasContext.mockRestore();
  }
});

it('offers nothing extra when there are no brand kits', async () => {
  const { project } = await freshProject();
  render(
    <TooltipProvider>
      <ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} />
    </TooltipProvider>,
  );
  await screen.findByRole('heading', { name: COPY.samplesTitle });
  expect(document.querySelector('[data-project-method-brand-kits]')).toBeNull();
});
