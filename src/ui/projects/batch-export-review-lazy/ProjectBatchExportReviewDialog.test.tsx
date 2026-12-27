// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXPORT_CODEC_COPY } from '@/lib/export/exportCodecCopy';
import { embedPngExportMetadata, fileMetadata } from '@/lib/export/metadata';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { aiMarkChoice, chooseAiMark } from '@/lib/layer/aiMark';
import * as linkedSource from '@/lib/library/linkedSource';
import * as projectDocuments from '@/lib/library/projectDocuments';

import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  lookBatchExportSettings,
  readRememberedBatchExportSettings,
  writeRememberedBatchExportSettings,
} from '@/lib/library/batchExportSettings';
import { planConfiguredBatchExportNames } from '@/lib/library/batchExportNamePlanner';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { PROJECT_BATCH_EXPORT_COPY as PROJECT_COPY } from '@/ui/projects/projectBatchExportCopy';

import * as auditCsv from './batchExportAudit';
import * as dimensions from './batchExportDimensions';
import { batchExportOutputHelp, BATCH_EXPORT_DIMENSIONS_COPY as SIZE_COPY } from './batchExportDimensionsCopy';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { EXPORT_RECORD_COPY as GAP } from './export-record/exportRecordCopy';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

async function chooseSelectOption(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  optionLabel: string,
): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name: optionLabel }));
}

/** The quality slider is the kit's Radix Slider (a span), so drive it with the keys and read aria-valuenow. */
function setQuality(target: number): void {
  const slider = screen.getByRole('slider', { name: COPY.qualityLabel });
  act(() => { slider.focus(); });
  for (let guard = 0; guard < 200 && Number(slider.getAttribute('aria-valuenow')) !== target; guard += 1) {
    fireEvent.keyDown(slider, { key: Number(slider.getAttribute('aria-valuenow')) < target ? 'ArrowRight' : 'ArrowLeft' });
  }
  expect(slider.getAttribute('aria-valuenow')).toBe(String(target));
}

/** Format is a set of choice cards (a radiogroup); a card's name starts with its format label. */
const formatCard = (label: string) => screen.getByRole('radio', { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });

const reviewScope = { scope: PROJECT_COPY.photoScopes.selected, lookStates: new Map() };
const listCheckbox = () => screen.getByRole<HTMLInputElement>('checkbox', {
  name: name => name.startsWith(COPY.includeExportListLabel),
});
const auditCheckbox = () => screen.getByRole<HTMLInputElement>('checkbox', { name: COPY.includeExportAuditLabel });
const sizeHelp = () => document.querySelector('[id$="-size-help"]');
const gapLine = (name: 'not-in-export' | 'unfinished') => document.querySelector<HTMLElement>(`[data-batch-export-gap-line="${name}"]`);
const originalHandle = { kind: 'file', name: 'shoe-front.png' } as FileSystemFileHandle;
const docs: LibraryDocumentRef[] = [
  {
    id: 'a',
    title: 'shoe-front.png',
    width: 5760,
    height: 3840,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'tile-a' },
  },
  {
    id: 'b',
    title: 'bottle.png',
    width: 4000,
    height: 6000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 2,
    source: { kind: 'snapshot', tileDocumentId: 'tile-b' },
  },
];

const ordinaryLookExportPreferences = {
  ...DEFAULT_BATCH_EXPORT_SETTINGS,
  longEdgePreset: '2048',
  customLongEdgePx: 1536,
  quality: 70,
  namingPattern: 'sku',
  background: 'black',
  sourceChoice: 'originals',
  includeExportListCsv: true,
} as const;

function catalogueSubset() {
  const skuDocs = ['041', '042'].flatMap(code => Array.from({ length: 7 }, (_, index) => ({
    ...docs[0]!,
    id: `${code}-${index + 1}`,
    title: `photo-${code}-${index + 1}.jpg`,
    product: { sku: `SKU-${code}`, imagePosition: index + 1 },
  })));
  const unmatched = { ...docs[1]!, id: 'unmatched', title: 'unmatched.jpg' };
  return { documents: [skuDocs[6]!, skuDocs[13]!, unmatched], namingUniverse: [...skuDocs, unmatched] };
}

beforeEach(() => {
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
});

describe('ProjectBatchExportReviewDialog', () => {
  it('starts audit unchecked with a remembered list and confirms the all-scope audit snapshot', async () => {
    writeRememberedBatchExportSettings({ ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportListCsv: true });
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const photos = Array.from({ length: 301 }, (_, index) => ({
      ...docs[0]!, id: String(index), title: `Photo ${index}`, product: { sku: `SKU-${index}` },
    }));
    const selected = photos.slice(0, 3);
    const lookStates = new Map(selected.map(photo => [photo.id, 'kept'] as const));
    const build = vi.spyOn(auditCsv, 'buildExportAuditCsv');
    try {
      render(<ProjectBatchExportReviewDialog
        documents={photos} scope={PROJECT_COPY.photoScopes.all} lookStates={lookStates} lookStatus="ready"
        scopeOptions={[{ id: 'all', documents: photos }, { id: 'selected', documents: selected }]}
        onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
      />, { wrapper: TooltipPrimitive.Provider });

      expect(listCheckbox().checked).toBe(true);
      expect(auditCheckbox().checked).toBe(false);
      expect(document.getElementById(auditCheckbox().getAttribute('aria-describedby')!)?.textContent)
        .toBe(COPY.includeExportAuditHelp);
      await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(PROJECT_COPY.photoScopes.selected, 3));
      auditCheckbox().focus();
      await user.keyboard(' ');
      expect(auditCheckbox().checked).toBe(true);
      expect(listCheckbox().checked).toBe(true);
      const beforeConfirm = Date.now();
      await user.click(screen.getByRole('button', { name: COPY.zip(3) }));
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        documents: selected,
        names: planConfiguredBatchExportNames(selected, 'Catalogue', DEFAULT_BATCH_EXPORT_SETTINGS),
        settings: expect.objectContaining({ includeExportListCsv: true, includeExportAuditCsv: true }),
        auditContext: {
          universe: photos.map(({ id, title, product }) => ({ id, title, product })),
          selectedIds: new Set(selected.map(photo => photo.id)),
          lookStates,
          lookStatus: 'ready',
          scope: PROJECT_COPY.photoScopes.selected,
          capturedAt: expect.any(Number),
        },
      }));
      const snapshot = onConfirm.mock.calls[0]?.[0].auditContext;
      expect(snapshot.capturedAt).toBeGreaterThanOrEqual(beforeConfirm);
      expect(snapshot.lookStates).not.toBe(lookStates);
      expect(snapshot.universe[0].product).not.toBe(photos[0]!.product);
      expect(build).not.toHaveBeenCalled();
    } finally {
      build.mockRestore();
    }
  });

  it.each([undefined, 'loading', 'unavailable'] as const)(
    'uses supplied documents and preserves raw %s Look status',
    async lookStatus => {
      const subset = catalogueSubset();
      const lookStates = new Map([['041-7', 'kept']] as const);
      const onConfirm = vi.fn();
      const user = userEvent.setup();
      render(<ProjectBatchExportReviewDialog
        {...reviewScope} {...subset} lookName="Catalogue Look" initialSettings={lookBatchExportSettings(false)}
        lookStatus={lookStatus} lookStates={lookStates}
        onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
      />, { wrapper: TooltipPrimitive.Provider });

      await user.click(auditCheckbox());
      expect(listCheckbox().checked).toBe(false);
      // A Look export's photos were settled where it was asked for: none is called unfinished, whatever the ledger reads.
      expect(gapLine('unfinished')).toBeNull();
      await user.click(screen.getByRole('button', { name: COPY.zip(3) }));
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        settings: expect.objectContaining({ includeExportAuditCsv: true }),
        auditContext: expect.objectContaining({
          universe: subset.documents.map(({ id, title, product }) => ({ id, title, product })),
          lookStates, lookStatus,
        }),
      }));
      // The audit choice is remembered with naming and the list; size and format are not.
      expect(readRememberedBatchExportSettings())
        .toEqual({ ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportAuditCsv: true });
    },
  );

  it.each(['all', 'shown', 'stopped-before-first-photo'] as const)('opens on the first choice with photos, and says so, when a review has nothing finished (%s)', async first => {
    const user = userEvent.setup();
    const photos = [...docs, { ...docs[0]!, id: 'c', title: 'third.jpg' }];
    const onConfirm = vi.fn();
    const picker = vi.fn();
    vi.stubGlobal('showDirectoryPicker', picker);
    const scopes = PROJECT_COPY.photoScopes;
    render(
      <ProjectBatchExportReviewDialog
        documents={photos} scope={scopes.all}
        lookStates={first === 'stopped-before-first-photo' ? new Map() : new Map([['a', 'ready'], ['b', 'needs-check']])}
        hasLookReview={first === 'stopped-before-first-photo'}
        onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
        scopeOptions={[
          ...(first === 'shown' ? [{ id: 'shown' as const, documents: docs }] : []),
          { id: 'all', documents: photos },
          { id: 'edited-kept', documents: [] },
        ]}
      />,
      { wrapper: TooltipPrimitive.Provider },
    );

    const confirm = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!;
    const chosen = first === 'shown' ? docs : photos;
    const scopeSelect = screen.getByRole('combobox', { name: COPY.scopeLabel });
    expect(scopeSelect.textContent).toContain(COPY.scopeOption(first === 'shown' ? scopes.shown : scopes.all, chosen.length));
    const opened = screen.getByText(COPY.scopeOpenedElsewhere('edited-kept', chosen.length, first !== 'shown'));
    expect(scopeSelect.getAttribute('aria-describedby')).toBe(opened.id);
    expect(screen.queryByText(COPY.noFinishedPhotos)).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(picker).not.toHaveBeenCalled();
    // No photo in this export is kept, so none is singled out as unfinished.
    expect(gapLine('unfinished')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Leave /u })).toBeNull();
    expect(confirm().disabled).toBe(false);
    await user.click(confirm());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      documents: chosen,
      destination: { kind: first === 'shown' ? 'downloads' : 'zip' },
      names: planConfiguredBatchExportNames(chosen, 'Catalogue', DEFAULT_BATCH_EXPORT_SETTINGS),
    }));
  });

  it('requires an explicit scope when the look state could not be read, including for folder delivery', async () => {
    const user = userEvent.setup();
    const photos = [...docs, { ...docs[0]!, id: 'c', title: 'third.jpg' }];
    const directory = { name: 'Destination' };
    const picker = vi.fn(async () => directory);
    const onConfirm = vi.fn();
    vi.stubGlobal('showDirectoryPicker', picker);
    const scopes = PROJECT_COPY.photoScopes;
    render(
      <ProjectBatchExportReviewDialog
        {...reviewScope} documents={photos} onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
        lookStatus="unavailable"
        scopeOptions={[{ id: 'all', documents: photos }, { id: 'edited-kept', documents: photos }]}
      />,
      { wrapper: TooltipPrimitive.Provider },
    );

    expect(screen.getByText(COPY.lookStatus.unavailable)).toBeTruthy();
    const zip = screen.getByRole<HTMLButtonElement>('button', { name: COPY.zip(3) });
    expect(zip.disabled).toBe(true);
    await user.click(zip);
    await chooseSelectOption(user, COPY.whereLabel, COPY.whereOptions.folder);
    const folder = screen.getByRole<HTMLButtonElement>('button', { name: COPY.saveToFolder(3) });
    expect(folder.disabled).toBe(true);
    await user.click(folder);
    expect(picker).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();

    await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(scopes.all, 3));
    await user.click(folder);
    expect(picker).toHaveBeenCalledExactlyOnceWith({ mode: 'readwrite' });
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      documents: photos, destination: { kind: 'folder', directory },
    }));
  });

  it('defaults a mixed project to its 13 edited or kept photos and confirms only those photos', async () => {
    const photos = Array.from({ length: 30 }, (_, index) => ({ ...docs[0]!, id: String(index) }));
    const kept = photos.slice(0, 13);
    const onConfirm = vi.fn();
    render(
      <ProjectBatchExportReviewDialog
        documents={photos}
        scope={PROJECT_COPY.photoScopes.all}
        lookStates={new Map(photos.map((photo, index) => [photo.id, index < 13 ? 'kept' : 'needs-check']))}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
        open
        projectName="Catalogue"
        scopeOptions={[{ id: 'all', documents: photos }, { id: 'edited-kept', documents: kept }]}
      />,
      { wrapper: TooltipPrimitive.Provider },
    );

    expect(screen.getByRole('combobox', { name: COPY.scopeLabel }).textContent)
      .toContain(COPY.scopeOption(PROJECT_COPY.photoScopes['edited-kept'], 13));
    const confirm = screen.getByRole('button', { name: COPY.zip(13) });
    expect(confirm.classList.contains('whitespace-nowrap')).toBe(true);
    await userEvent.setup().click(confirm);
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({
      documents: kept,
      destination: { kind: 'zip' },
    }));
  });

  it.each([false, true])('updates the suggested scope after late look states unless All was chosen (%s)', async (choseAll) => {
    const user = userEvent.setup();
    const scopeSelect = () => screen.getByRole('combobox', { name: COPY.scopeLabel });
    const scopes = PROJECT_COPY.photoScopes;
    const settings = {
      ...reviewScope,
      documents: docs,
      onCancel: vi.fn(),
      onConfirm: vi.fn(),
      open: true,
      projectName: 'Catalogue',
      scopeOptions: [{ id: 'all', documents: docs }, { id: 'edited-kept', documents: [docs[0]!] }] as const,
    };
    const { rerender } = render(<ProjectBatchExportReviewDialog {...settings} />, { wrapper: TooltipPrimitive.Provider });
    expect(scopeSelect().textContent).toContain(COPY.scopeOption(scopes.all, 2));
    expect(screen.queryByText(COPY.scopeAppearance(0, 0))).toBeNull();
    fireEvent.change(screen.getByLabelText(COPY.suffixLabel), { target: { value: 'listing' } });
    if (choseAll) {
      await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(scopes['edited-kept'], 1));
      await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(scopes.all, 2));
    }

    rerender(<ProjectBatchExportReviewDialog {...settings}
      lookStates={new Map([['a', 'kept'], ['b', 'ready']])} />);

    expect(scopeSelect().textContent).toContain(choseAll
      ? COPY.scopeOption(scopes.all, 2)
      : COPY.scopeOption(scopes['edited-kept'], 1));
    expect(screen.getByText(choseAll ? GAP.unfinished(1) : '1 photo · 1 left out: ready but not kept')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(COPY.suffixLabel).value).toBe('listing');
  });

  it('keeps the shown scope first for a filtered project', () => {
    render(
      <ProjectBatchExportReviewDialog
        documents={docs} scope={PROJECT_COPY.photoScopes.all}
        lookStates={new Map([['a', 'kept'], ['b', 'ready']])}
        onCancel={vi.fn()} onConfirm={vi.fn()} open projectName="Catalogue"
        scopeOptions={[
          { id: 'shown', documents: [docs[1]!] },
          { id: 'all', documents: docs },
          { id: 'edited-kept', documents: [docs[0]!] },
        ]}
      />,
      { wrapper: TooltipPrimitive.Provider },
    );
    expect(screen.getByRole('combobox', { name: COPY.scopeLabel }).textContent)
      .toContain(COPY.scopeOption(PROJECT_COPY.photoScopes.shown, 1));
  });

  it('offers exact white PNG for a lossy white matte and keeps the choice through confirmation', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog {...reviewScope} documents={docs} onCancel={vi.fn()}
          onConfirm={onConfirm} open projectName="Autumn Catalogue" />
      </TooltipPrimitive.Provider>,
    );

    await user.click(formatCard(COPY.formats.webp));
    expect(screen.queryByText(EXPORT_CODEC_COPY.lossyWhite)).toBeNull();
    await chooseSelectOption(user, COPY.backgroundLabel, COPY.backgrounds.white);
    expect(screen.getByText(EXPORT_CODEC_COPY.lossyWhite)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: EXPORT_CODEC_COPY.useWhitePng }));
    expect(onConfirm).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({
      settings: expect.objectContaining({ format: 'png', background: 'white' }),
      names: docs.map(doc => expect.objectContaining({ fileName: doc.title })),
    }));
  });

  it('remembers the chosen square size and passes it to delivery', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog {...reviewScope} documents={docs} onCancel={vi.fn()}
          onConfirm={onConfirm} open projectName="Autumn Catalogue" />
      </TooltipPrimitive.Provider>,
    );

    await chooseSelectOption(user, COPY.longEdgeLabel, COPY.longEdgePresets.square);
    const side = screen.getByLabelText(COPY.squareEdgeLabel);
    fireEvent.change(side, { target: { value: '640' } });
    fireEvent.blur(side);
    const help = sizeHelp();
    expect(help?.textContent).toBe(batchExportOutputHelp(dimensions.summarizeBatchExportOutput(docs, {
      ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: 'square', customLongEdgePx: 640,
    }, { originalsUnknown: false }), COPY.squareHelp));
    expect(side.getAttribute('aria-describedby')).toBe(help?.id);
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    const size = { longEdgePreset: 'square', customLongEdgePx: 640 };
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ settings: expect.objectContaining(size) }));
    expect(readRememberedBatchExportSettings()).toMatchObject(size);
  });

  it('passes the explicitly chosen lossless WebP quality to delivery', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog {...reviewScope} documents={docs} onCancel={vi.fn()}
          onConfirm={onConfirm} open projectName="Autumn Catalogue" />
      </TooltipPrimitive.Provider>,
    );
    await user.click(formatCard(COPY.formats.webp));
    await user.click(screen.getByRole('button', { name: EXPORT_CODEC_COPY.useLosslessWebp }));
    expect(screen.getByText(EXPORT_CODEC_COPY.losslessQuality)).toBeTruthy();
    expect(onConfirm).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({
      settings: expect.objectContaining({ format: 'webp', quality: 100 }),
    }));
  });
  it('names only the photos in the current export scope that have unsaved edits', async () => {
    const user = userEvent.setup();
    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          {...reviewScope}
          documents={docs}
          scopeOptions={[{ id: 'all', documents: docs }, { id: 'selected', documents: [docs[1]!] }]}
          unsavedPhotoIds={new Set(['a'])}
          onCancel={vi.fn()}
          onConfirm={vi.fn()}
          open
          projectName="Autumn Catalogue"
        />
      </TooltipPrimitive.Provider>,
    );

    // The preview strip above lists the photos too; read the unsaved-edits list itself.
    const unsavedList = () => screen.queryByText(COPY.unsavedPhotos(1))?.parentElement?.querySelector('ul') ?? null;
    expect(within(unsavedList()!).getByRole('listitem').textContent).toBe(docs[0]!.title);
    await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(PROJECT_COPY.photoScopes.selected, 1));
    expect(unsavedList()).toBeNull();
  });
  it('reviews format, long-edge size, quality, and naming pattern, and remembers confirmed choices', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const { unmount } = render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={docs}
          {...reviewScope}
          onCancel={onCancel}
          onConfirm={onConfirm}
          open={true}
          projectName="Autumn Catalogue"
        />
      </TooltipPrimitive.Provider>,
    );

    await user.click(formatCard(COPY.formats.webp));
    await chooseSelectOption(user, COPY.backgroundLabel, COPY.backgrounds.black);
    await chooseSelectOption(user, COPY.longEdgeLabel, COPY.longEdgePresets['2048']);
    setQuality(82);
    await chooseSelectOption(user, COPY.namingLabel, COPY.namingPatterns['prefix-seq']);
    fireEvent.change(screen.getByLabelText(COPY.prefixLabel), { target: { value: 'lookbook' } });
    fireEvent.change(screen.getByLabelText(COPY.suffixLabel), { target: { value: 'listing' } });

    expect(screen.getByText('lookbook_001_listing.webp (+1 more file)')).toBeTruthy();

    const confirmButton = screen.getByRole('button', { name: COPY.confirm(2) });
    expect(confirmButton.className).toContain('rounded');
    expect(confirmButton.className).not.toContain('rounded-full');
    await user.click(confirmButton);
    expect(onConfirm).toHaveBeenCalledWith({
      scope: reviewScope.scope,
      documents: docs,
      destination: { kind: 'downloads' },
      names: expect.arrayContaining([expect.objectContaining({ fileName: 'lookbook_001_listing.webp' })]),
      settings: expect.objectContaining({
        format: 'webp',
        longEdgePreset: '2048',
        quality: 82,
        namingPattern: 'prefix-seq',
        customPrefix: 'lookbook',
        customSuffix: 'listing',
        background: 'black',
      }),
    });
    expect(readRememberedBatchExportSettings().format).toBe('webp');
    expect(readRememberedBatchExportSettings().longEdgePreset).toBe('2048');
    expect(readRememberedBatchExportSettings().background).toBe('black');

    unmount();

    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={docs}
          {...reviewScope}
          onCancel={onCancel}
          onConfirm={vi.fn()}
          open={true}
          projectName="Autumn Catalogue"
        />
      </TooltipPrimitive.Provider>,
    );
    expect(formatCard(COPY.formats.webp).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('combobox', { name: COPY.longEdgeLabel }).textContent).toContain(COPY.longEdgePresets['2048']);
    expect(screen.getByRole('combobox', { name: COPY.namingLabel }).textContent).toContain(COPY.namingPatterns['prefix-seq']);
    expect(screen.queryByRole('combobox', { name: COPY.sourceLabel })).toBeNull();
  });

  it('offers one ZIP for a larger selection', () => {
    const onConfirm = vi.fn();
    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={[...docs, { ...docs[0]!, id: 'c' }]}
          {...reviewScope}
          onCancel={vi.fn()}
          onConfirm={onConfirm}
          open={true}
          projectName="Autumn Catalogue"
        />
      </TooltipPrimitive.Provider>,
    );
    expect(screen.queryByRole('button', { name: COPY.confirm(3) })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.zip(3) }));
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({
      destination: { kind: 'zip' },
      settings: expect.objectContaining({ format: 'jpeg' }),
    }));
  });

  it('opens the directory picker from the folder button and keeps the review open after cancellation', async () => {
    const onConfirm = vi.fn();
    const directory = { name: 'Destination' };
    const picker = vi.fn()
      .mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
      .mockResolvedValueOnce(directory);
    vi.stubGlobal('showDirectoryPicker', picker);
    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={[...docs, { ...docs[0]!, id: 'c' }]}
          {...reviewScope}
          onCancel={vi.fn()}
          onConfirm={onConfirm}
          open={true}
          projectName="Autumn Catalogue"
        />
      </TooltipPrimitive.Provider>,
    );

    await chooseSelectOption(userEvent.setup(), COPY.whereLabel, COPY.whereOptions.folder);
    const folder = screen.getByRole<HTMLButtonElement>('button', { name: COPY.saveToFolder(3) });
    fireEvent.click(folder);
    expect(picker).toHaveBeenCalledExactlyOnceWith({ mode: 'readwrite' });
    await waitFor(() => expect(folder.disabled).toBe(false));
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(folder);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        destination: { kind: 'folder', directory },
        settings: expect.objectContaining({ format: 'jpeg' }),
      }),
    ));
  });

  it('keeps the folder export scope aligned with the click while the look state resolves', async () => {
    const photos = [...docs, { ...docs[0]!, id: 'c' }];
    const directory = { name: 'Destination' };
    let finishPicking: (value: typeof directory) => void;
    vi.stubGlobal('showDirectoryPicker', () => new Promise(resolve => { finishPicking = resolve; }));
    const onConfirm = vi.fn();
    const lookStates = new Map();
    const settings = {
      ...reviewScope,
      lookStates,
      documents: photos,
      onCancel: vi.fn(),
      onConfirm,
      open: true,
      projectName: 'Catalogue',
      scopeOptions: [{ id: 'all', documents: photos }, { id: 'edited-kept', documents: [docs[0]!] }] as const,
    };
    const { rerender } = render(<ProjectBatchExportReviewDialog {...settings} />, { wrapper: TooltipPrimitive.Provider });
    const user = userEvent.setup();
    await user.click(auditCheckbox());
    await chooseSelectOption(user, COPY.whereLabel, COPY.whereOptions.folder);
    await user.click(screen.getByRole('button', { name: COPY.saveToFolder(3) }));
    lookStates.set('a', 'kept');
    rerender(<ProjectBatchExportReviewDialog {...settings} lookStatus="ready" lookStates={new Map([['a', 'kept'], ['b', 'ready']])} />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: COPY.saveToFolder(3) }).disabled).toBe(true);
    finishPicking!(directory);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      documents: photos,
      destination: { kind: 'folder', directory },
      auditContext: expect.objectContaining({
        lookStates: new Map(), lookStatus: undefined, selectedIds: new Set(['a', 'b', 'c']),
        scope: PROJECT_COPY.photoScopes.all,
      }),
    })));
  });

  it.each(['folder', 'zip'] as const)('keeps the original sequence for the last photo and offers %s again', async destination => {
    const user = userEvent.setup();
    const settings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'project-seq' as const };
    const names = planConfiguredBatchExportNames(docs, 'Catalogue', settings);
    const directory = { kind: 'directory' } as FileSystemDirectoryHandle;
    vi.stubGlobal('showDirectoryPicker', vi.fn(async () => directory));
    const onConfirm = vi.fn();
    render(<ProjectBatchExportReviewDialog
      documents={docs.slice(1)}
      {...reviewScope}
      resume={{ destination, settings, names }}
      onCancel={vi.fn()}
      onConfirm={onConfirm}
      open
      projectName="Catalogue"
    />, { wrapper: TooltipPrimitive.Provider });
    expect(screen.getByText('Catalogue_002.jpg')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: destination === 'folder' ? COPY.saveToFolder(1) : COPY.zip(1) }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      destination: destination === 'folder' ? { kind: 'folder', directory } : { kind: 'zip' },
      names: names.slice(1),
    }));
  });

  it('names the number of saved copies substituted when some linked originals are unavailable', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          {...reviewScope}
          documents={[{ ...docs[0]!, originalHandle }, docs[1]!]}
          onCancel={vi.fn()}
          onConfirm={onConfirm}
          open={true}
          projectName="Autumn Catalogue"
        />
      </TooltipPrimitive.Provider>,
    );

    const sourceSelect = screen.getByRole('combobox', { name: COPY.sourceLabel });
    expect(sourceSelect.textContent).toContain(COPY.sourceEdited);
    expect(screen.getByText(COPY.savedAppearanceHelp)).toBeTruthy();

    await chooseSelectOption(user, COPY.sourceLabel, COPY.sourceOriginals);
    expect(screen.getByText(COPY.originalFallback(1))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({
      settings: expect.objectContaining({ sourceChoice: 'originals' }),
    }));
  });

  it('offers Name files by SKU and optional exported-files CSV list', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const skuDocs: LibraryDocumentRef[] = [
      { ...docs[0]!, title: '67-band-room-1' },
      { ...docs[1]!, product: { sku: '61362GY-A', title: 'Standard Metal Locker', imagePosition: 1 } },
      { ...docs[1]!, id: 'doc-3', product: { sku: '61362GY-A', imagePosition: 2 } },
    ];

    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={skuDocs}
          {...reviewScope}
          onCancel={vi.fn()}
          onConfirm={onConfirm}
          open={true}
          projectName="Spring Lockers"
        />
      </TooltipPrimitive.Provider>,
    );

    expect(screen.getByText('67-band-room-1.jpg (+2 more files)')).toBeTruthy();

    await chooseSelectOption(user, COPY.namingLabel, COPY.namingPatterns.sku);
    expect(screen.getByText(COPY.skuCoverage(2, 1)).getAttribute('aria-live')).toBe('polite');
    expect(screen.queryByText(COPY.skuNamingHelp)).toBeNull();
    expect(screen.getByText('61362GY-A.jpg (+2 more files)')).toBeTruthy();

    const csvCheckbox = document.querySelector<HTMLInputElement>('[data-batch-export-include-csv="true"]')!;
    fireEvent.click(csvCheckbox);
    fireEvent.click(screen.getByRole('button', { name: COPY.zip(3) }));

    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({
      destination: { kind: 'zip' },
      settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'sku', includeExportListCsv: true },
    }));
  });

  it('confirms only three included photos with names projected from fifteen catalogue photos', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const { documents, namingUniverse } = catalogueSubset();

    render(
      <ProjectBatchExportReviewDialog
        {...reviewScope} documents={documents} namingUniverse={namingUniverse} onCancel={vi.fn()} onConfirm={onConfirm}
        initialSettings={{ ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'sku' }}
        open projectName="Catalogue"
      />,
      { wrapper: TooltipPrimitive.Provider },
    );

    expect(screen.getByText(COPY.skuCoverage(2, 1))).toBeTruthy();
    expect(screen.getByText(COPY.previewMore('SKU-041_7.jpg', 2))).toBeTruthy();
    expect(screen.queryByText(COPY.missingSkuPositions(2))).toBeNull();
    await user.click(screen.getByRole('button', { name: COPY.zip(3) }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      documents,
      destination: { kind: 'zip' },
      names: documents.map(({ id, title }, index) => ({
        id, title, fileName: ['SKU-041_7.jpg', 'SKU-042_7.jpg', 'unmatched.jpg'][index],
      })),
    }));
  });

  it('reports catalogue position gaps for the included SKUs and confirms the previewed name', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const second = { ...docs[0]!, product: { sku: 'X', imagePosition: 2 } };
    const sixth = { ...docs[1]!, product: { sku: 'X', imagePosition: 6 } };
    const unrelated = { ...docs[1]!, id: 'other-sku', product: { sku: 'Y', imagePosition: 3 } };
    const legacy = { ...docs[1]!, id: 'legacy-sku', product: { sku: 'Z' } };
    const all = [second, sixth, unrelated, legacy];
    const selected = [sixth, legacy];
    render(<ProjectBatchExportReviewDialog
      {...reviewScope} documents={all} namingUniverse={all}
      scopeOptions={[{ id: 'all', documents: all }, { id: 'selected', documents: selected }]}
      initialSettings={{ ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'sku' }}
      onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
    />, { wrapper: TooltipPrimitive.Provider });

    expect(screen.getByText(COPY.previewMore('X_2.jpg', 3))).toBeTruthy();
    expect(screen.getByText(COPY.missingSkuPositions(2))).toBeTruthy();
    await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(PROJECT_COPY.photoScopes.selected, 2));
    expect(screen.getByText(COPY.previewMore('X_6.jpg', 1))).toBeTruthy();
    await user.click(screen.getByText(COPY.missingSkuPositions(1)));
    expect(screen.getByText(COPY.skuPositionGapsFor('X', [{ first: 1, last: 1 }, { first: 3, last: 5 }]))).toBeTruthy();
    expect(screen.queryByText(COPY.skuPositionGapsFor('Y', [{ first: 1, last: 2 }]))).toBeNull();
    await chooseSelectOption(user, COPY.namingLabel, COPY.namingPatterns.title);
    expect(screen.queryByText(COPY.missingSkuPositions(1))).toBeNull();
    await chooseSelectOption(user, COPY.namingLabel, COPY.namingPatterns.sku);
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      documents: selected,
      names: [
        { id: sixth.id, title: sixth.title, fileName: 'X_6.jpg' },
        { id: legacy.id, title: legacy.title, fileName: 'Z.jpg' },
      ],
    }));
  });

  it('recomputes names for a changed universe without broadening the scope', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const door = { ...docs[0]!, id: 'door', title: 'door.jpg' };
    const documents = [door, ...docs];
    const props = { ...reviewScope, documents, onCancel: vi.fn(), onConfirm, open: true, projectName: 'Catalogue' };
    const before = { namingUniverse: [{ ...door, id: 'other-door' }, ...documents] };
    const after = { namingUniverse: [{ ...door, id: 'another-door' }, ...before.namingUniverse] };
    const view = render(<ProjectBatchExportReviewDialog {...props} {...before} />, { wrapper: TooltipPrimitive.Provider });

    view.rerender(<ProjectBatchExportReviewDialog {...props} {...after} />);
    expect(screen.getByText(COPY.previewMore('door (3).jpg', 2))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: COPY.zip(3) }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      documents,
      names: [
        { id: door.id, title: door.title, fileName: 'door (3).jpg' },
        { id: docs[0]!.id, title: docs[0]!.title, fileName: 'shoe-front.jpg' },
        { id: docs[1]!.id, title: docs[1]!.title, fileName: 'bottle.jpg' },
      ],
    }));
  });

  it('reports zero matches when SKU naming is on and ignores whitespace-only product codes', async () => {
    const user = userEvent.setup();
    const photos = [...docs, { ...docs[0]!, id: 'c', product: { sku: ' ', handle: '  ' } }];
    render(<ProjectBatchExportReviewDialog
      {...reviewScope} documents={photos} onCancel={vi.fn()} onConfirm={vi.fn()} open projectName="Catalogue"
    />, { wrapper: TooltipPrimitive.Provider });

    await chooseSelectOption(user, COPY.namingLabel, COPY.namingPatterns.sku);
    expect(screen.getByText(COPY.skuCoverage(0, 3))).toBeTruthy();
    expect(screen.queryByText(COPY.skuNamingHelp)).toBeNull();
  });

  it('reports SKU or handle coverage for the current scope when naming or the CSV needs it', async () => {
    const user = userEvent.setup();
    const matched = [
      { ...docs[0]!, product: { sku: ' SHOES ' } },
      { ...docs[1]!, product: { handle: ' bottle ' } },
    ];
    const photos = [...matched, { ...docs[0]!, id: 'c' }];
    render(<ProjectBatchExportReviewDialog
      {...reviewScope} documents={photos} onCancel={vi.fn()} onConfirm={vi.fn()} open projectName="Catalogue"
      scopeOptions={[{ id: 'all', documents: photos }, { id: 'selected', documents: matched }]}
    />, { wrapper: TooltipPrimitive.Provider });

    const csv = listCheckbox();
    const csvCoverage = COPY.csvSkuCoverage(2, 1);
    const namingCoverage = COPY.skuCoverage(2, 1);
    expect(screen.queryByText(csvCoverage)).toBeNull();
    expect(screen.queryByText(namingCoverage)).toBeNull();
    await user.click(csv);
    expect(screen.getByText(csvCoverage).getAttribute('aria-live')).toBe('polite');
    expect(screen.queryByText(namingCoverage)).toBeNull();

    await chooseSelectOption(user, COPY.namingLabel, COPY.namingPatterns.sku);
    expect(screen.getByText(namingCoverage)).toBeTruthy();
    expect(screen.queryByText(csvCoverage)).toBeNull();
    await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(PROJECT_COPY.photoScopes.selected, 2));
    expect(screen.queryByText(namingCoverage)).toBeNull();
    expect(screen.queryByText(csvCoverage)).toBeNull();
    expect(screen.getByText(COPY.skuNamingHelp)).toBeTruthy();
  });

  it('shows all 301 native dimensions and recomputes for exactly the three selected photos', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const photos = Array.from({ length: 301 }, (_, index) => ({
      ...docs[0]!, id: String(index), width: 1000, height: 1000, ...(index < 3 ? { originalHandle } : {}),
    }));
    const selected = photos.slice(0, 3);
    const scopeNames = PROJECT_COPY.photoScopes;
    const summary = vi.spyOn(dimensions, 'summarizeBatchExportOutput');
    try {
      const props = { ...reviewScope, scope: scopeNames.all, documents: photos, onCancel: vi.fn(),
        onConfirm, open: true, projectName: 'Catalogue' };
      const { rerender } = render(<ProjectBatchExportReviewDialog {...props}
        scopeOptions={[{ id: 'all', documents: photos }, { id: 'selected', documents: selected }]}
      />, { wrapper: TooltipPrimitive.Provider });

      expect(sizeHelp()).toBeNull();
      expect(summary).not.toHaveBeenCalled();
      await chooseSelectOption(user, COPY.longEdgeLabel, COPY.longEdgePresets['2048']);
      expect(sizeHelp()?.textContent).toBe(SIZE_COPY.native(301, 1000, 1000, 2048));
      expect(summary.mock.lastCall?.[0]).toBe(photos);
      expect(summary.mock.lastCall?.slice(1)).toEqual([
        expect.objectContaining({ longEdgePreset: '2048' }), { originalsUnknown: false },
      ]);

      await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(scopeNames.selected, 3));
      expect(sizeHelp()?.textContent).toBe(SIZE_COPY.native(3, 1000, 1000, 2048));
      expect(summary.mock.lastCall?.[0]).toBe(selected);

      const changed = selected.map(photo => ({ ...photo, width: 900 }));
      rerender(<ProjectBatchExportReviewDialog {...props}
        scopeOptions={[{ id: 'all', documents: photos }, { id: 'selected', documents: changed }]}
      />);
      expect(sizeHelp()?.textContent).toBe(SIZE_COPY.native(3, 900, 1000, 2048));
      expect(summary.mock.lastCall?.[0]).toBe(changed);
      summary.mockClear();
      await chooseSelectOption(user, COPY.longEdgeLabel, COPY.longEdgePresets.full);
      expect(sizeHelp()).toBeNull();
      expect(summary).not.toHaveBeenCalled();
      expect(onConfirm).not.toHaveBeenCalled();
    } finally {
      summary.mockRestore();
    }
  });

  it('updates custom and square dimensions through the existing help without exporting', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const photos = [{ ...docs[0]!, width: 3001, height: 1999 }];
    render(<ProjectBatchExportReviewDialog
      {...reviewScope} documents={photos} onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
    />, { wrapper: TooltipPrimitive.Provider });

    await chooseSelectOption(user, COPY.longEdgeLabel, COPY.longEdgePresets.custom);
    const field = screen.getByRole('spinbutton', { name: COPY.customLongEdgeLabel });
    const helpId = field.getAttribute('aria-describedby')!;
    expect(document.getElementById(helpId)).toBe(sizeHelp());
    fireEvent.change(field, { target: { value: '1500' } });
    fireEvent.blur(field);
    const settings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: 'custom', customLongEdgePx: 1500 } as const;
    const expectedHelp = batchExportOutputHelp(dimensions.summarizeBatchExportOutput(
      photos, settings, { originalsUnknown: false },
    ), COPY.longEdgeHelp);
    expect(sizeHelp()?.textContent).toBe(expectedHelp);

    await chooseSelectOption(user, COPY.longEdgeLabel, COPY.longEdgePresets.square);
    const squareHelp = batchExportOutputHelp(dimensions.summarizeBatchExportOutput(
      photos, { ...settings, longEdgePreset: 'square' }, { originalsUnknown: false },
    ), COPY.squareHelp);
    expect(sizeHelp()?.textContent).toBe(squareHelp);
    expect(screen.getByRole('spinbutton', { name: COPY.squareEdgeLabel })
      .getAttribute('aria-describedby')).toBe(helpId);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY)).toBeNull();
  });

  it('marks linked originals and invalid saved sizes unverified', async () => {
    const user = userEvent.setup();
    const photo = { ...docs[0]!, width: 1000, height: 1000, originalHandle };
    const props = { ...reviewScope, onCancel: vi.fn(), onConfirm: vi.fn(), open: true, projectName: 'Catalogue' };
    const { rerender } = render(<ProjectBatchExportReviewDialog {...props} documents={[photo]} />,
      { wrapper: TooltipPrimitive.Provider });

    await chooseSelectOption(user, COPY.longEdgeLabel, COPY.longEdgePresets['2048']);
    expect(sizeHelp()?.textContent).toBe(SIZE_COPY.native(1, 1000, 1000, 2048));
    await chooseSelectOption(user, COPY.sourceLabel, COPY.sourceOriginals);
    expect(sizeHelp()?.textContent).toBe(SIZE_COPY.unverified(COPY.longEdgeHelp));
    await chooseSelectOption(user, COPY.sourceLabel, COPY.sourceEdited);
    rerender(<ProjectBatchExportReviewDialog {...props} documents={[photo, { ...docs[1]!, width: 0 }]} />);
    expect(sizeHelp()?.textContent).toBe(SIZE_COPY.unverified(COPY.longEdgeHelp));
  });

  it.each(['Look', 'kept scope'])('uses the saved dimensions for a %s that forces edited output', (route) => {
    const photos = [{ ...docs[0]!, width: 1000, height: 1000, originalHandle }];
    render(<ProjectBatchExportReviewDialog {...reviewScope} documents={photos}
      {...(route === 'Look' ? { lookName: 'White Catalogue' }
        : { keptOnly: true, lookStates: new Map([['a', 'kept'] as const]) })}
      initialSettings={{ ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: '2048', sourceChoice: 'originals' }}
      onCancel={vi.fn()} onConfirm={vi.fn()} open projectName="Catalogue"
    />, { wrapper: TooltipPrimitive.Provider });
    expect(sizeHelp()?.textContent).toBe(SIZE_COPY.native(1, 1000, 1000, 2048));
  });

  it('shows mixed dimensions only for full-size exports of the saved appearance', async () => {
    const user = userEvent.setup();
    const photos = [
      { ...docs[0]!, width: 1000, height: 1000, originalHandle },
      { ...docs[1]!, width: 1000, height: 1000 },
      { ...docs[0]!, id: 'c', width: 320, height: 320 },
    ];
    const props = {
      ...reviewScope, onCancel: vi.fn(), onConfirm: vi.fn(), open: true, projectName: 'Catalogue',
    };
    const { rerender } = render(<ProjectBatchExportReviewDialog {...props} documents={photos} />,
      { wrapper: TooltipPrimitive.Provider });

    const dimensions = COPY.mixedDimensions([
      { width: 1000, height: 1000, count: 2 },
      { width: 320, height: 320, count: 1 },
    ]);
    expect(screen.getByText(dimensions)).toBeTruthy();
    await chooseSelectOption(user, COPY.longEdgeLabel, COPY.longEdgePresets['2048']);
    expect(screen.queryByText(dimensions)).toBeNull();
    await chooseSelectOption(user, COPY.longEdgeLabel, COPY.longEdgePresets.square);
    expect(screen.queryByText(dimensions)).toBeNull();
    await chooseSelectOption(user, COPY.longEdgeLabel, COPY.longEdgePresets.full);
    expect(screen.getByText(dimensions)).toBeTruthy();
    await chooseSelectOption(user, COPY.sourceLabel, COPY.sourceOriginals);
    expect(screen.queryByText(dimensions)).toBeNull();
    await chooseSelectOption(user, COPY.sourceLabel, COPY.sourceEdited);
    expect(screen.getByText(dimensions)).toBeTruthy();
    rerender(<ProjectBatchExportReviewDialog {...props} documents={photos.slice(0, 2)} />);
    expect(screen.queryByText(dimensions)).toBeNull();
  });

  it('binds a named look export to its saved appearance even when originals exist', async () => {
    const onConfirm = vi.fn();
    const scope = PROJECT_COPY.lookScope('White Catalogue');
    const initialSettings = lookBatchExportSettings(false);
    expect(initialSettings).not.toHaveProperty('background');
    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          lookStates={new Map([['a', 'kept'], ['b', 'kept']])}
          documents={[{ ...docs[0]!, originalHandle }, docs[1]!]}
          initialSettings={initialSettings}
          scope={scope}
          lookName="White Catalogue"
          onCancel={vi.fn()}
          onConfirm={onConfirm}
          open={true}
          projectName="Autumn Catalogue"
        />
      </TooltipPrimitive.Provider>,
    );

    expect(screen.getByRole('dialog', { name: COPY.lookTitle })).toBeTruthy();
    expect(screen.getByText(PROJECT_COPY.photoScopeCount(COPY.withNamedLook('White Catalogue', 0), 2))).toBeTruthy();
    expect(screen.getByText(COPY.scopeAppearance(2, 0))).toBeTruthy();
    // None in this scope needs a check, so the line does not say "0 photos still need a check".
    expect(screen.getByText('2 photos with a look')).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: COPY.sourceLabel })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({
      scope,
      settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'jpeg', longEdgePreset: 'full', sourceChoice: 'edited' },
    }));
  });

  it('shows remembered SKU and CSV for a Look but preserves ordinary JPEG and 2048 after confirmation', async () => {
    writeRememberedBatchExportSettings(ordinaryLookExportPreferences);
    const subset = catalogueSubset();
    const onConfirm = vi.fn();
    const lookName = 'White Catalogue';
    const scope = PROJECT_COPY.lookScope(lookName);
    const { unmount } = render(<ProjectBatchExportReviewDialog
      {...reviewScope} {...subset} scope={scope} initialSettings={lookBatchExportSettings(false)}
      lookName={lookName} onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
    />, { wrapper: TooltipPrimitive.Provider });

    expect(screen.getByRole('combobox', { name: COPY.namingLabel }).textContent).toContain(COPY.namingPatterns.sku);
    expect(listCheckbox().checked).toBe(true);
    expect(screen.getByRole('combobox', { name: COPY.longEdgeLabel }).textContent).toContain(COPY.longEdgePresets.full);
    expect(screen.queryByRole('combobox', { name: COPY.sourceLabel })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: COPY.zip(3) }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
      scope,
      documents: subset.documents,
      destination: { kind: 'zip' },
      look: 'White Catalogue',
      leftOut: '12 left out: no look',
      names: [
        { id: '041-7', title: 'photo-041-7.jpg', fileName: 'SKU-041_7.jpg' },
        { id: '042-7', title: 'photo-042-7.jpg', fileName: 'SKU-042_7.jpg' },
        { id: 'unmatched', title: 'unmatched.jpg', fileName: 'unmatched.jpg' },
      ],
      settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'sku', includeExportListCsv: true },
    });
    expect(readRememberedBatchExportSettings()).toStrictEqual(ordinaryLookExportPreferences);
    unmount();

    render(<ProjectBatchExportReviewDialog
      {...reviewScope} {...subset} onCancel={vi.fn()} onConfirm={vi.fn()} open projectName="Catalogue"
    />, { wrapper: TooltipPrimitive.Provider });
    expect(screen.getByRole('combobox', { name: COPY.longEdgeLabel }).textContent).toContain(COPY.longEdgePresets['2048']);
    expect(screen.getByRole('combobox', { name: COPY.namingLabel }).textContent).toContain(COPY.namingPatterns.sku);
    expect(listCheckbox().checked).toBe(true);
  });

  it('does not overwrite ordinary settings when a transparent Look is confirmed', async () => {
    writeRememberedBatchExportSettings(ordinaryLookExportPreferences);
    const initialSettings = {
      ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', namingPattern: 'sku', includeExportListCsv: true,
    } as const;
    const onConfirm = vi.fn();
    render(<ProjectBatchExportReviewDialog
      {...reviewScope} documents={docs} initialSettings={initialSettings} lookName="Transparent Catalogue"
      scopeOptions={[]} onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
    />, { wrapper: TooltipPrimitive.Provider });

    expect(formatCard(COPY.formats.png).getAttribute('aria-checked')).toBe('true');
    await userEvent.setup().click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ settings: initialSettings }));
    expect(readRememberedBatchExportSettings()).toStrictEqual(ordinaryLookExportPreferences);
  });

  it.each(['ordinary', 'project-scoped'] as const)('persists the full draft for the %s export', async (route) => {
    const photos = [{ ...docs[0]!, originalHandle }, docs[1]!];
    const scopeProps = route === 'project-scoped'
      ? { lookName: 'Catalogue Look', scopeOptions: [{ id: 'all' as const, documents: photos }] }
      : {};
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<ProjectBatchExportReviewDialog
      {...reviewScope} {...scopeProps} documents={photos} onCancel={vi.fn()} onConfirm={onConfirm}
      open projectName="Catalogue"
    />, { wrapper: TooltipPrimitive.Provider });

    await user.click(formatCard(COPY.formats.webp));
    await chooseSelectOption(user, COPY.longEdgeLabel, COPY.longEdgePresets['2048']);
    setQuality(70);
    await chooseSelectOption(user, COPY.backgroundLabel, COPY.backgrounds.black);
    await chooseSelectOption(user, COPY.namingLabel, COPY.namingPatterns.sku);
    await user.click(listCheckbox());
    if (route === 'ordinary') {
      await chooseSelectOption(user, COPY.sourceLabel, COPY.sourceOriginals);
    }
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));

    const expected = {
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      format: 'webp',
      longEdgePreset: '2048',
      quality: 70,
      background: 'black',
      namingPattern: 'sku',
      sourceChoice: route === 'ordinary' ? 'originals' : 'edited',
      includeExportListCsv: true,
    };
    expect(readRememberedBatchExportSettings()).toStrictEqual(expected);
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ settings: expected }));
  });

  it('saves cleared Look choices against the latest remembered non-carry settings', async () => {
    writeRememberedBatchExportSettings({ ...ordinaryLookExportPreferences, customSuffix: 'listing' });
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<ProjectBatchExportReviewDialog
      {...reviewScope} documents={docs} initialSettings={lookBatchExportSettings(false)} lookName="Catalogue Look"
      onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
    />, { wrapper: TooltipPrimitive.Provider });

    await user.clear(screen.getByLabelText(COPY.suffixLabel));
    await user.click(listCheckbox());
    await user.click(formatCard(COPY.formats.png));
    await chooseSelectOption(user, COPY.longEdgeLabel, COPY.longEdgePresets['1600']);
    const { includeExportListCsv: _csv, ...otherPreferences } = ordinaryLookExportPreferences;
    const latest = { ...otherPreferences, format: 'webp', longEdgePreset: 'custom', quality: 75 } as const;
    writeRememberedBatchExportSettings({ ...latest, customSuffix: 'listing', includeExportListCsv: true });
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));

    expect(readRememberedBatchExportSettings()).toStrictEqual(latest);
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', longEdgePreset: '1600', namingPattern: 'sku' },
    }));
  });

  it('does not write preferences or confirm while inspecting and cancelling a Look export', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    const storage = window.localStorage;
    const setItem = vi.fn(storage.setItem.bind(storage));
    vi.stubGlobal('localStorage', { getItem: storage.getItem.bind(storage), setItem });
    render(<ProjectBatchExportReviewDialog
      {...reviewScope} documents={docs} initialSettings={lookBatchExportSettings(false)} lookName="Catalogue Look"
      onCancel={onCancel} onConfirm={onConfirm} open projectName="Catalogue"
    />, { wrapper: TooltipPrimitive.Provider });
    await user.click(listCheckbox());
    await user.click(screen.getByRole('button', { name: COPY.cancel }));

    expect(onCancel).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });

  it('still confirms the full Look draft when remembering is refused', async () => {
    writeRememberedBatchExportSettings(ordinaryLookExportPreferences);
    const initialSettings = lookBatchExportSettings(true);
    const onConfirm = vi.fn();
    const storage = window.localStorage;
    const setItem = vi.fn(() => {
      throw new DOMException('Storage refused', 'QuotaExceededError');
    });
    vi.stubGlobal('localStorage', { getItem: storage.getItem.bind(storage), setItem });
    render(<ProjectBatchExportReviewDialog
      {...reviewScope} documents={docs} initialSettings={initialSettings} lookName="Transparent Catalogue"
      onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
    />, { wrapper: TooltipPrimitive.Provider });
    await userEvent.setup().click(screen.getByRole('button', { name: COPY.confirm(2) }));

    expect(setItem).toHaveBeenCalledOnce();
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ documents: docs, settings: initialSettings }));
    expect(readRememberedBatchExportSettings()).toStrictEqual(ordinaryLookExportPreferences);
  });

  it('counts a photo the person already fixed as settled, so the line agrees with the status band', () => {
    const manualEdit = { ...docs[1]!, versions: [{ id: 'b-orig', tileDocumentId: 'tile-b-orig', savedAt: 1, estimatedBytes: 10, revisionAtSave: 1 }] };
    const allDocs = [docs[0]!, manualEdit];
    const props = {
      documents: allDocs, scope: PROJECT_COPY.photoScopes.all, onCancel: vi.fn(), onConfirm: vi.fn(), open: true, projectName: 'Catalogue',
      lookStates: new Map([['a', 'kept' as const], ['b', 'needs-check' as const]]), scopeOptions: [{ id: 'all', documents: allDocs }] as const,
    };
    const { rerender } = render(<ProjectBatchExportReviewDialog {...props} />, { wrapper: TooltipPrimitive.Provider });
    expect(screen.getByText(COPY.scopeAppearance(1, 1))).toBeTruthy();
    rerender(<ProjectBatchExportReviewDialog {...props} fixedPhotoIds={new Set(['b'])} />);
    expect(screen.queryByText(COPY.scopeAppearance(1, 1))).toBeNull();
    expect(screen.getByText(COPY.scopeAppearance(1, 0))).toBeTruthy();
  });

  it('offers Photos to include scope choices at project scope and passes the chosen subset to onConfirm', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const third: LibraryDocumentRef = { ...docs[0]!, id: 'c', title: 'locker-3.png' };
    const kept = { ...docs[0]!, originalHandle };
    const manualEdit = {
      ...docs[1]!,
      versions: [{ id: 'b-orig', tileDocumentId: 'tile-b-orig', savedAt: 1, estimatedBytes: 10, revisionAtSave: 1 }],
    };
    const allDocs = [kept, manualEdit, third];
    const editedKept = [kept, manualEdit];
    const scopeNames = PROJECT_COPY.photoScopes;
    const selectedDocs = [manualEdit, third];

    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={allDocs}
          scope={scopeNames.all}
          lookStates={new Map([['a', 'kept'], ['b', 'needs-check'], ['c', 'ready']])}
          onCancel={vi.fn()}
          onConfirm={onConfirm}
          open={true}
          projectName="Catalogue"
          scopeOptions={[
            { id: 'all', documents: allDocs },
            { id: 'edited-kept', documents: editedKept },
            { id: 'selected', documents: selectedDocs },
          ]}
        />
      </TooltipPrimitive.Provider>,
    );

    expect(screen.getByRole('dialog', { name: COPY.projectTitle })).toBeTruthy();
    const scopeSelect = screen.getByRole('combobox', { name: COPY.scopeLabel });
    expect(scopeSelect.textContent).toContain(COPY.scopeOption(scopeNames['edited-kept'], 2));
    // The suggested scope holds a photo that still needs the person: the sheet says so and the button keeps its count.
    expect(screen.getByText(GAP.unfinished(1))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      documents: editedKept,
      scope: scopeNames['edited-kept'],
      names: planConfiguredBatchExportNames(editedKept, 'Catalogue', DEFAULT_BATCH_EXPORT_SETTINGS),
      settings: expect.objectContaining({ sourceChoice: 'edited' }),
    }));
    onConfirm.mockClear();

    await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(scopeNames.all, 3));
    expect(screen.getByRole('button', { name: COPY.zip(3) })).toBeTruthy();
    expect(screen.getByText(GAP.unfinished(2))).toBeTruthy();
    expect(screen.getByRole('button', { name: GAP.leaveOut(2) })).toBeTruthy();
    await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(COPY.withLook, 1));
    expect(scopeSelect.textContent).toContain(COPY.scopeOption(COPY.withLook, 1));
    expect(onConfirm).not.toHaveBeenCalled();
    // Every photo in it is kept, so the one summary line says the count and what stays behind.
    expect(screen.queryByText(COPY.scopeAppearance(1, 0))).toBeNull();
    expect(screen.getByText('1 photo · 2 left out: 1 still needs you, 1 ready but not kept')).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: COPY.sourceLabel })).toBeNull();
    await user.click(screen.getByRole('button', { name: COPY.confirm(1) }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      scope: scopeNames.kept,
      documents: [kept],
      names: [expect.objectContaining({ id: kept.id, fileName: 'shoe-front.jpg' })],
      settings: expect.objectContaining({ sourceChoice: 'edited' }),
    }));
    onConfirm.mockClear();

    await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(scopeNames.selected, 2));
    expect(screen.queryByRole('combobox', { name: COPY.sourceLabel })).toBeNull();
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(screen.getByText(COPY.scopeAppearance(0, 1))).toBeTruthy();
    expect(onConfirm).toHaveBeenCalledWith({
      scope: scopeNames.selected,
      settings: expect.objectContaining({ format: 'jpeg' }),
      destination: { kind: 'downloads' },
      names: expect.any(Array),
      documents: selectedDocs,
      leftOut: '1 left out',
    });
  });

  it.each(['menu', 'shortcut', 'no shown kept photos'] as const)('limits Kept to the project filter (%s)', async route => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const scopes = PROJECT_COPY.photoScopes;
    const [kept, raw] = [docs[0]!, docs[1]!];
    const hiddenKept = { ...kept, id: 'c', title: 'hidden.jpg' };
    const shown = route === 'no shown kept photos' ? [raw] : [kept, raw];
    const photos = [kept, raw, hiddenKept];
    render(
      <ProjectBatchExportReviewDialog
        documents={photos}
        scope={scopes.all}
        lookStates={new Map([['a', 'kept'], ['c', 'kept']])}
        scopeOptions={[
          { id: 'shown', documents: shown, label: PROJECT_COPY.shownPicks },
          { id: 'all', documents: photos },
          { id: 'edited-kept', documents: [kept, hiddenKept] },
        ]}
        onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
      />,
      { wrapper: TooltipPrimitive.Provider },
    );

    const scopeSelect = screen.getByRole('combobox', { name: COPY.scopeLabel });
    expect(scopeSelect.textContent).toBe(COPY.scopeOption(PROJECT_COPY.shownPicks, shown.length));
    const keptOption = new RegExp(`^${COPY.withLook} `);
    if (route === 'no shown kept photos') {
      await user.click(scopeSelect);
      expect(screen.queryByRole('option', { name: keptOption })).toBeNull();
      return;
    }
    expect(screen.getByText(GAP.unfinished(1))).toBeTruthy();
    if (route === 'menu') {
      await user.click(scopeSelect);
      await user.click(await screen.findByRole('option', { name: keptOption }));
    } else {
      const shortcut = screen.getByRole('button', { name: GAP.leaveOut(1) });
      shortcut.focus();
      await user.keyboard('{Enter}');
      // The pressed button is gone with its line; focus lands on the count that rose, not on the page.
      expect(gapLine('unfinished')).toBeNull();
      expect(document.activeElement).toBe(within(gapLine('not-in-export')!).getByRole('button', { name: GAP.show }));
    }
    expect(onConfirm).not.toHaveBeenCalled();
    await user.click(document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!);
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      scope: scopes.kept,
      documents: [kept],
      keptOnly: true,
      names: planConfiguredBatchExportNames([kept], 'Catalogue', DEFAULT_BATCH_EXPORT_SETTINGS),
    }));
    expect(scopeSelect.textContent).toBe(COPY.scopeOption(COPY.withLook, 1));
  });

  it('keeps a chosen kept-only scope empty if the last kept look is undone', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const scopes = PROJECT_COPY.photoScopes;
    const settings = {
      ...reviewScope,
      documents: docs,
      onCancel: vi.fn(),
      onConfirm,
      open: true,
      projectName: 'Catalogue',
      scopeOptions: [{ id: 'all', documents: docs }, { id: 'edited-kept', documents: [docs[0]!] }] as const,
    };
    const { rerender } = render(<ProjectBatchExportReviewDialog {...settings} lookStates={new Map([['a', 'kept']])} />,
      { wrapper: TooltipPrimitive.Provider });

    await user.click(screen.getByRole('button', { name: GAP.leaveOut(1) }));
    rerender(<ProjectBatchExportReviewDialog {...settings} />);
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: COPY.confirm(0) });
    expect(confirm.disabled).toBe(true);
    await user.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
    await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(scopes['edited-kept'], 1));
    await user.click(screen.getByRole('button', { name: COPY.confirm(1) }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ documents: [docs[0]] }));
  });

  it.each([false, true])('rechecks a pending kept-only folder export when the ledger settles (one undone: %s)', async undone => {
    const user = userEvent.setup();
    const photos = [...docs, { ...docs[0]!, id: 'c' }, { ...docs[0]!, id: 'd' }];
    const directory = { name: 'Destination' };
    let finishPicking: (value: typeof directory) => void;
    vi.stubGlobal('showDirectoryPicker', () => new Promise(resolve => { finishPicking = resolve; }));
    const onConfirm = vi.fn();
    const settings = {
      ...reviewScope,
      documents: photos,
      onCancel: vi.fn(),
      onConfirm,
      open: true,
      projectName: 'Catalogue',
      scopeOptions: [{ id: 'all', documents: photos }, { id: 'edited-kept', documents: photos.slice(0, 3) }] as const,
    };
    const keptStates = new Map([['a', 'kept'], ['b', 'kept'], ['c', 'kept']] as const);
    const { rerender } = render(
      <ProjectBatchExportReviewDialog {...settings} lookStates={keptStates} />,
      { wrapper: TooltipPrimitive.Provider },
    );

    await user.click(screen.getByRole('button', { name: GAP.leaveOut(1) }));
    await chooseSelectOption(user, COPY.whereLabel, COPY.whereOptions.folder);
    await user.click(screen.getByRole('button', { name: COPY.saveToFolder(3) }));
    const refreshed = new Map(keptStates);
    if (undone) refreshed.delete('c');
    rerender(<ProjectBatchExportReviewDialog {...settings} lookStates={refreshed} />);
    finishPicking!(directory);
    if (!undone) {
      await waitFor(() => expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        documents: photos.slice(0, 3),
        destination: { kind: 'folder', directory },
      })));
      return;
    }
    // The person chose Folder, so the narrowed export stays on Folder.
    const confirm = await screen.findByRole<HTMLButtonElement>('button', { name: COPY.saveToFolder(2) });
    await waitFor(() => expect(confirm.disabled).toBe(false));
    expect(screen.getByRole('alert').textContent).toBe(COPY.keptScopeChanged);
    expect(onConfirm).not.toHaveBeenCalled();
    await user.click(confirm);
    finishPicking!(directory);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      documents: photos.slice(0, 2), destination: { kind: 'folder', directory },
    })));
  });

  it('rechecks which remaining photos are still kept when resuming a kept-only export', async () => {
    const photos = [{ ...docs[0]!, originalHandle }, docs[1]!];
    const names = planConfiguredBatchExportNames(photos, 'Catalogue', DEFAULT_BATCH_EXPORT_SETTINGS);
    const onConfirm = vi.fn();
    render(<ProjectBatchExportReviewDialog
      documents={photos}
      keptOnly
      lookStates={new Map([['a', 'kept']])}
      resume={{ destination: 'zip', settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, sourceChoice: 'originals' }, names }}
      scope={PROJECT_COPY.retryScope}
      onCancel={vi.fn()}
      onConfirm={onConfirm}
      open
      projectName="Catalogue"
    />, { wrapper: TooltipPrimitive.Provider });

    await userEvent.setup().click(screen.getByRole('button', { name: COPY.zip(1) }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      documents: [photos[0]],
      keptOnly: true,
      names: names.slice(0, 1),
      settings: expect.objectContaining({ sourceChoice: 'edited' }),
    }));
  });
  describe('what the export says it remembers and leaves out', () => {
    const photo = (id: string): LibraryDocumentRef => ({ ...docs[0]!, id, title: `${id}.png` });
    const six = ['k1', 'k2', 'k3', 'n1', 'n2', 'n3'].map(photo);
    const states = new Map<string, 'kept' | 'needs-check' | 'ready'>([
      ['k1', 'kept'], ['k2', 'kept'], ['k3', 'kept'], ['n1', 'needs-check'], ['n2', 'needs-check'], ['n3', 'needs-check'],
    ]);
    const shell = { onCancel: vi.fn(), onConfirm: vi.fn(), open: true, projectName: 'Catalogue' } as const;

    it('names the photos a kept-only export leaves out instead of "0 still need a check"', async () => {
      const onConfirm = vi.fn();
      render(<ProjectBatchExportReviewDialog {...reviewScope} {...shell} onConfirm={onConfirm} documents={six}
        keptOnly lookStates={states} lookStatus="ready" />, { wrapper: TooltipPrimitive.Provider });
      const user = userEvent.setup();
      expect(gapLine('not-in-export')!.textContent).toContain('3 left out: still need you');
      await user.click(screen.getByRole('button', { name: GAP.show }));
      expect(within(screen.getByRole('group', { name: 'Need you · 3' })).getAllByRole('listitem').map(item => item.textContent))
        .toEqual(['n1.png', 'n2.png', 'n3.png']);
      expect(document.body.textContent).not.toContain('0 still need a check');
      await user.click(screen.getByRole('button', { name: COPY.zip(3) }));
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        documents: six.slice(0, 3), keptOnly: true,
      }));
    });

    it('counts ready-but-not-kept photos separately and reads the project universe for a Look', async () => {
      const ready = new Map(states);
      ready.set('n3', 'ready');
      render(<ProjectBatchExportReviewDialog {...reviewScope} {...shell} documents={six.slice(0, 3)}
        namingUniverse={six} lookName="White Catalogue" lookStates={ready} lookStatus="ready" />,
      { wrapper: TooltipPrimitive.Provider });
      expect(gapLine('not-in-export')!.textContent).toContain('3 left out: 2 still need you, 1 ready but not kept');
      await userEvent.setup().click(screen.getByRole('button', { name: GAP.show }));
      expect(within(gapLine('not-in-export')!).getAllByRole('group').map(group => group.textContent))
        .toEqual(['Need you · 2n1.pngn2.png', 'Ready, not kept · 1n3.png']);
    });

    it('names a ready photo by its state, never as held and never as ready to keep', async () => {
      const ready = new Map(states);
      ready.set('n3', 'ready');
      render(<ProjectBatchExportReviewDialog {...reviewScope} {...shell} documents={six.slice(0, 3)}
        namingUniverse={six} lookName="White Catalogue" lookStates={ready} lookStatus="ready" />,
      { wrapper: TooltipPrimitive.Provider });
      await userEvent.setup().click(screen.getByRole('button', { name: GAP.show }));
      const text = gapLine('not-in-export')!.textContent ?? '';
      expect(text).toContain('Ready, not kept · 1');
      expect(text).not.toContain('held');
      expect(text).not.toContain('ready to keep');
    });

    it('keeps the loading copy while the look status loads', () => {
      render(<ProjectBatchExportReviewDialog {...reviewScope} {...shell} documents={six}
        scopeOptions={[{ id: 'all', documents: six }, { id: 'edited-kept', documents: six.slice(0, 3) }]}
        lookStates={states} lookStatus="loading" />, { wrapper: TooltipPrimitive.Provider });
      expect(document.body.textContent).toContain(COPY.lookStatus.loading);
      // Until the look states are known the sheet claims nothing about which photos stay behind.
      expect(document.querySelector('[data-batch-export-gap]')).toBeNull();
    });
  });

  describe('unfinished photos in the export, and the choice to leave them out', () => {
    const photo = (id: string): LibraryDocumentRef => ({ ...docs[0]!, id, title: `${id}.png` });
    // Four kept, one of each unfinished state, and one the person fixed by hand: so the Kept scope is not "the rest".
    const eight = ['k1', 'n1', 'k2', 'r1', 'k3', 'p1', 'k4', 'f1'].map(photo);
    const states = new Map<string, 'kept' | 'needs-check' | 'ready'>([
      ['k1', 'kept'], ['k2', 'kept'], ['k3', 'kept'], ['k4', 'kept'], ['n1', 'needs-check'], ['r1', 'ready'],
    ]);
    const rest = eight.filter(entry => !['n1', 'r1', 'p1'].includes(entry.id));
    const settings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'project-seq' as const, includeExportAuditCsv: true as const };
    const scopes = PROJECT_COPY.photoScopes;
    const confirm = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!;
    const retired = ['will export unchanged', 'Export Only the', 'held, not included', 'with the kept look.'];
    function openEight() {
      const onConfirm = vi.fn();
      render(<ProjectBatchExportReviewDialog documents={eight} scope={scopes.all} lookStates={states} lookStatus="ready"
        fixedPhotoIds={new Set(['f1'])} initialSettings={settings}
        scopeOptions={[{ id: 'all', documents: eight }, { id: 'selected', documents: [eight[0]!, eight[1]!] }]}
        onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue" />, { wrapper: TooltipPrimitive.Provider });
      return onConfirm;
    }

    it('keeps the count and the place on the button while three photos are unfinished, and exports every photo as before', async () => {
      const user = userEvent.setup();
      const onConfirm = openEight();
      expect(screen.getByText(GAP.unfinished(3))).toBeTruthy();
      expect(gapLine('not-in-export')!.textContent).toBe('8 photos · every photo in this project');
      expect(confirm().textContent).toBe(COPY.zip(8));
      await user.click(within(gapLine('unfinished')!).getByRole('button', { name: GAP.show }));
      expect(within(gapLine('unfinished')!).getAllByRole('listitem').map(item => item.textContent)).toEqual(['n1.png', 'r1.png', 'p1.png']);
      for (const sentence of retired) expect(document.body.textContent).not.toContain(sentence);
      await user.click(confirm());
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        documents: eight, scope: scopes.all, destination: { kind: 'zip' },
        names: planConfiguredBatchExportNames(eight, 'Catalogue', settings),
        auditContext: expect.objectContaining({ selectedIds: new Set(eight.map(entry => entry.id)) }),
      }));
    });

    it('Leave Those 3 Out exports without exactly those photos: names renumbered, audit agreeing, count lowered', async () => {
      const user = userEvent.setup();
      const onConfirm = openEight();
      await user.click(screen.getByRole('button', { name: GAP.leaveOut(3) }));
      expect(gapLine('unfinished')).toBeNull();
      expect(confirm().textContent).toBe(COPY.zip(5));
      // The scope keeps its name; the photos left out are counted, and named, as outside this export.
      expect(screen.getByRole('combobox', { name: COPY.scopeLabel }).textContent).toContain(COPY.scopeOption(scopes.all, 8));
      expect(gapLine('not-in-export')!.textContent).toContain('5 photos · 3 left out: 1 still needs you, 1 ready but not kept, 1 no look');
      await user.click(within(gapLine('not-in-export')!).getByRole('button', { name: GAP.show }));
      expect(within(gapLine('not-in-export')!).getAllByRole('group').map(group => group.textContent))
        .toEqual(['Need you · 1n1.png', 'Ready, not kept · 1r1.png', 'No look · 1p1.png']);
      for (const sentence of retired) expect(document.body.textContent).not.toContain(sentence);
      await user.click(confirm());
      expect(onConfirm).toHaveBeenCalledOnce();
      const review = onConfirm.mock.calls[0]![0];
      expect(review.documents).toEqual(rest);
      expect(review).not.toHaveProperty('keptOnly');
      expect(review.names).toEqual(planConfiguredBatchExportNames(rest, 'Catalogue', settings));
      expect(review.names.map((entry: { fileName: string }) => /(\d+)\.[a-z]+$/u.exec(entry.fileName)?.[1])).toEqual(['001', '002', '003', '004', '005']);
      expect(review.auditContext.selectedIds).toEqual(new Set(rest.map(entry => entry.id)));
    });

    it('forgets the photos left out as soon as the scope changes', async () => {
      const user = userEvent.setup();
      const onConfirm = openEight();
      await user.click(screen.getByRole('button', { name: GAP.leaveOut(3) }));
      await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(scopes.selected, 2));
      // n1 was left out of All; the selection still holds it.
      expect(screen.getByText(GAP.unfinished(1))).toBeTruthy();
      await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeOption(scopes.all, 8));
      expect(screen.getByText(GAP.unfinished(3))).toBeTruthy();
      expect(gapLine('not-in-export')!.textContent).toBe('8 photos · every photo in this project');
      expect(confirm().textContent).toBe(COPY.zip(8));
      await user.click(confirm());
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ documents: eight }));
    });

    it('counts a photo retouched by hand as finished: never "No look", and Leave Those N Out keeps it', async () => {
      const user = userEvent.setup();
      // p1 has no look of any run but was retouched by hand, so it has an earlier version.
      const edited = eight.map(entry => entry.id === 'p1' ? { ...entry, versions: [{ id: 'v1' }] } as unknown as LibraryDocumentRef : entry);
      const onConfirm = vi.fn();
      render(<ProjectBatchExportReviewDialog documents={edited} scope={scopes.all} lookStates={states} lookStatus="ready"
        fixedPhotoIds={new Set(['f1'])} initialSettings={settings} scopeOptions={[{ id: 'all', documents: edited }]}
        onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue" />, { wrapper: TooltipPrimitive.Provider });
      expect(screen.getByText(GAP.unfinished(2))).toBeTruthy();
      await user.click(within(gapLine('unfinished')!).getByRole('button', { name: GAP.show }));
      expect(within(gapLine('unfinished')!).getAllByRole('listitem').map(item => item.textContent)).toEqual(['n1.png', 'r1.png']);
      await user.click(screen.getByRole('button', { name: GAP.leaveOut(2) }));
      await user.click(within(gapLine('not-in-export')!).getByRole('button', { name: GAP.show }));
      expect(document.body.textContent).not.toContain('No look');
      await user.click(confirm());
      expect(onConfirm.mock.calls[0]![0].documents.map((entry: LibraryDocumentRef) => entry.id)).toEqual(['k1', 'k2', 'k3', 'p1', 'k4', 'f1']);
    });

    it('calls no photo unfinished when the export reads linked originals, which carry no look at all', async () => {
      const user = userEvent.setup();
      const pair = [{ ...docs[0]!, originalHandle }, docs[1]!];
      render(<ProjectBatchExportReviewDialog documents={pair} scope={scopes.all} lookStates={new Map([['a', 'kept']])} lookStatus="ready"
        scopeOptions={[{ id: 'all', documents: pair }]}
        onCancel={vi.fn()} onConfirm={vi.fn()} open projectName="Catalogue" />, { wrapper: TooltipPrimitive.Provider });
      expect(screen.getByText(GAP.unfinished(1))).toBeTruthy();
      expect(confirm().textContent).toBe(COPY.confirm(2));
      await chooseSelectOption(user, COPY.sourceLabel, COPY.sourceOriginals);
      expect(gapLine('unfinished')).toBeNull();
      expect(confirm().textContent).toBe(COPY.confirm(2));
    });
  });

  it('shows the shared AI mark switch once with the count of marked photos (snapshots and linked files), and remembers off from Export', async () => {
    const user = userEvent.setup();
    vi.spyOn(projectDocuments, 'projectDocumentsAiMade').mockResolvedValue(new Map([['tile-a', 'part']]));
    const markedPng = embedPngExportMetadata(
      encodeRgba8PngFastBytes({ width: 2, height: 1, data: new Uint8Array(8).fill(200) }),
      fileMetadata(undefined, 'part'),
    );
    const linkedFile = Object.assign(
      new File([markedPng as BlobPart], 'linked.png', { type: 'image/png' }),
      { arrayBuffer: async () => markedPng.slice().buffer },
    );
    vi.spyOn(linkedSource, 'readLinkedFile').mockResolvedValue({
      ok: true,
      file: linkedFile,
    });
    const mixedDocs: LibraryDocumentRef[] = [
      docs[0]!,
      { ...docs[1]!, source: { kind: 'handle', handle: {} as FileSystemFileHandle } },
    ];
    chooseAiMark(false);
    try {
      render(
        <ProjectBatchExportReviewDialog
          documents={mixedDocs} lookStates={new Map()} onCancel={vi.fn()} onConfirm={vi.fn()}
          open projectName="Catalogue" scope={PROJECT_COPY.photoScopes.all}
        />,
        { wrapper: TooltipPrimitive.Provider },
      );
      const toggle = await screen.findByRole('switch', { name: /Says in the file that a part was made with AI · 2 photos/ });
      expect((toggle as HTMLInputElement).checked).toBe(false);
      await user.click(toggle);
      expect(aiMarkChoice.getState().on).toBe(true);
    } finally {
      chooseAiMark(true);
    }
  });

  it('toggles square enlargement with focus retention, second-size coverage, unknown-size escape hatch, and remembers only on confirm', async () => {
    const user = userEvent.setup();
    const smallDocs: LibraryDocumentRef[] = [
      { ...docs[0]!, id: 'mug', title: 'mug.png', width: 676, height: 676, originalHandle },
      { ...docs[1]!, id: 'shoe', title: 'shoe.png', width: 1358, height: 1358, originalHandle },
    ];
    const square2000 = { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: 'square' as const, customLongEdgePx: 2000 };
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ProjectBatchExportReviewDialog
        documents={smallDocs} initialSettings={square2000} lookStates={new Map()}
        onCancel={onCancel} onConfirm={onConfirm} open projectName="Catalogue" scope={PROJECT_COPY.photoScopes.selected}
      />,
      { wrapper: TooltipPrimitive.Provider },
    );

    const row = () => document.querySelector<HTMLElement>('[data-batch-export-enlarge-square="true"]');
    expect(row()).not.toBeNull();
    expect(sizeHelp()?.textContent).toContain('never enlarged');
    const button = within(row()!).getByRole('button', { name: COPY.enlargeSquare.enlarge(2) });
    await user.click(button);
    expect(document.activeElement).toBe(button);
    expect(button.textContent).toBe(COPY.enlargeSquare.keepSize(2));
    expect(row()!.textContent).toContain('soft');
    expect(sizeHelp()?.textContent).not.toContain('never enlarged');

    // Switching to linked originals (unknown sizes) keeps the turn-off row while on, and hides it once turned off.
    await chooseSelectOption(user, COPY.sourceLabel, COPY.sourceOriginals);
    expect(row()!.textContent).toContain(COPY.enlargeSquare.onUnknown);
    await user.click(within(row()!).getByRole('button', { name: COPY.enlargeSquare.keepSize(0) }));
    expect(row()).toBeNull();

    // Cancel does not remember enlargeToSquare.
    await chooseSelectOption(user, COPY.sourceLabel, COPY.sourceEdited);
    await user.click(within(row()!).getByRole('button', { name: COPY.enlargeSquare.enlarge(2) }));
    await user.click(screen.getByRole('button', { name: COPY.cancel }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(readRememberedBatchExportSettings().enlargeToSquare).toBeUndefined();

    // Small first square (600) hides the row until a larger second square (1000 -> 1 smaller, 2000 -> 2 smaller + soft) is added.
    cleanup();
    render(
      <ProjectBatchExportReviewDialog
        documents={smallDocs} initialSettings={{ ...square2000, customLongEdgePx: 600 }} lookStates={new Map()}
        onCancel={onCancel} onConfirm={onConfirm} open projectName="Catalogue" scope={PROJECT_COPY.photoScopes.selected}
      />,
      { wrapper: TooltipPrimitive.Provider },
    );
    expect(row()).toBeNull();
    await user.click(screen.getByRole('button', { name: COPY.secondSize.add }));
    const secondInput = screen.getByLabelText(COPY.secondSize.square);
    fireEvent.change(secondInput, { target: { value: '1000' } });
    fireEvent.blur(secondInput);
    expect(within(row()!).getByRole('button', { name: COPY.enlargeSquare.enlarge(1) })).toBeTruthy();
    fireEvent.change(secondInput, { target: { value: '2000' } });
    fireEvent.blur(secondInput);
    await user.click(within(row()!).getByRole('button', { name: COPY.enlargeSquare.enlarge(2) }));
    expect(row()!.textContent).toContain('soft');
    await user.click(screen.getByRole('button', { name: COPY.secondSize.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0]![0].settings.enlargeToSquare).toBe(true);
    expect(readRememberedBatchExportSettings().enlargeToSquare).toBe(true);
  });
});
