// @vitest-environment jsdom
//
// When an icon button is a toggle, and when it is not.
//
// `aria-pressed={active || undefined}` stripped the attribute in the off state,
// so a toggle built on these primitives was exposed as a plain button until it
// happened to be the selected one: a screen-reader user arrowing the tool rail
// heard "Eraser tool, shortcut E, button" for 23 tools and "button, pressed" for
// one. They were never told the rail is a set of toggles, and activating a tool
// changed the control's KIND rather than announcing a state change.
//
// The rule now has two halves, and both are pinned: a caller that declares
// `active` gets the attribute in both states; a caller that does not stays a
// plain button.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { IconButton, iconButtonClassName } from './IconButton';
import { TooltipProvider } from './Tooltip';
import { TooltipIconButton } from './TooltipIconButton';

afterEach(cleanup);

describe('IconButton ink', () => {
  it('names one ink, so a selected tool is never the dimmer of the two', () => {
    const inks = (options: Parameters<typeof iconButtonClassName>[0]) => iconButtonClassName(options).split(' ').filter(name => /^text-/.test(name));
    expect(inks({ active: true })).toEqual(['text-primary']);
    expect(inks({ active: true, activeMarkOutside: true })).toEqual(['text-primary']);
    expect(inks({ active: false })).toEqual(['text-secondary']);
  });
});

describe('IconButton toggle identity', () => {
  it('exposes a declared toggle in both states', () => {
    const { rerender } = render(
      <IconButton active={false} label="Rulers">
        <span aria-hidden="true">R</span>
      </IconButton>,
    );

    expect(screen.getByRole('button', { name: 'Rulers' }).getAttribute('aria-pressed')).toBe('false');

    rerender(
      <IconButton active label="Rulers">
        <span aria-hidden="true">R</span>
      </IconButton>,
    );

    expect(screen.getByRole('button', { name: 'Rulers' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('leaves an ordinary icon button a plain button', () => {
    render(
      <IconButton label="Close">
        <span aria-hidden="true">X</span>
      </IconButton>,
    );

    const button = screen.getByRole('button', { name: 'Close' });
    expect(button.hasAttribute('aria-pressed')).toBe(false);
  });

  it('shows a TooltipIconButton shortcut as the tooltip chip, not in the sentence', async () => {
    render(
      <TooltipProvider>
        <TooltipIconButton label="Add layer" shortcut="⌘⇧N" tooltip="Add a new layer">
          <span aria-hidden="true">+</span>
        </TooltipIconButton>
      </TooltipProvider>,
    );
    act(() => { screen.getByRole('button', { name: 'Add layer' }).focus(); });
    await waitFor(() => { expect(document.querySelector('[role="tooltip"] kbd[data-tooltip-shortcut]')?.textContent).toBe('⌘⇧N'); });
    expect(document.querySelector('[role="tooltip"]')?.textContent).not.toContain('(');
  });

  it('carries the same rule onto the disabled TooltipIconButton span', () => {
    const { rerender } = render(
      <TooltipProvider>
        <TooltipIconButton active={false} disabled label="Pixel grid" tooltip="Show the pixel grid">
          <span aria-hidden="true">#</span>
        </TooltipIconButton>
      </TooltipProvider>,
    );

    expect(screen.getByRole('button', { name: 'Pixel grid' }).getAttribute('aria-pressed')).toBe('false');

    rerender(
      <TooltipProvider>
        <TooltipIconButton disabled label="Pixel grid" tooltip="Show the pixel grid">
          <span aria-hidden="true">#</span>
        </TooltipIconButton>
      </TooltipProvider>,
    );

    expect(screen.getByRole('button', { name: 'Pixel grid' }).hasAttribute('aria-pressed')).toBe(false);
  });
});


it('uses the 28 px rhythm for compact and ordinary icon actions', () => {
  expect(iconButtonClassName({})).toContain('graphite-icon-button');
  expect(iconButtonClassName({ size: 'sm' })).toContain('h-7 w-7');
  expect(iconButtonClassName({ size: 'lg' })).toContain('h-11 w-11');
});

it('uses the flat .btn ghost contract for disabled states', () => {
  const classes = iconButtonClassName({}).split(/\s+/);
  expect(classes).toEqual(expect.arrayContaining(['btn', 'btn-ghost']));
  expect(iconButtonClassName({})).not.toMatch(/cursor-not-allowed|opacity-40|opacity-50/);
});
