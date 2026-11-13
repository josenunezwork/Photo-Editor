// @vitest-environment jsdom
//
// A dialog's primary action must never scroll out of view: the `footer` prop
// renders after the scrolling body, as a sibling the surface does not scroll.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Dialog } from './Dialog';
import { DIALOG_BODY_CLASS } from './dialogLayout';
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
});
