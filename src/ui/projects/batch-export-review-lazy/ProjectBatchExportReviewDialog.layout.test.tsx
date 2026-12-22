// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

const photos: LibraryDocumentRef[] = Array.from({ length: 30 }, (_, index) => ({
  id: `photo-${index}`, title: `photo-${index}.png`, width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

function show(lookStates: Map<string, 'kept' | 'needs-check' | 'ready'> = new Map()) {
  return render(
    <ProjectBatchExportReviewDialog
      documents={photos}
      scope="All photos"
      lookStates={lookStates}
      lookStatus="ready"
      hasLookReview={false}
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
      open
      projectName="Catalogue"
      scopeOptions={[{ id: 'all', documents: photos }]}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('project export dialog layout', () => {
  it('summarises the collapsed Also write options and updates as they are switched on', async () => {
    show();
    const disclosure = document.querySelector('[data-batch-export-also-write]')!;
    const toggle = disclosure.querySelector('button')!;
    const summary = () => disclosure.querySelector('[data-batch-export-also-write-summary]')!.textContent;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)!.className).toContain('hidden');
    expect(summary()).toBe('Nothing extra');
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: name => name.startsWith(COPY.includeExportListLabel) }));
    expect(summary()).toBe('List (CSV)');
    await user.click(screen.getByRole('checkbox', { name: COPY.includeExportAuditLabel }));
    expect(summary()).toBe('List (CSV) and audit (CSV)');
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)!.className).not.toContain('hidden');
  });

  it('gives the naming Select a full-width row, with the preview on the row below, and short option names', () => {
    show();
    const select = screen.getByRole('combobox', { name: COPY.namingLabel });
    const row = select.closest('div.grid.grid-cols-1')!;
    expect(row.className).not.toContain('sm:grid-cols-2');
    expect(row.querySelector('[data-batch-export-preview]')).not.toBeNull();
    for (const label of Object.values(COPY.namingPatterns)) expect(label).not.toContain('—');
    expect(Object.values(COPY.namingPatterns)).toEqual(['Photo name', 'SKU', 'Project + number', 'Photo name + number', 'Prefix + photo name', 'Prefix + number', 'Custom…']);
  });

  it('says in one always-visible line that location and camera details are removed, right under Save to', () => {
    show();
    const line = document.querySelector<HTMLElement>('[data-batch-export-privacy]')!;
    expect(line.textContent).toBe('Location and camera details are always removed from exported photos.');
    expect(line.className).toContain('text-[11px]');
    expect(line.previousElementSibling).toBe(document.querySelector('[data-batch-export-where]'));
    expect(COPY.fileMetadata.help).toBe('Written into every JPEG and PNG.');
  });

  it('puts the folder-conflict choice in the collapsed options and names it in the summary', () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn());
    show();
    const disclosure = document.querySelector('[data-batch-export-also-write]')!;
    expect(disclosure.querySelector('[data-batch-export-conflict]')).not.toBeNull();
    expect(disclosure.querySelector('[data-batch-export-also-write-summary]')!.textContent).toBe('If a file is already there: keep both');
    expect(disclosure.querySelector('button')!.textContent).toContain(COPY.groups.moreOptions);
    expect(COPY.moreOptionsSummary('Keep both', true, false)).toBe('If a file is already there: keep both · List (CSV)');
  });

  it('shows the kept-look line only when it adds to the summary under the scope', () => {
    const { unmount } = show();
    expect(document.querySelector('[data-batch-export-appearance]')!.textContent).not.toContain('kept look');
    unmount();
    show(new Map(photos.map(photo => [photo.id, 'kept'] as const)));
    expect(document.querySelector('[data-batch-export-appearance]')!.textContent).not.toContain('kept look');
    expect(document.querySelector('[data-batch-export-gap-line="not-in-export"]')!.textContent).toBe('30 photos · every photo in this project');
  });

  it('ends in a quiet Cancel and one primary export action only, with Save to and Save as Preset… in the body', () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn());
    show();
    const footer = document.querySelector('[data-batch-export-confirm]')!.parentElement!.parentElement!;
    const buttons = [...footer.querySelectorAll('button')];
    expect(buttons.map(button => button.getAttribute('role') ?? button.textContent)).toEqual([
      COPY.cancel, COPY.zip(30),
    ]);
    expect(footer.querySelector('[data-batch-export-save-preset]')).toBeNull();
    expect(footer.firstElementChild?.getAttribute('aria-hidden')).toBeNull();
    expect(footer.querySelector('[role="combobox"]')).toBeNull();
    const primary = screen.getByRole('button', { name: COPY.zip(30) });
    expect(primary.className).toContain('bg-action');
    expect(screen.getByRole('combobox', { name: COPY.whereLabel }).textContent).toContain(COPY.whereOptions.zip);
    expect(COPY.whereOptions.zip).toBe('One ZIP file in Downloads');
    expect(screen.queryByRole('button', { name: COPY.saveToFolder(30) })).toBeNull();
    expect(footer.querySelectorAll('button.bg-action').length).toBe(1);
  });

  it('hints at the clipped scroll edge', () => {
    show();
    expect(document.querySelector('[data-dialog-scroll-hint="true"]')?.className).toContain('dialog-scroll-hint');
  });
});
