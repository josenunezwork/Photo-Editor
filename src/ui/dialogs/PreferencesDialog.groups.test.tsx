// @vitest-environment jsdom
//
// Preferences' groups used to exist only as styled text: four bare label
// divs and one role="group" that covered the mode cards but not the note
// beside them. Twenty-three controls arrived as one flat list, so Reset
// Workspace was not associated with the three checkboxes it acts beside and
// Foreground/Background were not a pair. These cases pin the association the
// layout only ever implied.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_PHOTO_OPEN_COPY } from '@/lib/shell/askPhotoOpenCopy';
import { experienceModeOption } from '@/lib/shell/experienceMode';
import {
  APPEARANCE_RESOLVED_EVENT,
  DEFAULT_APPEARANCE,
  type AppearanceState,
} from '@/lib/platform/appearance';
import { TooltipProvider } from '@/ui/primitives';

import { ENGINE_DOOR_COPY } from '@/ui/automation/agentRun/generalImage/engineDoorCopy';
import { ENGINE_SPENDING_COPY } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';

import { PreferencesDialog } from './PreferencesDialog';
import { PAID_IMAGE_GENERATION_PREFERENCE_COPY, PREFERENCES_COPY } from './preferencesCopy';


afterEach(cleanup);

function renderPreferences(
  canResetWorkspace = true,
  onExperienceModeChange = vi.fn(),
  onResetWorkspace = vi.fn(),
  onOpenChange = vi.fn(),
  onThemeChange = vi.fn(),
  appearance: AppearanceState = DEFAULT_APPEARANCE,
) {
  return render(
    <TooltipProvider>
      <PreferencesDialog
        appearance={appearance}
        canResetWorkspace={canResetWorkspace}
        experienceMode="pro"
        onExperienceModeChange={onExperienceModeChange}
        onOpenChange={onOpenChange}
        onResetWorkspace={onResetWorkspace}
        onThemeChange={onThemeChange}
        onTogglePixelGrid={vi.fn()}
        open
        showPixelGrid={false}
      />
    </TooltipProvider>,
  );
}

describe('PreferencesDialog groups', () => {
  it('toggles automatic Ask without opening the current workspace', () => {
    useAgentWorkspaceStore.setState({ open: false, showAskOnPhotoOpen: true });
    renderPreferences();
    const checkbox = screen.getByRole('switch', { name: ASK_PHOTO_OPEN_COPY.preference });
    expect((checkbox as HTMLInputElement).checked).toBe(true);
    fireEvent.click(checkbox);
    expect(useAgentWorkspaceStore.getState().showAskOnPhotoOpen).toBe(false);
    expect(useAgentWorkspaceStore.getState().open).toBe(false);
    fireEvent.click(checkbox);
    expect(useAgentWorkspaceStore.getState().showAskOnPhotoOpen).toBe(true);
    expect(useAgentWorkspaceStore.getState().open).toBe(false);
  });
  it('exposes the visible groups as named regions in reading order', () => {
    renderPreferences();

    expect(screen.getAllByRole('region')).toEqual([
      screen.getByRole('region', { name: 'General' }),
      screen.getByRole('region', { name: 'Ask' }),
      screen.getByRole('region', { name: 'This device' }),
    ]);
  });

  it('puts the workspace, the appearance and Reset Workspace in one General box, each named at the left', () => {
    renderPreferences();
    const general = screen.getByRole('region', { name: 'General' });
    for (const [name, control] of [
      ['Workspace', within(general).getByRole('radio', { name: 'Use Pro workspace' }).closest('.control-segmented')!],
      ['Appearance', within(general).getByRole('radio', { name: 'Dark' }).closest('.control-segmented')!],
      ['Panels and view', within(general).getByRole('button', { name: 'Reset Workspace' })],
    ] as const) {
      expect(within(control.parentElement!).getByText(name)).toBeTruthy();
    }
  });

  it('keeps pixel grid, Ask on open, paid images and Reset Workspace; drops rulers, panels and colours', () => {
    renderPreferences();

    expect(screen.queryByRole('region', { name: 'Mode' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reset Workspace' })).toBeTruthy();
    const ask = screen.getByRole('region', { name: 'Ask' });
    expect(within(ask).getAllByRole('switch').map((box) => box.closest('label')?.textContent)).toEqual([
      'Show Ask when a photo opens',
      'Allow paid images',
    ]);
    const paid = within(ask).getByRole('switch', { name: 'Allow paid images' });
    expect(paid).toHaveProperty('checked', true);
    expect(document.getElementById(paid.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Lets Ask use a paid image service, within your spending limit. Ask names the service that may receive a photo or crop before you send. When off, Ask never uses one. With the image engine on, change the limit from Spending limits… in Ask’s Image Engine panel.',
    );
    // The sentence names the door's title and its link word for word.
    expect(PAID_IMAGE_GENERATION_PREFERENCE_COPY.description).toContain(`${ENGINE_SPENDING_COPY.limitsLink} in Ask’s ${ENGINE_DOOR_COPY.title} panel`);
    expect(PAID_IMAGE_GENERATION_PREFERENCE_COPY.label).toBe('Allow paid images');
    expect(screen.queryByRole('switch', { name: 'Show rulers' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Show panels' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Colors' })).toBeNull();
    expect(screen.queryByText('Changes here are saved locally.')).toBeNull();
    expect(screen.queryByText('Foreground')).toBeNull();
  });

  it('closes from both the pinned quiet Close button and the header close control', () => {
    const onOpenChange = vi.fn();
    renderPreferences(true, vi.fn(), vi.fn(), onOpenChange);

    const done = screen.getByRole('button', { name: 'Close' });
    expect(done.className).not.toContain('bg-action');
    expect(screen.getByRole('button', { name: /^Close Preferences/u })).toBeTruthy();
    fireEvent.click(done);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('keeps the pixel grid in General, above the reset that also turns it off, with nothing folded away', () => {
    renderPreferences();
    const general = screen.getByRole('region', { name: 'General' });
    const grid = within(general).getByRole('switch', { name: 'Show pixel grid' });
    const reset = within(general).getByRole('button', { name: 'Reset Workspace' });
    expect(grid.compareDocumentPosition(reset) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('dialog').querySelector('details')).toBeNull();
  });

  it('holds the storage row while the browser answers, and leaves it out where the browser cannot say', async () => {
    let answer = (_: { quota: number; usage: number }): void => undefined;
    const estimate = vi.fn().mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    Object.defineProperty(navigator, 'storage', { configurable: true, value: { estimate } });
    try {
      const view = renderPreferences();
      const device = screen.getByRole('region', { name: 'This device' });
      expect(device.textContent).not.toMatch(/GB/u);
      await act(async () => { answer({ quota: 60 * 1024 ** 3, usage: 1.5 * 1024 ** 3 }); });
      expect(device.textContent).toMatch(/Storage used.*1\.5\d* GB of 60(\.0)? GB$/u);
      expect(within(device).queryByRole('button')).toBeNull();
      view.unmount();

      estimate.mockRejectedValue(new Error('unavailable'));
      renderPreferences();
      await act(async () => {});
      expect(screen.queryByText('Storage used')).toBeNull();
      expect(screen.queryByRole('region', { name: 'This device' })).toBeNull();
    } finally {
      Reflect.deleteProperty(navigator, 'storage');
    }
  });

  it('leaves Close alone in the footer', () => {
    renderPreferences();
    const close = screen.getByRole('button', { name: 'Close' });
    expect([...close.parentElement!.querySelectorAll('button')]).toEqual([close]);
  });

  it('renders Reset Workspace and Close as accessible buttons and omits Reset Colors', () => {
    renderPreferences();

    expect(screen.getByRole('button', { name: 'Reset Workspace' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset Colors' })).toBeNull();
  });

  it('says what Reset Workspace does beside it, or why it is off', () => {
    const onReset = vi.fn();
    const view = renderPreferences(false, vi.fn(), onReset);
    const reason = 'Already the default layout.';

    const reset = screen.getByRole('button', { name: 'Reset Workspace' });
    expect((reset as HTMLButtonElement).disabled).toBe(false);
    expect(reset.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(reset);
    expect(onReset).not.toHaveBeenCalled();
    expect(screen.getByText(reason)).toBeTruthy();
    expect(reset.getAttribute('aria-describedby')).toBe(screen.getByText(reason).id);

    view.unmount();
    renderPreferences(true);
    expect(screen.queryByText(reason)).toBeNull();
    const help = screen.getByText('Puts panels, rulers, guides and the pixel grid back to their defaults.');
    expect(screen.getByRole('button', { name: 'Reset Workspace' }).getAttribute('aria-describedby')).toBe(help.id);
  });

  it('heads its sections without restating their controls', () => {
    renderPreferences();

    // The headers used to repeat the selected card ("Pro · Full tools, …",
    // truncated) and the theme and accent ("Dark · Azure").
    expect(screen.queryByText(/^Pro · /)).toBeNull();
    expect(screen.queryByText(/^Dark · /)).toBeNull();
  });

  it('shows one line under Workspace and reads what stays the same with each option', () => {
    renderPreferences();

    const general = screen.getByRole('region', { name: 'General' });
    const pro = within(general).getByRole('radio', { name: 'Use Pro workspace' });
    const essentials = within(general).getByRole('radio', { name: 'Use Essentials workspace' });
    const note = within(general).getByText('Your photos, history and shortcuts are the same in both.');
    expect(note.className).toContain('sr-only');
    expect(pro.getAttribute('aria-describedby')).toBe(note.id);
    expect(essentials.getAttribute('aria-describedby')).toBe(note.id);
  });

  it('opens straight into the first section, with nothing restating the dialog above it', () => {
    // The deleted "Current preferences" card printed six facts in 11px text
    // and every one of them was a live control in this same dialog, below it.
    // Structural rather than textual: the pin is that NOTHING precedes the
    // first section, so any future restatement of the dialog fails here too.
    renderPreferences();

    const experience = screen.getByRole('region', { name: 'General' });
    const body = experience.parentElement;

    expect(body).not.toBeNull();
    expect(body?.firstElementChild).toBe(experience);
  });

  it('offers System, Light and Dark in the Appearance row, in View ▸ Appearance order', () => {
    const onThemeChange = vi.fn();
    renderPreferences(true, vi.fn(), vi.fn(), vi.fn(), onThemeChange);

    const appearance = screen.getByRole('radio', { name: 'Dark' }).closest<HTMLElement>('.control-segmented')!.parentElement!;
    const dark = within(appearance).getByRole('radio', { name: 'Dark' });
    const light = within(appearance).getByRole('radio', { name: 'Light' });
    const system = within(appearance).getByRole('radio', { name: 'System' });
    expect(dark.closest('.control-segmented')).toBeTruthy();
    // Same order as View ▸ Appearance.
    expect(within(appearance).getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['System', 'Light', 'Dark']);
    expect(system.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(light);
    expect(onThemeChange).toHaveBeenCalledWith('light');

    expect(within(appearance).queryByRole('button', { name: 'Reset Workspace' })).toBeNull();
  });
});

describe('PreferencesDialog workspace choice', () => {
  it('is a segmented control with the current workspace selected and its description shown', () => {
    const onChange = vi.fn();
    renderPreferences(true, onChange);
    const experience = screen.getByRole('region', { name: 'General' });
    expect(within(experience).getByRole('radio', { name: 'Use Pro workspace' }).getAttribute('aria-checked')).toBe('true');
    expect(within(experience).getByRole('radio', { name: 'Use Essentials workspace' }).getAttribute('aria-checked')).toBe('false');
    expect(within(experience).getByText('Shows every tool, panel and automation.')).toBeTruthy();
    // Both descriptions still end with the fixed line, so it is never printed twice.
    for (const mode of ['pro', 'essentials'] as const) expect(experienceModeOption(mode).description.endsWith(` ${PREFERENCES_COPY.modeParity}`)).toBe(true);
    fireEvent.click(within(experience).getByRole('radio', { name: 'Use Pro workspace' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(within(experience).getByRole('radio', { name: 'Use Essentials workspace' }));
    expect(onChange).toHaveBeenCalledWith('essentials');
  });
});

describe('PreferencesDialog dialogParts language', () => {
  it('renders a DialogIconTile header, subtitle, and DIALOG_SECTION_LABEL_CLASS headings (never under 11 px)', () => {
    renderPreferences();

    const dialog = screen.getByRole('dialog', { name: 'Preferences' });
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
    // The headings below say it; a subtitle repeating them was removed.
    expect(screen.queryByText('Workspace, appearance, and editor defaults')).toBeNull();

    for (const name of ['General', 'Ask']) {
      const heading = screen.getByText(name, { selector: 'div' });
      expect(heading.className).toContain('text-[11px]');
      expect(heading.className).toContain('font-semibold');
      expect(heading.className).toContain('uppercase');
      expect(heading.className).not.toMatch(/text-\[10px\]/);
    }
    expect(dialog.innerHTML).not.toContain('bg-input');
    expect(dialog.innerHTML).not.toContain('bg-accent-muted');
  });

  it('keeps the workspace choice from drawing a focus box through its heading', () => {
    renderPreferences();

    const experience = screen.getByRole('region', { name: 'General' });
    expect(experience.className).toMatch(/\boutline-none\b/);
  });

  it('draws every switch at the right edge of its row, under the other controls, with the name still its label', () => {
    renderPreferences();

    const gridInput = screen.getByRole('switch', { name: 'Show pixel grid' });
    const grid = gridInput.closest('label');
    expect(grid?.firstElementChild?.getAttribute('type')).toBe('checkbox');
    expect(grid?.firstElementChild?.getAttribute('role')).toBe('switch');
    expect(grid?.className).not.toMatch(/\bbg-input\b/);
    expect(grid?.parentElement?.className).toContain('[&_input]:right-0');
    const descriptionId = gridInput.getAttribute('aria-describedby');
    expect(descriptionId).toBeTruthy();
    const description = document.getElementById(descriptionId!);
    expect(description?.textContent).toBeTruthy();
    expect(grid?.parentElement?.className).toContain('[&>span]:pl-0');
  });

  it('shows what System theme resolves to and describes Show Ask when a photo opens', () => {
    const view = renderPreferences();
    const appearance = screen.getByRole('radio', { name: 'Dark' }).closest<HTMLElement>('.control-segmented')!.parentElement!;
    expect(within(appearance).getByText(PREFERENCES_COPY.themeFollowing('dark'))).toBeTruthy();

    act(() => {
      window.dispatchEvent(new CustomEvent(APPEARANCE_RESOLVED_EVENT, { detail: { theme: 'light' } }));
    });
    expect(within(appearance).getByText(PREFERENCES_COPY.themeFollowing('light'))).toBeTruthy();

    const askSwitch = screen.getByRole('switch', { name: ASK_PHOTO_OPEN_COPY.preference });
    const askDescriptionId = askSwitch.getAttribute('aria-describedby');
    expect(askDescriptionId).toBeTruthy();
    expect(document.getElementById(askDescriptionId!)?.textContent).toBe(ASK_PHOTO_OPEN_COPY.description);

    view.unmount();
    renderPreferences(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), { ...DEFAULT_APPEARANCE, theme: 'dark' });
    expect(screen.queryByText(/Following your system/)).toBeNull();
  });

  it('offers no accent choice: Appearance is the theme alone', () => {
    renderPreferences();
    const appearance = screen.getByRole('radio', { name: 'Dark' }).closest<HTMLElement>('.control-segmented')!.parentElement!;
    expect(within(appearance).queryByText(/accent|custom/i)).toBeNull();
    expect(within(appearance).queryByRole('button', { name: /accent/i })).toBeNull();
  });
});
