// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';
import { COMMAND_LINE_COPY } from './command-line/commandLineCopy';
import { COMMAND_LINE_RESULTS_COPY } from './command-line-results/commandLineResultsCopy';
import { describe, expect, it, vi } from 'vitest';
import { installProjectDetailHarness, project, renderDetail, versionedDocument } from './ProjectDetail.interactions.harness';

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));

vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  supportsFileSystemAccess: vi.fn(() => false),
  supportsDirectoryPicker: vi.fn(() => false),
  getHandleFromDataTransferItem: vi.fn(),
}));

vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: (name: string) => name.endsWith('.png'),
  ingestFilesToProject: vi.fn(async () => ({ added: 1, skipped: [], total: 1, stopped: false })),
  ingestSummaryToast: vi.fn(() => 'Added one file.'),
}));

installProjectDetailHarness();

/** Each menu item's own `data-project-*` hook, which stands in for its key. */
function hooks(items: HTMLElement[]): string[] {
  return items.map(item => item.getAttributeNames().find(name => name.startsWith('data-project-')) ?? `name:${item.getAttribute('aria-label') ?? item.textContent}`);
}

async function optionsHooks(user: ReturnType<typeof userEvent.setup>): Promise<string[]> {
  await user.click(screen.getByRole('button', { name: 'Project options' }));
  const list = hooks(await screen.findAllByRole('menuitem'));
  await user.keyboard('{Escape}');
  return list;
}

async function addMenuItems(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement[]> {
  await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.add }));
  return screen.findAllByRole('menuitem');
}

describe('Project header menus: one place to add photos', () => {
  it('with photos and folder picking, Options drops Add Files… and Add offers Add Photos…/Add Folder…', async () => {
    vi.mocked(supportsDirectoryPicker).mockReturnValue(true);
    const user = userEvent.setup();
    renderDetail(project('project-1', [versionedDocument()]));
    const options = await optionsHooks(user);
    expect(options).not.toContain('data-project-ingest-add-files');
    expect(options).not.toContain('data-project-ingest-add-folder-unavailable');
    const items = await addMenuItems(user);
    expect(items.map(item => item.getAttribute('aria-label'))).toEqual([FIRST_RUN_EMPTY_COPY.addPhotos, PROJECT_DETAIL_COPY.addFolder]);
    expect(hooks(items)).toEqual(['data-project-add-photos', 'data-project-ingest-add-folder']);
  });

  it('with photos and no folder picking, Options has neither item and Add shows a refused Add Folder… with its reason', async () => {
    vi.mocked(supportsDirectoryPicker).mockReturnValue(false);
    const user = userEvent.setup();
    renderDetail(project('project-1', [versionedDocument()]));
    const options = await optionsHooks(user);
    expect(options).not.toContain('data-project-ingest-add-files');
    expect(options).not.toContain('data-project-ingest-add-folder-unavailable');
    const items = await addMenuItems(user);
    expect(hooks(items)).toEqual(['data-project-add-photos', 'data-project-ingest-add-folder-unavailable']);
    const folder = items[1]!;
    expect(folder.getAttribute('aria-label')).toBe(PROJECT_DETAIL_COPY.addFolderName);
    expect(folder.getAttribute('aria-disabled')).toBe('true');
    expect(within(folder).getByText(PROJECT_DETAIL_COPY.addFolder)).toBeTruthy();
    const describedBy = folder.getAttribute('aria-describedby');
    expect(describedBy && document.getElementById(describedBy)?.textContent).toBe(PROJECT_DETAIL_COPY.addFolderUnavailable);
  });

  it('with no photos, Options leaves adding to the drop box (Add hidden)', async () => {
    vi.mocked(supportsDirectoryPicker).mockReturnValue(false);
    const user = userEvent.setup();
    renderDetail(project('project-1', []));
    expect(screen.queryByRole('button', { name: PROJECT_DETAIL_COPY.add })).toBeNull();
    expect(await optionsHooks(user)).toEqual([
      'data-project-ingest-add-folder-unavailable', 'data-project-match-product-list', 'data-project-find-duplicates',
      'data-project-automation-open', 'data-project-run-automation', 'data-project-recipe-history',
      'data-project-command-line-copy', 'data-project-command-line-results',
      'data-project-export-archive',
      'name:Rename', 'name:Color Label',
      'data-project-archive', 'data-project-detail-delete',
    ]);
    // A hairline before each group: runs, the command line, safekeeping, the project itself, putting it away.
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    const grouped = (await screen.findAllByRole('separator')).map(line => hooks([line.nextElementSibling as HTMLElement])[0]);
    expect(grouped).toEqual(['data-project-automation-open', 'data-project-command-line-copy', 'data-project-export-archive', 'name:Rename', 'data-project-archive']);
    await user.keyboard('{Escape}');
    // The drop box is the one place to add: Options carries no Add Photos… of its own.
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.some(item => item.textContent?.includes(FIRST_RUN_EMPTY_COPY.addPhotos))).toBe(false);
    await user.keyboard('{Escape}');
    const empty = document.querySelector('[data-project-documents-empty]')!;
    expect(empty.querySelector('[data-project-add-photos]')).not.toBeNull();
    expect(empty.textContent).toContain('Add 3 or more and GIMPshop suggests one look for all of them. Your files stay where they are.');
  });

  it('says why Find Duplicates… is refused in an empty project', async () => {
    const user = userEvent.setup();
    renderDetail(project('project-1', []));
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    const item = await screen.findByRole('menuitem', { name: PROJECT_DETAIL_COPY.findDuplicates });
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(item.getAttribute('aria-describedby') ?? '')?.textContent).toBe(PROJECT_DETAIL_COPY.duplicatesNeedsPhotos);
  });

  it('in the empty box Add Photos… is the one solid button and Add Folder… is a borderless text button on the same row', () => {
    vi.mocked(supportsDirectoryPicker).mockReturnValue(true);
    renderDetail(project('project-1', []));
    const empty = document.querySelector('[data-project-documents-empty]')!;
    const add = empty.querySelector('[data-project-add-photos]') as HTMLElement;
    const folder = empty.querySelector('[data-project-ingest-add-folder]') as HTMLElement;
    expect(add.className).toContain('bg-action');
    expect(folder.className.split(/\s+/u)).toContain('underline');
    expect(folder.className).not.toContain('bg-');
    expect(folder.className).not.toContain('border');
    expect(folder.querySelector('svg')).toBeNull();
    expect(folder.parentElement).toBe(add.closest('div'));
    expect(folder.parentElement?.className).toContain('gap-3');
    expect(folder.getAttribute('aria-label')).toBe(PROJECT_DETAIL_COPY.addFolder);
  });

  it('choosing Add Photos… in Add opens the file picker once', async () => {
    vi.mocked(supportsDirectoryPicker).mockReturnValue(false);
    const user = userEvent.setup();
    renderDetail(project('project-1', [versionedDocument()]));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    let opened = 0;
    input.click = () => { opened += 1; };
    const items = await addMenuItems(user);
    await user.click(items[0]!);
    expect(opened).toBe(1);
  });

  it('with 1 or 2 photos, one line above the grid says how many more photos a suggested look needs, with Add Photos… after it', async () => {
    vi.mocked(supportsDirectoryPicker).mockReturnValue(false);
    const user = userEvent.setup();
    const doc = (id: string) => ({ ...versionedDocument(), id });
    const one = renderDetail(project('project-1', [doc('a')]));
    const line = screen.getByText('Add 2 more photos to get a suggested look (one background, size and framing for all).').parentElement!;
    expect(line.tagName).toBe('P');
    const add = within(line).getByRole('button', { name: FIRST_RUN_EMPTY_COPY.addPhotos });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    let opened = 0;
    input.click = () => { opened += 1; };
    await user.click(add);
    expect(opened).toBe(1);
    one.unmount();

    const two = renderDetail(project('project-1', [doc('a'), doc('b')]));
    expect(screen.getByText('Add 1 more photo to get a suggested look (one background, size and framing for all).')).toBeTruthy();
    two.unmount();

    renderDetail(project('project-1', [doc('a'), doc('b'), doc('c')]));
    expect(screen.queryByText(/more photos? to get a suggested look/u)).toBeNull();
  });

  it('Copy the Command… and Open Command-Line Results… each open their own card from Options', async () => {
    const user = userEvent.setup();
    renderDetail(project('project-1', [versionedDocument()]));
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    await user.click((await screen.findAllByRole('menuitem')).find(item => item.hasAttribute('data-project-command-line-copy'))!);
    expect(await screen.findByRole('dialog', { name: COMMAND_LINE_COPY.title })).toBeTruthy();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    await user.click((await screen.findAllByRole('menuitem')).find(item => item.hasAttribute('data-project-command-line-results'))!);
    expect(await screen.findByRole('dialog', { name: COMMAND_LINE_RESULTS_COPY.title })).toBeTruthy();
  });
});
