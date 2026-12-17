// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { plannedBatchExportOutput } from './batchExportDimensions';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

/** The kit Select is a Radix popup, so read and choose its options by their words. */
async function optionLabels(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement): Promise<string[]> {
  await user.click(trigger);
  const labels = (await screen.findAllByRole('option')).map(option => option.textContent ?? '');
  await user.keyboard('{Escape}');
  return labels;
}

function photo(index: number, width: number, height: number): LibraryDocumentRef {
  return {
    id: `photo-${index}`, title: `photo-${index}.png`, width, height, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
    product: { sku: 'SKU-01', imagePosition: index + 1 },
  };
}

const photos = [photo(0, 3000, 2000), photo(1, 1200, 1800), photo(2, 800, 600)];

beforeEach(() => {
  localStorage.clear();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

function settings(nameTemplate: string, extra: Partial<BatchExportSettings> = {}): BatchExportSettings {
  return { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: '1600', ...extra, namingPattern: 'template', nameTemplate };
}

function renderDialog(initialSettings: BatchExportSettings, extra: { lookName?: string; documents?: LibraryDocumentRef[] } = {}) {
  const onConfirm = vi.fn();
  render(
    <ProjectBatchExportReviewDialog
      documents={extra.documents ?? photos} scope="Selected" lookStates={new Map()} onCancel={vi.fn()} onConfirm={onConfirm}
      open projectName="Catalogue" initialSettings={initialSettings} {...(extra.lookName ? { lookName: extra.lookName } : {})}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  return onConfirm;
}

const firstNames = () => within(document.querySelector('[data-batch-export-template-names]') as HTMLElement)
  .getAllByRole('listitem').map(item => item.textContent);
const exportButton = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!;

function expectRefused(reason: string) {
  expect(screen.getByRole('alert').textContent).toBe(reason);
  expect(exportButton().disabled).toBe(true);
  expect(exportButton().title).toBe(reason);
  expect(document.querySelector('[data-batch-export-template-names]')).toBeNull();
}

describe('look and size parts in the name pattern', () => {
  it('the Insert menu offers the look, width and height parts in words', async () => {
    const user = userEvent.setup();
    renderDialog(settings('{sku}'));
    const insert = screen.getByRole('combobox', { name: COPY.template.insertLabel });
    const tokens = COPY.template.tokens;
    const offered = await optionLabels(user, insert);
    expect(offered).toStrictEqual([COPY.template.insertPrompt, tokens.title, tokens.sku, tokens.seq, tokens.position, tokens.project, tokens.look, tokens.width, tokens.height]);
    expect(offered[7]).toBe(tokens.width);
    expect(offered[4]).toBe(tokens.position);
  });

  it('the first names show each photo’s planned size, and Export hands those names over', async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog(settings('{sku}-{width}x{height}'));
    const sizes = photos.map(({ width, height }) => plannedBatchExportOutput(width, height, settings('')));
    expect(sizes.map(({ width, height }) => `${width}x${height}`)).toStrictEqual(['1600x1067', '1067x1600', '800x600']);
    expect(firstNames()).toStrictEqual(['SKU-01-1600x1067.jpg', 'SKU-01-1067x1600.jpg', 'SKU-01-800x600.jpg']);
    await user.click(exportButton());
    const review = onConfirm.mock.calls[0]![0] as { names: { fileName: string }[] };
    expect(review.names.map(entry => entry.fileName)).toStrictEqual(['SKU-01-1600x1067.jpg', 'SKU-01-1067x1600.jpg', 'SKU-01-800x600.jpg']);
  });

  it('the look part uses the look of a look export', () => {
    renderDialog(settings('{look}-{seq:2}'), { lookName: 'Clean White' });
    expect(firstNames()).toStrictEqual(['Clean White-01.jpg', 'Clean White-02.jpg', 'Clean White-03.jpg']);
    expect(exportButton().disabled).toBe(false);
  });

  it('an unknown look or size disables Export with its reason', async () => {
    const onConfirm = renderDialog(settings('{look}-{seq}'));
    expectRefused(COPY.template.noLook);
    await userEvent.setup().click(exportButton());
    expect(onConfirm).not.toHaveBeenCalled();
    cleanup();

    renderDialog(settings('{sku}-{width}'), { documents: [...photos, photo(3, 0, 0)] });
    expectRefused(COPY.template.sizesUnknown(1));
  });
});
