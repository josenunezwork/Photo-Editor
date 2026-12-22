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
import { automationJobOutcomeLabel } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { automationJobStatCounts } from '@/ui/automation/jobs/AutomationJobsDialog';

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
  // The shared empty state's shape: a quiet spot drawing, hidden from assistive tech, no accent circle behind it.
  expect(empty.parentElement?.querySelector('[data-spot="looks"][aria-hidden="true"]')?.className).toContain('text-secondary');
  expect(empty.parentElement?.querySelector('.rounded-full')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  const swatches = await screen.findByPlaceholderText(COPY.swatchesPlaceholder);
  // With no saved look the Look list is not drawn at all; its sentence stands in (BrandKitsDialog.test.tsx pins the list's own fill).
  expect(swatches.className).toContain('bg-control-fill');
  expect(swatches.className).not.toContain('bg-input');
  expect(screen.queryByRole('button', { name: COPY.changeColor('#112233') })).toBeNull();
  fireEvent.change(swatches, { target: { value: '#112233, #ffffff' } });
  expect(screen.getByRole('button', { name: COPY.changeColor('#112233') })).toBeTruthy();
});

it('Activity, Looks and Accounts keep the redesigned header and controls', () => {
  const jobs = source('src/ui/automation/jobs/AutomationJobsDialog.tsx');
  expect(jobs).toContain('<DialogIconTile icon={Activity} tone="tool" />');
  expect(jobs).toContain('bg-elevated text-primary [box-shadow:var(--shadow-dialog)]');
  expect(jobs).not.toMatch(/bg-input|bg-panel-raised/u);
  // Job cards: counts as a stat row, notices as glyph rows instead of tinted paragraphs.
  expect(jobs).toContain('<DialogStatRow label="Photo counts" stats={batchStats} />');
  expect(jobs).toContain('<DialogChecklist facts={notices} label="Notices" />');
  expect(jobs).not.toContain('rounded border border-danger bg-danger-surface p-2');

  const looks = source('src/ui/projects/project-methods-lazy/ProjectMethodsDialog.tsx');
  expect(looks).toContain('icon={backInTitleBar ? undefined : SwatchBook}');
  expect(looks).not.toContain('type="radio"');
  // The stepper leads the step with a caption per step; Suggested is a caption word, not a pill over the photo.
  expect(looks).toContain('{TRAIL_COPY.captions[index]}');
  expect(looks).toContain('grid w-full basis-full grid-cols-4');
  expect(looks).not.toContain('absolute bottom-1 left-1 rounded-full');
  // Rows fill evenly: six samples are two rows of three.
  expect(looks).toContain('sampleGridClass(shownSampleOptions.length)');
  expect(looks).toMatch(/return 'mx-auto w-full max-w-\[624px\] grid-cols-3';/u);

  const accounts = source('src/ui/dialogs/accounts/DesktopAccountsDialog.tsx');
  expect(accounts).toContain('icon={UserCog} tone="ask"');
  expect(accounts).not.toContain('bg-input');
});

// ── Fix round 4 (orchestrator) ─────────────────────────────────────────────

it('Brand Kits: secondary buttons are filled on the elevated surface, never the white lifted fill', () => {
  render(<TooltipProvider><BrandKitsDialog onOpenChange={vi.fn()} open readLooks={async () => []} storage={memoryStorage()} /></TooltipProvider>);
  const open = screen.getByRole('button', { name: COPY.openFile });
  expect(open.className).toContain('bg-button-fill');
  expect(open.className).not.toContain('control-button-fill-on-panel');
});

it('Brand Kits: the swatch preview never joins the colours field\'s accessible name', async () => {
  render(<TooltipProvider><BrandKitsDialog onOpenChange={vi.fn()} open readLooks={async () => []} storage={memoryStorage()} /></TooltipProvider>);
  fireEvent.click(screen.getByRole('button', { name: COPY.newKit }));
  const name = COPY.swatchesLabel;
  const field = await screen.findByRole('textbox', { name });
  fireEvent.change(field, { target: { value: '#112233, #ffffff' } });
  expect(screen.getByRole('textbox', { name })).toBe(field);
  expect(screen.getByRole('button', { name: COPY.changeColor('#112233') })).toBeTruthy();
});

it('Looks: the run-scope label is written once, and the Apply step\'s stepper is not held to the narrow column', () => {
  const looks = source('src/ui/projects/project-methods-lazy/ProjectMethodsDialog.tsx');
  expect(looks).not.toContain('<RadioGroup hideLabel label={COPY.runScopeLabel}');
  expect(looks.match(/\{COPY\.runScopeLabel\}<\/p>/gu)?.length ?? 0).toBeLessThanOrEqual(1);
  expect(looks).toContain("run: '[&>*:not([data-project-method-step-header])]:mx-auto");
});

it('Activity: the stat row counts are the outcome label\'s counts', () => {
  const job = {
    status: 'succeeded', plan: { kind: 'project-batch-v1', recipeSnapshot: { steps: [{ type: 'export' }] } }, artifacts: [],
    batchSummary: { total: 48, completed: 48, processed: 45, skipped: 3, needsCheck: 1, exported: 45, nextOrdinal: 48,
      activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' },
  } as unknown as Parameters<typeof automationJobOutcomeLabel>[0];
  const label = automationJobOutcomeLabel(job);
  expect(label).toBe('Done: 45 processed, 2 skipped, 1 needs you');
  expect(automationJobStatCounts(job as never)).toEqual({ processed: 45, skipped: 2, needsCheck: 1, exported: 45 });
  const failed = { status: 'failed', plan: job.plan, batchSummary: job.batchSummary,
    artifacts: [{ kind: 'report', metrics: { processed: 7, skipped: 1, exported: 6 } }] };
  expect(automationJobStatCounts(failed as never)).toEqual({ processed: 7, skipped: 1, needsCheck: 0, exported: 6 });
  expect(source('src/ui/automation/jobs/AutomationJobsDialog.tsx')).toContain('const statCounts = automationJobStatCounts(job);');
});
