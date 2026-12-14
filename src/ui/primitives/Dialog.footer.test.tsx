// @vitest-environment jsdom
//
// A dialog's primary action must never scroll out of view: the `footer` prop
// renders after the scrolling body, as a sibling the surface does not scroll.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Trash2 } from 'lucide-react';

import { Dialog } from './Dialog';
import { DIALOG_BODY_CLASS, DIALOG_HEADER_CLASS, DIALOG_RICH_TITLE_CLASS, DIALOG_TITLE_CLASS } from './dialogLayout';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

describe('Dialog footer', () => {
  it('renders the footer outside the scrolling body', () => {
    render(
      <TooltipProvider>
        <Dialog footer={<button type="button">Run</button>} onOpenChange={() => {}} open title="Batch">
          <p>Body text</p>
        </Dialog>
      </TooltipProvider>,
    );

    const body = screen.getByText('Body text').closest(`[class="${DIALOG_BODY_CLASS}"]`);
    const run = screen.getByRole('button', { name: 'Run' });
    expect(body).not.toBeNull();
    expect(body?.contains(run)).toBe(false);
    expect(run.parentElement?.className).toContain('shrink-0');
    expect(run.parentElement?.parentElement).toBe(screen.getByRole('dialog'));
  });

  it('renders no footer row when none is given', () => {
    render(
      <TooltipProvider>
        <Dialog onOpenChange={() => {}} open title="Batch">
          <p>Body text</p>
        </Dialog>
      </TooltipProvider>,
    );

    expect(screen.getByRole('dialog').children).toHaveLength(2);
  });

  it('paints the scroll hint cover in the surface colour, not the old panel grey', () => {
    render(
      <TooltipProvider>
        <Dialog onOpenChange={() => {}} open scrollHint title="Batch">
          <p>Body text</p>
        </Dialog>
      </TooltipProvider>,
    );

    const body = document.querySelector<HTMLElement>('[data-dialog-scroll-hint="true"]');
    expect(body?.className).toContain('dialog-scroll-hint');
    const background = body?.getAttribute('style') ?? '';
    expect(background).toContain('var(--bg-elevated)');
    expect(background).not.toContain('var(--bg-panel)');
  });
});

describe('Dialog header', () => {
  it('renders the plain title row unchanged without an icon or subtitle', () => {
    render(
      <TooltipProvider>
        <Dialog onOpenChange={() => {}} open title="Rename Layer">
          <p>Body text</p>
        </Dialog>
      </TooltipProvider>,
    );

    const title = screen.getByRole('heading', { name: 'Rename Layer' });
    expect(title.className).toBe(DIALOG_TITLE_CLASS);
    expect(title.parentElement?.className).toBe(DIALOG_HEADER_CLASS);
    expect(document.querySelector('[data-dialog-icon-tile]')).toBeNull();
    expect(screen.getByRole('dialog').hasAttribute('aria-describedby')).toBe(false);
  });

  it('adds the tone tile, a 15 px title and a subtitle that describes the dialog', () => {
    render(
      <TooltipProvider>
        <Dialog icon={Trash2} onOpenChange={() => {}} open subtitle="scene · can't be undone" title="Clear history" tone="danger">
          <p>Body text</p>
        </Dialog>
      </TooltipProvider>,
    );

    const tile = document.querySelector('[data-dialog-icon-tile]');
    expect(tile?.getAttribute('data-dialog-icon-tile')).toBe('danger');
    expect(tile?.getAttribute('aria-hidden')).toBe('true');
    expect(tile?.className).toContain('bg-danger-surface');
    expect(screen.getByRole('heading', { name: 'Clear history' }).className).toBe(DIALOG_RICH_TITLE_CLASS);
    expect(screen.getByRole('dialog').getAttribute('aria-describedby')).toBe(
      screen.getByText("scene · can't be undone").id,
    );
  });

  it('leaves aria-describedby to the description when there is one', () => {
    render(
      <TooltipProvider>
        <Dialog description="All saved photos." onOpenChange={() => {}} open subtitle="Sample products" title="Export">
          <p>Body text</p>
        </Dialog>
      </TooltipProvider>,
    );

    const describedBy = screen.getByRole('dialog').getAttribute('aria-describedby');
    expect(describedBy).toBe(screen.getByText('All saved photos.').id);
    expect(screen.getByText('Sample products').tagName).toBe('P');
  });
});
