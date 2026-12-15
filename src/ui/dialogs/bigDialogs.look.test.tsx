// @vitest-environment jsdom
// The dialog language (docs/design/dialog-language.md) for the four large dialogs: a header tile, filled
// fields instead of black wells, an empty state with an icon, and no browser-default radios.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { BrandKitsDialog } from '@/ui/hub/BrandKitsDialog';
import { BRAND_KITS_COPY as COPY } from '@/ui/hub/brandKitsCopy';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: key => data.get(key) ?? null,
    key: index => [...data.keys()][index] ?? null,
    removeItem: key => { data.delete(key); },
    setItem: (key, value) => { data.set(key, String(value)); },
  };
}

const source = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

afterEach(() => { cleanup(); });

it('Brand Kits: header tile, icon empty state, filled fields and a live swatch preview', async () => {
  render(<TooltipProvider><BrandKitsDialog onOpenChange={vi.fn()} open readLooks={async () => []} storage={memoryStorage()} /></TooltipProvider>);
  const dialog = screen.getByRole('dialog', { name: COPY.title });
  expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
  const empty = screen.getByText(COPY.empty);
  expect(empty.parentElement?.querySelector('.rounded-full.bg-accent-surface')).not.toBeNull();

  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  const swatches = await screen.findByPlaceholderText('#ffffff, #f4f3ef');
  for (const field of [swatches, screen.getByRole('combobox', { name: COPY.lookFieldLabel })]) {
    expect(field.className).toContain('bg-control-fill');
    expect(field.className).not.toContain('bg-input');
  }
  expect(screen.queryByRole('img', { name: '#112233' })).toBeNull();
  fireEvent.change(swatches, { target: { value: '#112233, #ffffff' } });
  expect(screen.getByRole('img', { name: '#112233' })).toBeTruthy();
});

it('Activity, Looks and Accounts keep the redesigned header and controls', () => {
  const jobs = source('src/ui/automation/jobs/AutomationJobsDialog.tsx');
  expect(jobs).toContain('<DialogIconTile icon={ListChecks} tone="tool" />');
  expect(jobs).toContain('bg-elevated text-primary [box-shadow:var(--shadow-dialog)]');
  expect(jobs).not.toMatch(/bg-input|bg-panel-raised/u);

  const looks = source('src/ui/projects/project-methods-lazy/ProjectMethodsDialog.tsx');
  expect(looks).toContain('icon={backInTitleBar ? undefined : SwatchBook}');
  expect(looks).not.toContain('type="radio"');

  const accounts = source('src/ui/dialogs/accounts/DesktopAccountsDialog.tsx');
  expect(accounts).toContain('icon={UserRoundCog} tone="ask"');
  expect(accounts).not.toContain('bg-input');
});
