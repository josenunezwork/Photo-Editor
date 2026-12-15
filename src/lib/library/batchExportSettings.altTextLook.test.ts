// @vitest-environment jsdom
import userEvent from '@testing-library/user-event';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runControlledProjectExport } from '@/lib/library/batchExport';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { BATCH_EXPORT_ALT_TEXT_COPY as ALT_COPY, BATCH_EXPORT_ALT_TEXT_TOKENS } from '@/ui/projects/batch-export-review-lazy/batchExportAltTextCopy';
import { resetSessionDownloadedNamesForTests, runConfiguredBatchExport } from '@/ui/projects/batch-export-review-lazy/batchExportDelivery';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from '@/ui/projects/batch-export-review-lazy/batchExportReviewCopy';
import * as conversion from '@/ui/projects/batch-export-review-lazy/convertBatchExportFile';
import { ProjectBatchExportReviewDialog } from '@/ui/projects/batch-export-review-lazy/ProjectBatchExportReviewDialog';

import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  normalizeBatchExportSettings,
  readRememberedBatchExportSettings,
  type BatchExportSettings,
} from './batchExportSettings';

/** The kit Select is a Radix popup, so read and choose its options by their words. */
async function optionLabels(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement): Promise<string[]> {
  await user.click(trigger);
  const labels = (await screen.findAllByRole('option')).map(option => option.textContent ?? '');
  await user.keyboard('{Escape}');
  return labels;
}

const refs = [
  { id: 'a', title: 'Oak cabinet', product: { sku: 'OC-1', imagePosition: 1 } },
  { id: 'b', title: 'Steel locker' },
  { id: 'c', title: 'Pine shelf', product: { handle: 'pine-shelf', imagePosition: 1 } },
].map(ref => ({
  ...ref, width: 1600, height: 1200, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${ref.id}`, fidelity: 'editable' },
})) as LibraryDocumentRef[];

beforeEach(() => {
  localStorage.clear();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetSessionDownloadedNamesForTests();
});

async function exportList(settings: BatchExportSettings, look?: string): Promise<string | undefined> {
  const files = new Map<string, Blob>();
  vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(
    async (ref, name) => ({ file: new File([ref.id], name), width: 640, height: 480 }),
  );
  const directory = {
    async *keys() { yield* files.keys(); },
    async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
      if (!files.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
      return {
        getFile: async () => new File([files.get(name) ?? ''], name),
        createWritable: async () => {
          let pending: Blob;
          return {
            write: async (file: Blob) => { pending = file; },
            close: async () => { files.set(name, pending); },
            abort: async () => {},
          };
        },
      };
    },
  } as unknown as FileSystemDirectoryHandle;
  const current = () => true;
  await runConfiguredBatchExport({
    project: { id: 'p', name: 'Shop', createdAt: 1, updatedAt: 1, documents: refs } as never,
    scope: 'Selected',
    refs,
    names: refs.map(ref => ({ id: ref.id, title: ref.title, fileName: `${ref.id}.jpg` })),
    settings,
    destination: { kind: 'folder', directory },
    ...(look !== undefined ? { look } : {}),
    resolveDocumentFile: async () => null,
    runBatch: async (_project, _scope, documents, deps) => ({
      ...await runControlledProjectExport(documents, deps, {
        current, sourceCurrent: () => true, sourceChangedReason: 'changed', progress: vi.fn(),
      }),
      current,
    }),
    request: { current },
  });
  const list = files.get('export-list.csv');
  if (!list) return undefined;
  // jsdom's Blob has no text(); FileReader reads it.
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(list);
  });
}

const lookTemplate = '{title}, {look} look';
const listOn = { ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportListCsv: true } as const;
/** What main writes for the export list without an alt-text column, byte for byte. */
const mainCsv = [
  '"File Name","SKU","Width","Height","Pixel Size"',
  '"a.jpg","OC-1","640","480","640x480"',
  '"b.jpg","","640","480","640x480"',
  '"c.jpg","pine-shelf","640","480","640x480"',
].join('\r\n') + '\r\n';

describe('{look} in the alt text, through delivery', () => {
  it('fills the Alt Text column from the Look name for every row', async () => {
    expect(await exportList({ ...listOn, altTextTemplate: lookTemplate }, 'studio white')).toBe([
      '"File Name","SKU","Width","Height","Pixel Size","Alt Text"',
      '"a.jpg","OC-1","640","480","640x480","Oak cabinet, studio white look"',
      '"b.jpg","","640","480","640x480","Steel locker, studio white look"',
      '"c.jpg","pine-shelf","640","480","640x480","Pine shelf, studio white look"',
    ].join('\r\n') + '\r\n');
  });

  it('without a Look writes no column rather than an empty render', async () => {
    expect(await exportList({ ...listOn, altTextTemplate: lookTemplate })).toBe(mainCsv);
    vi.restoreAllMocks();
    expect(await exportList({ ...listOn, altTextTemplate: lookTemplate }, '   ')).toBe(mainCsv);
  });

  it('templates without {look}, and no template, write what main writes whatever the Look', async () => {
    expect(await exportList(listOn, 'studio white')).toBe(mainCsv);
    vi.restoreAllMocks();
    expect(await exportList(listOn)).toBe(mainCsv);
    vi.restoreAllMocks();
    const plain = await exportList({ ...listOn, altTextTemplate: '{title} on white' });
    vi.restoreAllMocks();
    expect(await exportList({ ...listOn, altTextTemplate: '{title} on white' }, 'studio white')).toBe(plain);
    expect(plain?.split('\r\n')[1]).toBe('"a.jpg","OC-1","640","480","640x480","Oak cabinet on white"');
  });
});

describe('stored {look} alt text', () => {
  it('a record main wrote with a {look} template loads with the template kept', () => {
    // main's shape: writeRememberedBatchExportSettings stores the JSON of normalized settings.
    const mainRecord = {
      format: 'jpeg', longEdgePreset: '2048', customLongEdgePx: 2048, quality: 85, namingPattern: 'title',
      customPrefix: 'shop', sourceChoice: 'edited', includeExportListCsv: true, altTextTemplate: lookTemplate,
    };
    localStorage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, JSON.stringify(mainRecord));
    const read = readRememberedBatchExportSettings(localStorage);
    expect(read).toStrictEqual(mainRecord);
    expect(normalizeBatchExportSettings({ ...mainRecord, altTextTemplate: '{sku} {position}' })).not.toHaveProperty('altTextTemplate');
  });
});

function renderDialog(settings: BatchExportSettings, lookName?: string) {
  const onConfirm = vi.fn();
  render(
    createElement(ProjectBatchExportReviewDialog, {
      documents: refs, scope: 'Selected', lookStates: new Map(), onCancel: vi.fn(), onConfirm,
      open: true, projectName: 'Shop', initialSettings: settings, ...(lookName ? { lookName } : {}),
    }),
    { wrapper: TooltipPrimitive.Provider },
  );
  return onConfirm;
}
const exportButton = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!;
const insertOptions = async () => {
  const labels = await optionLabels(userEvent.setup(), screen.getByRole('combobox', { name: ALT_COPY.insertLabel }));
  return labels.map(label => label === ALT_COPY.insertPrompt ? '' : (Object.keys(ALT_COPY.tokens) as (keyof typeof ALT_COPY.tokens)[]).find(token => ALT_COPY.tokens[token] === label) ?? label);
};

describe('{look} in the alt text, in the dialog', () => {
  it('without a Look refuses the template with the name pattern’s reason and disables Export', async () => {
    renderDialog({ ...listOn, altTextTemplate: lookTemplate });
    expect(screen.getByRole('alert').textContent).toBe(COPY.template.noLook);
    expect(exportButton().disabled).toBe(true);
    expect(exportButton().title).toBe(COPY.template.noLook);
    expect(document.querySelector('[data-batch-export-alt-text-preview]')).toBeNull();
    expect(await insertOptions()).toStrictEqual(['', ...BATCH_EXPORT_ALT_TEXT_TOKENS]);
    fireEvent.change(screen.getByRole('textbox', { name: ALT_COPY.label }), { target: { value: '{title} on white' } });
    expect(exportButton().disabled).toBe(false);
  });

  it('with a Look offers {look}, previews it and hands the Look to the export', async () => {
    const onConfirm = renderDialog({ ...listOn, altTextTemplate: lookTemplate }, 'studio white');
    expect(await insertOptions()).toStrictEqual(['', ...BATCH_EXPORT_ALT_TEXT_TOKENS, 'look']);
    const preview = document.querySelector('[data-batch-export-alt-text-preview]');
    expect([...preview!.querySelectorAll('li')].map(item => item.textContent))
      .toStrictEqual(['Oak cabinet, studio white look', 'Steel locker, studio white look']);
    expect(exportButton().disabled).toBe(false);
    fireEvent.click(exportButton());
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0]![0]).toMatchObject({
      look: 'studio white', settings: { includeExportListCsv: true, altTextTemplate: lookTemplate },
    });
  });
});
