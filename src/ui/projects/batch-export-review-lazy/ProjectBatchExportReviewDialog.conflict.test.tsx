// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { planConfiguredBatchExportNames } from '@/lib/library/batchExportNamePlanner';
import {
  BATCH_EXPORT_PRESETS_STORAGE_KEY,
  BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY,
  writeBatchExportPresets,
} from '@/lib/library/batchExportPresets';
import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  readRememberedBatchExportSettings,
  writeRememberedBatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_BATCH_EXPORT_COPY as PROJECT_COPY } from '@/ui/projects/projectBatchExportCopy';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

const photo = (id: string): LibraryDocumentRef => ({
  id, title: `${id}.png`, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
});

function open(count: number, onConfirm = vi.fn()) {
  render(
    <ProjectBatchExportReviewDialog
      documents={Array.from({ length: count }, (_, index) => photo(`p${index}`))}
      lookStates={new Map()} onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
      scope={PROJECT_COPY.photoScopes.selected}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  return onConfirm;
}

async function choose(user: ReturnType<typeof userEvent.setup>, optionLabel: string) {
  await user.click(screen.getByRole('combobox', { name: COPY.conflictLabel }));
  await user.click(await screen.findByRole('option', { name: optionLabel }));
}
async function chooseWhere(user: ReturnType<typeof userEvent.setup>, optionLabel: string) {
  await user.click(screen.getByRole('combobox', { name: COPY.whereLabel }));
  await user.click(await screen.findByRole('option', { name: optionLabel }));
}

beforeEach(() => {
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.stubGlobal('showDirectoryPicker', vi.fn(async () => ({
    kind: 'directory', getFileHandle: async () => { throw new DOMException('Missing', 'NotFoundError'); },
  })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
  window.localStorage.removeItem(BATCH_EXPORT_PRESETS_STORAGE_KEY);
  window.localStorage.removeItem(BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY);
});

describe('export dialog: folder choices', () => {
  it('starts on keep both, and a default export carries no conflict policy', async () => {
    const user = userEvent.setup();
    const onConfirm = open(3);
    expect(screen.queryByRole('combobox', { name: COPY.conflictLabel })).toBeNull();
    expect(screen.queryByText(COPY.conflictReplaceWarning)).toBeNull();
    await user.click(screen.getByRole('button', { name: COPY.zip(3) }));
    expect(onConfirm.mock.calls[0]![0].settings).toEqual(DEFAULT_BATCH_EXPORT_SETTINGS);
    await chooseWhere(user, COPY.whereOptions.folder);
    expect(screen.getByRole('combobox', { name: COPY.conflictLabel }).textContent).toContain(COPY.conflictPolicies['keep-both']);
  });

  it('hides the choice when the browser cannot pick a folder', () => {
    vi.stubGlobal('showDirectoryPicker', undefined);
    open(3);
    expect(screen.queryByRole('combobox', { name: COPY.conflictLabel })).toBeNull();
  });

  it('sends skip to the folder export and remembers it', async () => {
    const user = userEvent.setup();
    const onConfirm = open(3);
    await chooseWhere(user, COPY.whereOptions.folder);
    await choose(user, COPY.conflictPolicies.skip);
    await user.click(screen.getByRole('button', { name: COPY.saveToFolder(3) }));
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalled());
    expect(onConfirm.mock.calls[0]![0].settings.conflictPolicy).toBe('skip');
    expect(readRememberedBatchExportSettings().conflictPolicy).toBe('skip');
  });

  it('warns on replace, uses it once, and never remembers it', async () => {
    const user = userEvent.setup();
    const onConfirm = open(3);
    await chooseWhere(user, COPY.whereOptions.folder);
    await choose(user, COPY.conflictPolicies.replace);
    expect(screen.getByText(COPY.conflictReplaceWarning)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: COPY.saveToFolder(3) }));
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalled());
    expect(onConfirm.mock.calls[0]![0].settings.conflictPolicy).toBe('replace');
    expect(readRememberedBatchExportSettings().conflictPolicy).toBeUndefined();
    expect(window.localStorage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY)).not.toContain('replace');
  });

  it('never opens on replace, even from supplied starting settings', async () => {
    const user = userEvent.setup();
    render(
      <ProjectBatchExportReviewDialog
        documents={[photo('a'), photo('b'), photo('c')]} initialSettings={{ ...DEFAULT_BATCH_EXPORT_SETTINGS, conflictPolicy: 'replace' }}
        lookStates={new Map()} onCancel={vi.fn()} onConfirm={vi.fn()} open projectName="Catalogue"
        scope={PROJECT_COPY.photoScopes.selected}
      />,
      { wrapper: TooltipPrimitive.Provider },
    );
    await chooseWhere(user, COPY.whereOptions.folder);
    expect(screen.getByRole('combobox', { name: COPY.conflictLabel }).textContent).toContain(COPY.conflictPolicies['keep-both']);
  });

  it('opens on a remembered skip', async () => {
    const user = userEvent.setup();
    writeRememberedBatchExportSettings({ ...DEFAULT_BATCH_EXPORT_SETTINGS, conflictPolicy: 'skip' });
    open(3);
    await chooseWhere(user, COPY.whereOptions.folder);
    expect(screen.getByRole('combobox', { name: COPY.conflictLabel }).textContent).toContain(COPY.conflictPolicies.skip);
  });

  it('defaults one or two photos to separate downloads and offers ZIP and Folder under Where', async () => {
    const user = userEvent.setup();
    const onConfirm = open(2);
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm.mock.calls[0]![0].destination).toEqual({ kind: 'downloads' });
    await chooseWhere(user, COPY.whereOptions.zip);
    await user.click(screen.getByRole('button', { name: COPY.zip(2) }));
    expect(onConfirm.mock.calls[1]![0].destination).toEqual({ kind: 'zip' });
    await chooseWhere(user, COPY.whereOptions.folder);
    await user.click(screen.getByRole('button', { name: COPY.saveToFolder(2) }));
    await vi.waitFor(() => expect(onConfirm.mock.calls[2]![0].destination).toEqual({ kind: 'folder', directory: expect.objectContaining({ kind: 'directory' }) }));
  });

  it('shows the conflict selector only when Where is Folder… and hides it on ZIP', async () => {
    const user = userEvent.setup();
    open(3);
    const moreOptions = document.querySelector('[data-batch-export-also-write]');
    expect(document.querySelector('[data-batch-export-conflict]')).toBeNull();
    expect(screen.queryByText(COPY.conflictChangedHint)).toBeNull();

    await chooseWhere(user, COPY.whereOptions.folder);
    const surfaced = document.querySelector('[data-batch-export-conflict]');
    expect(surfaced?.getAttribute('data-batch-export-conflict-surfaced')).toBe('true');
    expect(moreOptions?.contains(surfaced)).toBe(false);
    expect(screen.getByRole('combobox', { name: COPY.conflictLabel }).textContent).toContain(COPY.conflictPolicies['keep-both']);
    // Non-changed scope does not show the changed-scope hint.
    expect(screen.queryByText(COPY.conflictChangedHint)).toBeNull();

    // Switching Where back to ZIP hides the folder conflict selector completely.
    await chooseWhere(user, COPY.whereOptions.zip);
    expect(document.querySelector('[data-batch-export-conflict]')).toBeNull();
  });

  it('surfaces the conflict choice for multi-preset folder exports, applies replace/skip to every presetRun, and never stores replace', async () => {
    writeBatchExportPresets([
      { id: 'large', name: 'Large', settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: '2048' } },
      { id: 'thumb', name: 'Thumb', settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'webp', longEdgePreset: '1080' } },
    ]);
    const user = userEvent.setup();
    const onConfirm = open(3);
    await user.click(screen.getByRole('button', { name: COPY.presets.several.open }));
    await user.click(screen.getByRole('checkbox', { name: 'Large' }));
    await user.click(screen.getByRole('checkbox', { name: 'Thumb' }));
    // On ZIP with collapsed single-preset controls, the folder conflict selector is not shown.
    expect(document.querySelector('[data-batch-export-conflict]')).toBeNull();

    // Switching to Folder… surfaces the conflict selector outside More options even while single-preset fields stay collapsed.
    await chooseWhere(user, COPY.whereOptions.folder);
    const surfaced = document.querySelector('[data-batch-export-conflict]');
    expect(surfaced?.getAttribute('data-batch-export-conflict-surfaced')).toBe('true');

    await choose(user, COPY.conflictPolicies.replace);
    expect(screen.getByText(COPY.conflictReplaceWarning)).toBeTruthy();
    await user.click(document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!);
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0]![0].presetRuns.map((run: { settings: { conflictPolicy?: string } }) => run.settings.conflictPolicy))
      .toEqual(['replace', 'replace']);
    expect(window.localStorage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY) ?? '').not.toContain('replace');

    // Switching to Skip applies skip to every presetRun.
    await choose(user, COPY.conflictPolicies.skip);
    await user.click(document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!);
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
    expect(onConfirm.mock.calls[1]![0].presetRuns.map((run: { settings: { conflictPolicy?: string } }) => run.settings.conflictPolicy))
      .toEqual(['skip', 'skip']);
  });

  it('resuming a stopped folder export never reopens on replace and immediately surfaces the conflict selector', () => {
    const docs = [photo('a'), photo('b')];
    render(
      <ProjectBatchExportReviewDialog
        documents={docs}
        lookStates={new Map()}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
        open
        projectName="Catalogue"
        resume={{
          destination: 'folder',
          settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, conflictPolicy: 'replace' },
          names: planConfiguredBatchExportNames(docs, 'Catalogue', DEFAULT_BATCH_EXPORT_SETTINGS),
        }}
        scope={PROJECT_COPY.retryScope}
      />,
      { wrapper: TooltipPrimitive.Provider },
    );
    const surfaced = document.querySelector('[data-batch-export-conflict]');
    expect(surfaced?.getAttribute('data-batch-export-conflict-surfaced')).toBe('true');
    expect(screen.getByRole('combobox', { name: COPY.conflictLabel }).textContent).toContain(COPY.conflictPolicies['keep-both']);
    expect(screen.queryByText(COPY.conflictReplaceWarning)).toBeNull();
  });

  it('finishing an interrupted folder export opens on Folder… and Skip it without overwriting the remembered conflict choice', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <ProjectBatchExportReviewDialog
        documents={[photo('a'), photo('b'), photo('c')]}
        interruptedDestination="folder"
        lookStates={new Map()}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
        open
        projectName="Catalogue"
        scope={PROJECT_COPY.retryScope}
      />,
      { wrapper: TooltipPrimitive.Provider },
    );
    expect(screen.getByRole('combobox', { name: COPY.whereLabel }).textContent).toContain(COPY.whereOptions.folder);
    expect(screen.getByRole('combobox', { name: COPY.conflictLabel }).textContent).toContain(COPY.conflictPolicies.skip);
    expect(screen.getByText(COPY.resumeFolderHelp)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: COPY.saveToFolder(3) }));
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0]![0].settings.conflictPolicy).toBe('skip');
    expect(readRememberedBatchExportSettings().conflictPolicy).toBeUndefined();
  });
});

it('puts Save to in the body above More options, with the file-exists choice directly under it, and not in the footer', async () => {
  const user = userEvent.setup();
  open(2);
  const where = document.querySelector('[data-batch-export-where]')!;
  const select = screen.getByRole('combobox', { name: COPY.whereLabel });
  expect(where.contains(select)).toBe(true);
  expect(screen.getByRole('button', { name: COPY.cancel }).parentElement?.contains(select)).toBe(false);
  expect(where.textContent).toContain(COPY.whereLabel);
  const moreOptions = document.querySelector('[data-batch-export-also-write]')!;
  expect(where.compareDocumentPosition(moreOptions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(where.querySelector('[data-batch-export-conflict]')).toBeNull();
  await chooseWhere(user, COPY.whereOptions.folder);
  expect(where.querySelector('[data-batch-export-conflict]')).not.toBeNull();
});
