// @vitest-environment jsdom
//
// The panel header strip is 36 px; its control used to be 20 of them.
//
// `h-9` with `items-center` let the single flex child keep its content height,
// so "Collapse Layers" measured 271x20: pointing at the top or bottom third of
// the header lit nothing and clicking did nothing, and the hover wash appeared
// as a floating pill inside a taller bar. It is one of exactly five controls
// that fail WCAG 2.2 SC 2.5.8 even after the 24 px spacing exception, and the
// Inspector group stacks six of them down one column.
//
// jsdom does no layout, so this is a class pin — the two halves that together
// make the strip full-bleed. The browser proof is recorded in the lane report.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Panel } from './Panel';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

describe('Panel header target', () => {
  it('gives the panel header toggle the full 36px strip', () => {
    render(
      <TooltipProvider>
        <Panel collapsed={false} onToggle={vi.fn()} title="Layers">
          <p>Layer rows</p>
        </Panel>
      </TooltipProvider>,
    );

    const toggle = screen.getByRole('button', { name: 'Collapse Layers panel' });
    const header = toggle.closest('header');

    expect(header?.className).toContain('h-9');
    expect(header?.className).toContain('items-stretch');
    expect(header?.className).toContain('px-2.5');
    expect(header?.className).not.toContain('items-center');
    // `flex-1` is the width half; `items-stretch` is the height half. Neither
    // alone clears the floor.
    expect(toggle.className).toContain('flex-1');
  });
});

describe('Panel header badge', () => {
  const renderBadge = (tone: 'active' | 'muted', label: string, summary: string) =>
    render(
      <TooltipProvider>
        <Panel
          badge={{ ariaLabel: summary, label, tone, tooltip: summary }}
          collapsed={false}
          onToggle={vi.fn()}
          title="History"
        >
          <p>History rows</p>
        </Panel>
      </TooltipProvider>,
    );

  it('renders no label for a badge with nothing to say, and keeps the summary in the name', () => {
    renderBadge('muted', '0/0', '0 undo states and 0 redo states');

    const toggle = screen.getByRole('button', { name: 'Collapse History panel. 0 undo states and 0 redo states' });

    expect(toggle.textContent).toBe('History');
  });

  it('renders the label when the badge carries a count', () => {
    renderBadge('active', '3/1', '3 undo states and 1 redo state');

    const toggle = screen.getByRole('button', { name: 'Collapse History panel. 3 undo states and 1 redo state' });

    expect(toggle.textContent).toBe('History3/1');
  });
});
