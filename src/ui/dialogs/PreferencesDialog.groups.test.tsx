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

  it('keeps the pixel grid in a closed Advanced fold after Ask', () => {
    renderPreferences();
    const fold = screen.getByText('Advanced').closest('details')!;
    expect(fold.open).toBe(false);
    expect(fold.previousElementSibling).toBe(screen.getByRole('region', { name: 'Ask' }));
    fireEvent.click(screen.getByText('Advanced'));
    expect(fold.open).toBe(true);
    expect(within(fold).getByRole('switch', { name: 'Show pixel grid' })).toBeTruthy();
  });

  it('reads out the storage used in Advanced, and leaves the row out where the browser cannot say', async () => {
    const estimate = vi.fn().mockResolvedValue({ quota: 60 * 1024 ** 3, usage: 1.5 * 1024 ** 3 });
    Object.defineProperty(navigator, 'storage', { configurable: true, value: { estimate } });
    try {
      const view = renderPreferences();
      const row = (await screen.findByText('Storage used')).parentElement!.parentElement!;
      expect(row.closest('details')).toBe(screen.getByText('Advanced').closest('details'));
      expect(row.textContent).toMatch(/1\.5\d* GB of 60(\.0)? GB$/u);
      expect(within(row).queryByRole('button', { hidden: true })).toBeNull();
      view.unmount();

      estimate.mockRejectedValue(new Error('unavailable'));
      renderPreferences();
      await act(async () => {});
      expect(screen.queryByText('Storage used')).toBeNull();
    } finally {
      Reflect.deleteProperty(navigator, 'storage');
    }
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
