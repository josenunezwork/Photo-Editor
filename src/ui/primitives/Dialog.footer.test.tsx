// @vitest-environment jsdom
//
// A dialog's primary action must never scroll out of view: the `footer` prop
// renders after the scrolling body, as a sibling the surface does not scroll.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';


import { Dialog } from './Dialog';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

describe('Dialog footer', () => {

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
