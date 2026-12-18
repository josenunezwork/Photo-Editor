// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRIMARY } from '@/ui/projects/projectButtonStyles';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { CatalogueBand } from './CatalogueBand';
import { CATALOGUE_BAND_COPY as COPY } from './catalogueBandCopy';
import { catalogueStage, type CatalogueStageInputs } from './catalogueStage';

afterEach(cleanup);

const base: CatalogueStageInputs = {
  photoCount: 14, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, withLook: 3, delivery: null, canChooseLook: true,
};
const ready: ProjectWaiting = { label: '8 ready to keep', readyCount: 8, destination: { kind: 'review', jobId: 'run', section: 'ready' } };
const handlers = () => ({ onOpenWaiting: vi.fn(), onStopImport: vi.fn(), onStopExport: vi.fn(), onExport: vi.fn(),
  onExportChanged: vi.fn(), onDismissNewPhotos: vi.fn() });

/** The band for three kept photos, rendered before the seats were built. */
const BEFORE_SEATS = '<section aria-label="Project status: 3 photos kept, not exported yet" tabindex="-1" class="focus-ring mt-1 flex min-h-9 w-full min-w-0 items-center gap-2 rounded-panel bg-panel pl-3 pr-1 text-[13px] text-primary" data-catalogue-band="settled" data-project-method-band="true">'
  + '<span aria-hidden="true" class="inline-flex shrink-0" data-catalogue-band-dot="true" data-tone="quiet" data-glyph="check"><svg viewBox="0 0 16 16" width="14" height="14" focusable="false">'
  + '<circle cx="8" cy="8" r="6.25" fill="none" stroke="var(--text-muted)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"></circle>'
  + '<path d="M5.25 8.25L7.25 10.25L10.75 6" fill="none" stroke="var(--text-muted)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"></path></svg></span>'
  + '<p aria-atomic="true" aria-live="polite" class="min-w-0 truncate flex-1" title="3 photos kept, not exported yet"><span>3 photos kept, not exported yet</span></p>'
  + `<span class="flex shrink-0 items-center gap-1"><button type="button" class="${PRIMARY}" aria-label="Export Photos…" data-catalogue-band-primary="export" data-state="closed">Export Photos…</button></span></section>`;

describe('CatalogueBand: lines mounted under the row', () => {
  it('puts them inside the band, after the row', () => {
    render(<CatalogueBand model={catalogueStage(base)} details={{}} handlers={handlers()} below={<p>A line from away</p>} />);
    const band = screen.getByRole('region');
    const below = band.querySelector<HTMLElement>('[data-catalogue-band-below]')!;
    expect(below.textContent).toBe('A line from away');
    expect(below.parentElement).toBe(band);
    const row = band.firstElementChild!;
    expect(row).not.toBe(below);
    expect(row.querySelector('[data-catalogue-band-primary="export"]')).not.toBeNull();
    expect(row.compareDocumentPosition(below) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lines the seat up with the headline row and lets it arrive', () => {
    render(<CatalogueBand model={catalogueStage(base)} details={{}} handlers={handlers()} below={<p>A line from away</p>} />);
    const below = screen.getByRole('region').querySelector<HTMLElement>('[data-catalogue-band-below]')!;
    const classes = below.className.split(' ');
    expect(classes).toContain('pr-1');
    expect(classes).not.toContain('pr-3');
    expect(classes).toContain('mo-reveal');
  });

  it('draws exactly today’s band without them', () => {
    const { container } = render(<CatalogueBand model={catalogueStage(base)} details={{}} handlers={handlers()} />);
    expect(container.querySelector('section')!.outerHTML).toBe(BEFORE_SEATS);
    cleanup();
    const nulled = render(<CatalogueBand model={catalogueStage(base)} details={{}} handlers={handlers()} below={null} />);
    expect(nulled.container.querySelector('section')!.outerHTML).toBe(BEFORE_SEATS);
  });
});

describe('CatalogueBand: Details seats', () => {
  const ready8 = { ...base, withLook: 0, waiting: ready, runSummary: true } as const;

  it('heads the spot checks section in its own words', async () => {
    render(<CatalogueBand model={catalogueStage(ready8)} details={{ 'spot-checks': <p>x</p>, away: <p>y</p> }} handlers={handlers()} />);
    await userEvent.click(screen.getByRole('button', { name: COPY.detailsLabel }));
    const panel = await screen.findByRole('dialog', { name: COPY.detailsLabel });
    expect(within(panel).getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)).toEqual(['Your spot checks', 'While you were away']);
    expect([...panel.querySelectorAll<HTMLElement>('[data-catalogue-band-detail]')].map(row => row.dataset.catalogueBandDetail))
      .toEqual(['spot-checks', 'away']);
  });

  it('names no such section without its content', async () => {
    render(<CatalogueBand model={catalogueStage(ready8)} details={{ 'full-review': <p>Full Review…</p> }} handlers={handlers()} />);
    await userEvent.click(screen.getByRole('button', { name: COPY.detailsLabel }));
    const panel = await screen.findByRole('dialog', { name: COPY.detailsLabel });
    expect(panel.textContent).not.toContain('Your spot checks');
    expect(within(panel).queryByRole('heading')).toBeNull();
  });
});
