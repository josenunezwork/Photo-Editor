// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { localMethodPixels } from '@/test/localMethodFixture';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { readSavedProjectMethods, saveProvenProjectMethod } from './projectMethodFlow';
import { handBuiltMethodVersion } from './projectMethodHandBuilt';
import { rgbaPreviewDataUrl } from './projectMethodShare';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const ports = vi.hoisted(() => ({
  readSource: vi.fn(),
  saveTextFile: vi.fn(),
  submit: vi.fn(),
}));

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
vi.mock('@/lib/export/encode', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/export/encode')>(),
  saveTextFile: ports.saveTextFile,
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
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function seedCatalogues() {
  const sources = await sampleTestSources(4);
  ports.readSource.mockImplementation(async (_project: LibraryProject, id: string) => {
    const match = sources.find(source => source.identity === id);
    if (!match) throw new Error(`Missing source ${id}`);
    return match;
  });
  const makeProject = (id: string, name: string): LibraryProject => ({
    id,
    name,
    createdAt: 1,
    updatedAt: 2,
    documents: sources.map(source => ({
      id: source.identity,
      title: `${name} ${source.identity}.jpg`,
      width: source.width,
      height: source.height,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: `${id}-${source.identity}` },
    })),
  });
  const mailboxes = await saveProject(makeProject('mailboxes', 'Mailboxes Catalogue'));
  const lockers = await saveProject(makeProject('lockers', 'Lockers Catalogue'));
  const fresh = await saveProject(makeProject('fresh', 'Fresh Shop'));
  return { mailboxes, lockers, fresh, sources };
}

// Runs first: a menu opened by an earlier test leaves the body's pointer-events locked for the next one.
it('keeps the Saved Looks header to Review Results, one Import… menu holding the two import items, and New Look', async () => {
  const { fresh } = await seedCatalogues();
  render(
    <TooltipProvider>
      <ProjectMethodsDialog actions={null} onClose={vi.fn()} project={fresh} selectedIds={[]} />
    </TooltipProvider>,
  );
  const menu = await screen.findByRole('button', { name: COPY.importMenu });
  expect(screen.queryByRole('button', { name: COPY.useOtherProjectLook })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.openLookFile })).toBeNull();
  await userEvent.setup().click(menu);
  expect((await screen.findAllByRole('menuitem')).map(item => item.textContent)).toEqual([COPY.useOtherProjectLook, COPY.openLookFile]);
});

it('uses a saved look from another project through sample trials and records From “Mailboxes Catalogue” on save', async () => {
  const canvasContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  try {
    const { mailboxes, lockers, sources } = await seedCatalogues();
    const built = await handBuiltMethodVersion({
      name: 'Mailboxes Look',
      request: 'Mailboxes Look',
      margin: 0.1,
      background: '#ffffff',
      shadow: 'keep',
      size: { width: 32, height: 32 },
    });
    const { context, proof } = await sampleTestProof(built);
    const previewUrl = rgbaPreviewDataUrl(localMethodPixels())!;
    expect(await saveProvenProjectMethod(mailboxes.id, context, proof, { samplePreviewDataUrl: previewUrl })).toBe('saved');

    render(
      <TooltipProvider>
        <ProjectMethodsDialog actions={null} onClose={vi.fn()} project={lockers} selectedIds={[]} />
      </TooltipProvider>,
    );

    // Because another project has a saved look, Saved Looks opens instead of skipping it.
    await userEvent.setup().click(await screen.findByRole('button', { name: COPY.importMenu }));
    fireEvent.click(await screen.findByRole('menuitem', { name: COPY.useOtherProjectLook }));

    await screen.findByRole('heading', { name: COPY.otherProjectsTitle });
    expect(screen.getByText(COPY.otherProjectsHelp)).toBeTruthy();
    // The same compact frame as Saved Looks, with one visible title in the step header and focus on the step.
    expect(screen.getByRole('dialog', { name: COPY.title }).className).toContain('w-[min(720px,calc(100vw-32px))]');
    expect(document.querySelector('[data-project-method-step-title]')?.textContent).toBe(COPY.otherProjectsTitle);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: COPY.otherProjectsTitle })));
    const card = await screen.findByText('Mailboxes Look');
    const row = card.closest('[data-project-method-other-look]') as HTMLElement;
    expect(within(row).getByText(COPY.fromProject('Mailboxes Catalogue'))).toBeTruthy();
    expect(within(row).getByText(/32 × 32 px/)).toBeTruthy();
    const img = within(row).getByRole('img', { name: COPY.otherLookSampleAlt('Mailboxes Look', 'Mailboxes Catalogue') });
    expect(img.getAttribute('src')).toBe(previewUrl);

    // Choosing the look goes straight to Choose Samples and never saves or applies without sample acceptance.
    fireEvent.click(within(row).getByRole('button', { name: COPY.useThisLook }));
    await screen.findByRole('heading', { name: COPY.samplesTitle });
    expect(screen.getByText(COPY.importedLookBanner('Mailboxes Look', 'Mailboxes Catalogue'))).toBeTruthy();
    expect(screen.getByText(COPY.importedSamplesNeeded)).toBeTruthy();
    expect((await readSavedProjectMethods(lockers.id))?.methods).toEqual([]);

    const wanted = new Set(sources.slice(0, 3).map(source => source.identity));
    for (const source of sources) {
      const option = await screen.findByRole('button', { name: COPY.chooseSample(`Lockers Catalogue ${source.identity}.jpg`) });
      const shouldBePressed = wanted.has(source.identity);
      if ((option.getAttribute('aria-pressed') === 'true') !== shouldBePressed) fireEvent.click(option);
    }
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));

    await screen.findByRole('heading', { name: COPY.proofTitle });
    await waitFor(() => expect(document.querySelectorAll('[data-project-method-sample]')).toHaveLength(3));
    await waitFor(() => expect(document.querySelector('[data-project-method-sample-progress="true"]')).toBeNull());
    const saveButton = screen.getByRole('button', { name: COPY.saveLook }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);
    expect((screen.getByRole('textbox', { name: COPY.nameLabel }) as HTMLInputElement).value).toBe('Mailboxes Look');

    fireEvent.click(screen.getByRole('button', { name: COPY.acceptRemaining }));
    await waitFor(() => expect(saveButton.disabled).toBe(false));
    fireEvent.click(saveButton);

    await screen.findByRole('heading', { name: COPY.runTitle });
    expect(screen.getByText(COPY.fromProject('Mailboxes Catalogue'), { exact: false })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: COPY.back }));
    await screen.findByRole('heading', { name: COPY.savedTitle });
    await waitFor(() => expect(document.querySelector('[data-project-method-saved]')).not.toBeNull());
    const savedRow = document.querySelector('[data-project-method-saved]') as HTMLElement;
    expect(within(savedRow).getByText('Mailboxes Look')).toBeTruthy();
    // "From …" leads the row's settings line, ahead of the settings sentence.
    expect(savedRow.querySelector('[data-project-method-saved-summary="true"]')?.textContent?.startsWith(`${COPY.fromProject('Mailboxes Catalogue')}`)).toBe(true);
  } finally {
    canvasContext.mockRestore();
  }
});

it('saves a look to a file and opens that file in a fresh project for sample trial', async () => {
  const canvasContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  try {
    const { mailboxes, fresh, sources } = await seedCatalogues();
    const built = await handBuiltMethodVersion({
      name: 'Shared File Look',
      request: 'Shared File Look',
      margin: 0.1,
      background: '#f2f2f2',
      shadow: 'remove',
      size: { width: 32, height: 32 },
    });
    const { context, proof } = await sampleTestProof(built);
    expect(await saveProvenProjectMethod(mailboxes.id, context, proof)).toBe('saved');

    const user = userEvent.setup();
    const firstRender = render(
      <TooltipProvider>
        <ProjectMethodsDialog actions={null} onClose={vi.fn()} project={mailboxes} selectedIds={[]} />
      </TooltipProvider>,
    );
    await user.click(await screen.findByRole('button', { name: COPY.reviewMore }));
    await user.click(await screen.findByRole('menuitem', { name: COPY.saveLookFile }));
    await waitFor(() => expect(ports.saveTextFile).toHaveBeenCalledTimes(1));
    const [fileName, fileText] = ports.saveTextFile.mock.calls[0] as [string, string];
    expect(fileName).toBe('shared-file-look.look.json');
    expect(fileText).not.toContain('Mailboxes Catalogue');
    firstRender.unmount();

    // Open the saved look file in a fresh project; invalid files are refused first.
    render(
      <TooltipProvider>
        <ProjectMethodsDialog actions={null} onClose={vi.fn()} project={fresh} selectedIds={[]} />
      </TooltipProvider>,
    );
    await screen.findByRole('button', { name: COPY.importMenu });
    const input = document.querySelector<HTMLInputElement>('[data-project-method-file-input]')!;

    fireEvent.change(input, { target: { files: [new File(['not-json'], 'bad.json', { type: 'application/json' })] } });
    await screen.findByText(COPY.lookFileInvalid);

    fireEvent.change(input, { target: { files: [new File([fileText], fileName, { type: 'application/json' })] } });
    await screen.findByRole('heading', { name: COPY.samplesTitle });
    expect(screen.getByText(COPY.importedLookBanner('Shared File Look'))).toBeTruthy();

    const wanted = new Set(sources.slice(0, 3).map(source => source.identity));
    for (const source of sources) {
      const option = await screen.findByRole('button', { name: COPY.chooseSample(`Fresh Shop ${source.identity}.jpg`) });
      const shouldBePressed = wanted.has(source.identity);
      if ((option.getAttribute('aria-pressed') === 'true') !== shouldBePressed) fireEvent.click(option);
    }
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
    await screen.findByRole('heading', { name: COPY.proofTitle });
    await waitFor(() => expect(document.querySelectorAll('[data-project-method-sample]')).toHaveLength(3));
    await waitFor(() => expect(document.querySelector('[data-project-method-sample-progress="true"]')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: COPY.acceptRemaining }));
    const saveButton = screen.getByRole('button', { name: COPY.saveLook }) as HTMLButtonElement;
    await waitFor(() => expect(saveButton.disabled).toBe(false));
    fireEvent.click(saveButton);

    await screen.findByRole('heading', { name: COPY.runTitle });
    const savedInFresh = await readSavedProjectMethods(fresh.id);
    expect(savedInFresh?.methods.map(m => m.name)).toEqual(['Shared File Look']);
    expect(savedInFresh?.methods[0]?.sourceProjectName).toBeUndefined();
  } finally {
    canvasContext.mockRestore();
  }
});

it('shows a neutral placeholder tile with placeholder alt text instead of an original photo thumbnail when no sample preview exists', async () => {
  const originalThumb = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const { mailboxes, lockers } = await seedCatalogues();
  await saveProject({
    ...mailboxes,
    documents: mailboxes.documents.map(doc => ({ ...doc, thumbnail: originalThumb })),
  });
  const built = await handBuiltMethodVersion({
    name: 'Unpreviewed Look',
    request: 'Unpreviewed Look',
    margin: 0.1,
    background: '#ffffff',
    shadow: 'keep',
    size: { width: 32, height: 32 },
  });
  const { context, proof } = await sampleTestProof(built);
  expect(await saveProvenProjectMethod(mailboxes.id, context, proof)).toBe('saved');

  render(
    <TooltipProvider>
      <ProjectMethodsDialog actions={null} onClose={vi.fn()} project={lockers} selectedIds={[]} />
    </TooltipProvider>,
  );

  await userEvent.setup().click(await screen.findByRole('button', { name: COPY.importMenu }));
  fireEvent.click(await screen.findByRole('menuitem', { name: COPY.useOtherProjectLook }));
  await screen.findByRole('heading', { name: COPY.otherProjectsTitle });
  const card = await screen.findByText('Unpreviewed Look');
  const row = card.closest('[data-project-method-other-look]') as HTMLElement;
  expect(within(row).queryByRole('img', { name: COPY.otherLookSampleAlt('Unpreviewed Look', 'Mailboxes Catalogue') })).toBeNull();
  const placeholder = within(row).getByRole('img', { name: COPY.otherLookPlaceholderAlt('Unpreviewed Look', 'Mailboxes Catalogue') });
  expect(placeholder.getAttribute('data-project-method-other-placeholder')).toBe('true');
  expect(placeholder.getAttribute('src')).not.toBe(originalThumb);
  expect(decodeURIComponent(placeholder.getAttribute('src') ?? '')).toContain('Unpreviewed');
});

it('visibly notes the 1.25x enlargement default when importing a look file that omitted maxEnlargement', async () => {
  const { fresh } = await seedCatalogues();
  const built = await handBuiltMethodVersion({
    name: 'Legacy File Look',
    request: 'Legacy File Look',
    margin: 0.1,
    background: '#ffffff',
    shadow: 'keep',
    size: { width: 32, height: 32 },
  });
  if (built.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6 look');
  const { maxEnlargement: _omitted, ...legacyArtifact } = built.definition.artifact;
  const legacyFileText = JSON.stringify({ ...built.definition, artifact: legacyArtifact });

  render(
    <TooltipProvider>
      <ProjectMethodsDialog actions={null} onClose={vi.fn()} project={fresh} selectedIds={[]} />
    </TooltipProvider>,
  );
  await screen.findByRole('button', { name: COPY.importMenu });
  const input = document.querySelector<HTMLInputElement>('[data-project-method-file-input]')!;
  fireEvent.change(input, { target: { files: [new File([legacyFileText], 'legacy.look.json', { type: 'application/json' })] } });
  await screen.findByRole('heading', { name: COPY.samplesTitle });
  expect(screen.getByText(COPY.importedLookBanner('Legacy File Look'))).toBeTruthy();
  expect(screen.getByText(COPY.importedEnlargementDefault)).toBeTruthy();
});
