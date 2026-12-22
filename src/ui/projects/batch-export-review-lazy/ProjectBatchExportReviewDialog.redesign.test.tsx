// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { GHOST } from '@/ui/projects/projectButtonStyles';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { EXPORT_LAYOUT_COPY, ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

const photos: LibraryDocumentRef[] = Array.from({ length: 30 }, (_, index) => ({
  id: `photo-${index}`, title: `photo-${index}.png`, width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

function show() {
  return render(
    <ProjectBatchExportReviewDialog
      documents={photos} scope="All photos" lookStates={new Map()} lookStatus="ready" hasLookReview={false}
      onCancel={vi.fn()} onConfirm={vi.fn()} open projectName="Catalogue" scopeOptions={[{ id: 'all', documents: photos }]}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Export Photos dialog language', () => {
  it('keeps the intro as the description, shows the photos in scope and offers formats as cards', () => {
    show();
    const dialog = screen.getByRole('dialog', { name: COPY.projectTitle, description: COPY.description });
    expect(document.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    const strip = within(dialog).getByRole('list', { name: EXPORT_LAYOUT_COPY.previewLabel });
    const items = within(strip).getAllByRole('listitem');
    expect(items).toHaveLength(7);
    expect(items[6]!.textContent).toContain('+24');
    const formats = within(within(dialog).getByRole('radiogroup', { name: COPY.formatLabel })).getAllByRole('radio');
    expect(formats.map(card => card.textContent)).toEqual((['jpeg', 'png', 'webp'] as const)
      .map(format => COPY.formats[format] + EXPORT_LAYOUT_COPY.formatHints[format]));
    expect(formats.filter(card => card.getAttribute('aria-checked') === 'true')).toHaveLength(1);
    // Label and hint only: a file, font or globe icon says nothing true about a format. The one icon a card may
    // carry is the selection tick on the chosen card.
    for (const card of formats) {
      expect(card.querySelectorAll('svg')).toHaveLength(card.getAttribute('aria-checked') === 'true' ? 1 : 0);
      expect(card.querySelector('svg')?.getAttribute('class') ?? 'lucide-check').toMatch(/lucide-check/);
    }
  });

  it('moves the size helpers under Details and keeps the file-size help tied to its field', () => {
    show();
    const limit = screen.getByLabelText(COPY.fileSize.label);
    const help = document.getElementById(limit.getAttribute('aria-describedby')!)!;
    expect(help.textContent).toBe(COPY.fileSize.help);
    expect(help.closest('details')).not.toBeNull();
    const details = document.querySelector('[data-batch-export-size-details]')!;
    expect(details.textContent).toContain(COPY.jpegBackgroundHelp);
  });

  it('draws no Quality field for PNG, which has none, and brings it back for a format that does', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('radio', { name: /PNG/u }));
    expect(screen.queryByText(COPY.qualityLabel)).toBeNull();
    expect(screen.queryByRole('slider', { name: COPY.qualityLabel })).toBeNull();
    expect(screen.getByRole('combobox', { name: COPY.backgroundLabel })).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: /JPEG/u }));
    expect(screen.getByRole('slider', { name: COPY.qualityLabel })).toBeTruthy();
  });

  it('collapses naming to one field with the filename preview beside it; suffix and subfolder sit under More options', () => {
    show();
    const preview = document.querySelector('[data-batch-export-preview]')!;
    const names = screen.getByRole('group', { name: COPY.groups.names });
    expect(names.contains(preview)).toBe(true);
    const more = document.querySelector('[data-batch-export-also-write]')!;
    expect(more.contains(screen.getByLabelText(COPY.suffixLabel))).toBe(true);
    expect(names.contains(screen.getByLabelText(COPY.suffixLabel))).toBe(false);
  });

  it('saves a preset from the link that ends the preset row, which opens the name field under it', async () => {
    show();
    const link = document.querySelector<HTMLButtonElement>('[data-batch-export-save-preset]')!;
    expect(link.textContent).toBe(COPY.presets.save);
    expect(link.className).not.toContain('bg-action');
    // It stands alone at the end of the row, so it is the ghost button, not a text link.
    expect(link.className).toBe(`${GHOST} ml-auto`);
    const presetRow = document.querySelector('[data-batch-export-presets]')!;
    expect(presetRow.contains(link)).toBe(true);
    // The photo strip comes first, then the Photos group, then the preset controls.
    const strip = document.querySelector('[data-batch-export-preview-strip]')!;
    const photosGroup = document.querySelector('[role="group"][aria-labelledby$="-group-photos"]')!;
    expect(strip.compareDocumentPosition(photosGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(photosGroup.compareDocumentPosition(presetRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(presetRow.querySelector('[data-batch-export-preview-strip]')).toBeNull();
    await userEvent.setup().click(link);
    expect(screen.getByRole('textbox', { name: COPY.presets.nameLabel })).toBe(document.activeElement);
  });
});
