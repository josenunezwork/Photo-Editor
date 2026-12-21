// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';
import { focusPaletteLauncherQuietly, MenuBarLaunchers } from './MenuBar';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

const launcherTooltipShown = () => Array.from(document.querySelectorAll('[data-gimpshop-tooltip="true"]'))
  .some((node) => node.textContent?.startsWith('Search Commands ('));

async function settle() {
  await act(async () => { await new Promise((resolve) => { window.setTimeout(resolve, 20); }); });
}

const paletteLauncherRef = createRef<HTMLButtonElement>();
const launchers = (paletteOpen: boolean) => (
  <TooltipProvider delayDuration={0}>
    <MenuBarLaunchers
      commandCount={479}
      experienceMode="pro"
      hubOpen={false}
      launch={{ changeExperienceMode: vi.fn(), openCommandPalette: vi.fn() }}
      paletteLauncherRef={paletteLauncherRef}
      paletteOpen={paletteOpen}
    />
  </TooltipProvider>
);

function renderLaunchers() {
  render(launchers(false));
  return screen.getByRole('button', { name: /^Open Search Commands,/u });
}

afterEach(() => {
  cleanup();
});

describe('Search Commands launcher tooltip after the palette closes', () => {
  it('shows on ordinary keyboard focus (the control case: this test can see the tooltip)', async () => {
    const launcher = renderLaunchers();
    act(() => { launcher.focus(); });
    await settle();
    expect(launcherTooltipShown()).toBe(true);
  });

  it('stays shut when the palette hands focus back, and wakes once focus leaves and returns', async () => {
    const launcher = renderLaunchers();
    act(() => { focusPaletteLauncherQuietly(launcher); });
    await settle();
    expect(globalThis.document.activeElement).toBe(launcher);
    expect(launcherTooltipShown()).toBe(false);

    act(() => { launcher.blur(); });
    act(() => { launcher.focus(); });
    await settle();
    expect(launcherTooltipShown()).toBe(true);
  });

  it('wakes when the pointer moves onto the launcher', async () => {
    const launcher = renderLaunchers();
    act(() => { focusPaletteLauncherQuietly(launcher); });
    await settle();
    expect(launcherTooltipShown()).toBe(false);
    fireEvent.pointerMove(launcher, { pointerType: 'mouse' });
    await settle();
    expect(launcherTooltipShown()).toBe(true);
  });
});

describe('Search Commands launcher tooltip while the palette is open', () => {
  it('closes when the palette opens, so one Escape closes the palette', async () => {
    const { rerender } = render(launchers(false));
    const launcher = screen.getByRole('button', { name: /^Open Search Commands,/u });
    // Cmd+K then Escape hands focus back quietly; the pointer then wakes the tooltip on its way to a click.
    act(() => { focusPaletteLauncherQuietly(launcher); });
    fireEvent.pointerMove(launcher, { pointerType: 'mouse' });
    await settle();
    expect(launcherTooltipShown()).toBe(true);

    rerender(launchers(true));
    await settle();
    expect(launcherTooltipShown()).toBe(false);

    // An Escape now reaches the palette: no open tooltip layer claims it first.
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => { launcher.dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(false);
  });
});
