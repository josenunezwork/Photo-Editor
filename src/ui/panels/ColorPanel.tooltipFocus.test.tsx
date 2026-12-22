// @vitest-environment jsdom
//
// Enter on an icon action that disables itself (Save active color once saved, Clear
// recent once empty) used to replace the focused button and drop focus to the page.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { ColorPanel } from './ColorPanel';
import { passTime, skippableClock } from '@/test/skippableClock';

beforeEach(skippableClock);

function renderPanel() {
  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <ColorPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected && !this.closest('[hidden], [inert]') ? [new DOMRect(0, 0, 288, 600)] : []) as unknown as DOMRectList;
  });
  useEditorStore.setState({
    hubOpen: false,
    experienceMode: 'pro',
    zenMode: false,
    showPanels: true,
    collapsedPanels: { ...useEditorStore.getState().collapsedPanels, color: false },
    backgroundColor: '#abcdef',
    document: null,
    foregroundColor: '#336699',
    lastPickedColor: null,
    lastPickedColorContext: null,
    pinnedColorSamplers: [],
    recentColors: ['#123456', '#fedcba'],
    savedColors: [],
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('keeps focus on Save active color after it saves and turns unavailable', async () => {
  const user = userEvent.setup();
  renderPanel();
  const save = screen.getByRole('button', { name: /^Save active color/u });
  save.focus();

  await user.keyboard('{Enter}');

  expect(useEditorStore.getState().savedColors.map((color) => color.toLowerCase())).toContain('#336699');
  expect(save.isConnected).toBe(true);
  expect(save.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(save);
  expect(document.activeElement).not.toBe(document.body);
});

it('returns focus to the Recent menu after Clear Recent empties the section', async () => {
  const user = userEvent.setup();
  renderPanel();
  const menu = screen.getByRole('button', { name: 'More recent color actions' });
  menu.focus();

  await user.keyboard('{Enter}');
  await user.click(await screen.findByRole('menuitem', { name: 'Clear Recent' }));

  expect(useEditorStore.getState().recentColors).toEqual([]);
  expect(menu.isConnected).toBe(true);
  await waitFor(() => expect(document.activeElement).toBe(menu));
});

function visibleTooltips(): string[] {
  return Array.from(document.querySelectorAll('[data-gimpshop-tooltip="true"]')).map((node) => node.textContent ?? '');
}

it('keeps the HEX hint as an accessible description while its tooltip is hidden', () => {
  renderPanel();
  const hex = screen.getByRole('textbox', { name: /HEX color/u });
  const hintId = hex.getAttribute('aria-describedby')?.split(' ')[0] ?? '';
  expect(document.getElementById(hintId)?.textContent).toMatch(/#RGB or #RRGGBB/u);
  expect(visibleTooltips()).toHaveLength(0);
});

it('shows one tooltip at a time when HEX is focused and the pointer is over an action', async () => {
  const user = userEvent.setup();
  Object.defineProperty(window, 'EyeDropper', { configurable: true, value: class {} });
  renderPanel();
  const hex = screen.getByRole('textbox', { name: /HEX color/u });

  await act(async () => { hex.focus(); });
  expect(visibleTooltips().filter((text) => /#RGB or #RRGGBB/u.test(text))).toHaveLength(1);

  await user.hover(screen.getByRole('button', { name: /Pick foreground color from screen/u }));
  await act(async () => { await passTime(400); });
  const shown = visibleTooltips();
  expect(shown).toHaveLength(1);
  expect(shown[0]).toMatch(/Pick foreground color from screen/u);

  delete (window as unknown as { EyeDropper?: unknown }).EyeDropper;
});
