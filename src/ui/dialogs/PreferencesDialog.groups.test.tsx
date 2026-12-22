// @vitest-environment jsdom
//
// Preferences' groups used to exist only as styled text: four bare label
// divs and one role="group" that covered the mode cards but not the note
// beside them. Twenty-three controls arrived as one flat list, so Reset
// Workspace was not associated with the three checkboxes it acts beside and
// Foreground/Background were not a pair. These cases pin the association the
// layout only ever implied.
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_PHOTO_OPEN_COPY } from '@/lib/shell/askPhotoOpenCopy';
import { experienceModeOption } from '@/lib/shell/experienceMode';
import {
  APPEARANCE_RESOLVED_EVENT,
  DEFAULT_APPEARANCE,
  GRAPHITE_ACCENT,
  accentVarsFor,
  normalizeAccent,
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
        onAccentChange={vi.fn()}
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
  it('groups the settings sections in two columns on desktop, Editor and Ask across both', () => {
    renderPreferences();
    const workspace = screen.getByRole('region', { name: 'Editor' });
    expect(workspace.parentElement!.className).toContain('sm:grid-cols-2');
    expect(workspace.className).toContain('sm:col-span-2');
    expect(screen.getByRole('region', { name: 'Ask' }).className).toContain('sm:col-span-2');
  });

  it('exposes the four visible groups as named regions in reading order, Editor before Ask', () => {
    renderPreferences();

    const regions = screen.getAllByRole('region');
    expect(regions).toHaveLength(4);
    expect(regions).toEqual([
      screen.getByRole('region', { name: 'Workspace' }),
      screen.getByRole('region', { name: 'Appearance' }),
      screen.getByRole('region', { name: 'Editor' }),
      screen.getByRole('region', { name: 'Ask' }),
    ]);
  });

  it('keeps pixel grid, Ask on open, paid images and Reset Workspace; drops rulers, panels and colours', () => {
    renderPreferences();

    expect(screen.queryByRole('region', { name: 'Mode' })).toBeNull();
    const workspace = screen.getByRole('region', { name: 'Editor' });
    expect(screen.getByRole('button', { name: 'Reset Workspace' })).toBeTruthy();
    expect(within(workspace).getAllByRole('switch').map((box) => box.closest('label')?.textContent)).toEqual([
      'Show pixel grid',
    ]);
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

  it('keeps Reset Workspace in the Editor box beside the name of what it resets, and leaves Close alone in the footer', () => {
    renderPreferences();
    const editor = screen.getByRole('region', { name: 'Editor' });
    const reset = within(editor).getByRole('button', { name: 'Reset Workspace' });
    expect(within(reset.parentElement!).getByText('Panels and view')).toBeTruthy();
    const close = screen.getByRole('button', { name: 'Close' });
    expect([...close.parentElement!.querySelectorAll('button')]).toEqual([close]);
  });

  it('renders Reset Workspace and Close as accessible buttons and omits Reset Colors', () => {
    renderPreferences();

    expect(screen.getByRole('button', { name: 'Reset Workspace' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset Colors' })).toBeNull();
  });

  it('says why Reset Workspace is off beside it, and nothing while it is on', () => {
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
    expect(screen.getByRole('button', { name: 'Reset Workspace' }).getAttribute('aria-describedby')).toBeNull();
  });

  it('heads its sections without restating their controls', () => {
    renderPreferences();

    // The headers used to repeat the selected card ("Pro · Full tools, …",
    // truncated) and the theme and accent ("Dark · Azure").
    expect(screen.queryByText(/^Pro · /)).toBeNull();
    expect(screen.queryByText(/^Dark · /)).toBeNull();
  });

  it('carries the workspace-experience note inside the region that names it', () => {
    renderPreferences();

    const experience = screen.getByRole('region', { name: 'Workspace' });
    expect(within(experience).getByRole('radio', { name: 'Use Essentials workspace' })).toBeTruthy();
    expect(within(experience).getByRole('radio', { name: 'Use Pro workspace' })).toBeTruthy();
    // Printed once under the choice, and read with each option as its accessible description.
    const note = within(experience).getByText('Your photos, history and shortcuts are the same in both.');
    expect(note.className).not.toContain('sr-only');
    expect(within(experience).getByRole('radio', { name: 'Use Pro workspace' }).getAttribute('aria-describedby')).toBe(note.id);
    // The region replaces the old inner role="group": one name for one thing.
    expect(screen.queryByRole('group', { name: 'Workspace' })).toBeNull();
  });

  it('opens straight into the first section, with nothing restating the dialog above it', () => {
    // The deleted "Current preferences" card printed six facts in 11px text
    // and every one of them was a live control in this same dialog, below it.
    // Structural rather than textual: the pin is that NOTHING precedes the
    // first section, so any future restatement of the dialog fails here too.
    renderPreferences();

    const experience = screen.getByRole('region', { name: 'Workspace' });
    const body = experience.parentElement;

    expect(body).not.toBeNull();
    expect(body?.firstElementChild).toBe(experience);
  });

  it('keeps the kit ToggleGroup theme and single-row accent presets inside the Appearance region', () => {
    const onThemeChange = vi.fn();
    renderPreferences(true, vi.fn(), vi.fn(), vi.fn(), onThemeChange);

    const appearance = screen.getByRole('region', { name: 'Appearance' });
    const dark = within(appearance).getByRole('radio', { name: 'Dark' });
    const light = within(appearance).getByRole('radio', { name: 'Light' });
    const system = within(appearance).getByRole('radio', { name: 'System' });
    expect(dark.closest('.control-segmented')).toBeTruthy();
    // Same order as View ▸ Appearance.
    expect(within(appearance).getAllByRole('radio').slice(0, 3).map((radio) => radio.textContent)).toEqual(['System', 'Light', 'Dark']);
    expect(system.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(light);
    expect(onThemeChange).toHaveBeenCalledWith('light');

    const swatches = within(appearance).getAllByRole('button', { name: /^Accent /u });
    expect(swatches).toHaveLength(8);
    expect(swatches[0]?.parentElement?.className).toContain('grid-cols-8');
    expect(within(appearance).getByLabelText('Custom accent color')).toBeTruthy();
    expect(within(appearance).queryByRole('button', { name: 'Reset Workspace' })).toBeNull();
  });
});

describe('PreferencesDialog workspace choice', () => {
  it('is a segmented control with the current workspace selected and its description shown', () => {
    const onChange = vi.fn();
    renderPreferences(true, onChange);
    const experience = screen.getByRole('region', { name: 'Workspace' });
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
    // The three headings below say it; a subtitle repeating them was removed.
    expect(screen.queryByText('Workspace, appearance, and editor defaults')).toBeNull();

    for (const name of ['Workspace', 'Appearance', 'Editor', 'Ask']) {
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

    const experience = screen.getByRole('region', { name: 'Workspace' });
    expect(experience.className).toMatch(/\boutline-none\b/);
  });

  it('draws the workspace toggles as aligned switch rows with the switch at the left', () => {
    renderPreferences();

    const gridInput = screen.getByRole('switch', { name: 'Show pixel grid' });
    const grid = gridInput.closest('label');
    expect(grid?.firstElementChild?.getAttribute('type')).toBe('checkbox');
    expect(grid?.firstElementChild?.getAttribute('role')).toBe('switch');
    expect(grid?.className).not.toMatch(/\bbg-input\b/);
    expect(grid?.parentElement?.className).not.toContain('pl-[38px]');
    const descriptionId = gridInput.getAttribute('aria-describedby');
    expect(descriptionId).toBeTruthy();
    const description = document.getElementById(descriptionId!);
    expect(description?.textContent).toBeTruthy();
    expect(description?.className).toContain('pl-[calc(30px+0.5rem)]');
    expect(description?.className).not.toContain('pl-6');
  });

  it('shows what System theme resolves to and describes Show Ask when a photo opens', () => {
    const view = renderPreferences();
    const appearance = screen.getByRole('region', { name: 'Appearance' });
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

  it('passes the raw custom accent to ColorSwatch in Light mode and shows the contrast adjustment note', () => {
    const rawAccent = '#f59e0b';
    const clampedAccent = accentVarsFor(rawAccent, 'light').accent;
    expect(clampedAccent).not.toBe(rawAccent);

    const view = renderPreferences(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), { theme: 'light', accent: rawAccent });
    const appearance = screen.getByRole('region', { name: 'Appearance' });
    const swatch = within(appearance).getByRole('button', { name: 'Custom accent color' });
    const describedById = swatch.getAttribute('aria-describedby');
    expect(describedById).toBeTruthy();
    expect(document.getElementById(describedById!)?.textContent).toBe(`Current colour ${rawAccent}`);
    // The pill says what it is; the hex is its tooltip, not printed text.
    expect(within(appearance).getByText('Custom…')).toBeTruthy();
    expect(within(appearance).queryByText(rawAccent)).toBeNull();
    expect(within(appearance).getByText(PREFERENCES_COPY.accentAdjusted(clampedAccent))).toBeTruthy();

    // Graphite and unclamped Dark/Light accents hide the adjustment note.
    view.unmount();
    const graphiteView = renderPreferences(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), { theme: 'light', accent: GRAPHITE_ACCENT });
    expect(screen.queryByText(/Adjusted to .* for contrast\./)).toBeNull();
    expect(screen.getByRole('button', { name: 'Custom accent color' }).getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)?.textContent))
      .toContain(`Current colour ${accentVarsFor(GRAPHITE_ACCENT, 'light').accent}`);

    graphiteView.unmount();
    const darkView = renderPreferences(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), { theme: 'dark', accent: rawAccent });
    expect(screen.queryByText(/Adjusted to .* for contrast\./)).toBeNull();

    darkView.unmount();
    renderPreferences(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), { theme: 'light', accent: '#000000' });
    expect(screen.queryByText(/Adjusted to .* for contrast\./)).toBeNull();
  });

  it('labels the custom accent pill Custom… and shows its hex as the pill\'s tooltip', async () => {
    renderPreferences(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), { theme: 'dark', accent: '#6366f1' });
    const chip = within(screen.getByRole('region', { name: 'Appearance' })).getByText('Custom…');
    expect(chip.className).toContain('whitespace-nowrap');
    fireEvent.pointerMove(chip, { pointerType: 'mouse' });
    expect((await screen.findByRole('tooltip')).textContent).toBe('#6366f1');
  });

  it('keeps the custom accent picker thumb from snapping back to darkened contrast values in Light mode', () => {
    function ControlledLightPreferences() {
      const [appearance, setAppearance] = useState<AppearanceState>({ theme: 'light', accent: '#3b82f6' });
      return (
        <TooltipProvider>
          <PreferencesDialog
            appearance={appearance}
            canResetWorkspace
            experienceMode="pro"
            onAccentChange={(accent) => {
              const normalized = normalizeAccent(accent);
              if (normalized) setAppearance((prev) => ({ ...prev, accent: normalized }));
            }}
            onExperienceModeChange={vi.fn()}
            onOpenChange={vi.fn()}
            onResetWorkspace={vi.fn()}
            onThemeChange={(theme) => setAppearance((prev) => ({ ...prev, theme }))}
            onTogglePixelGrid={vi.fn()}
            open
            showPixelGrid={false}
          />
        </TooltipProvider>
      );
    }

    render(<ControlledLightPreferences />);
    fireEvent.click(screen.getByRole('button', { name: 'Custom accent color' }));
    const hexInput = screen.getByRole('textbox', { name: 'Hex' }) as HTMLInputElement;
    fireEvent.change(hexInput, { target: { value: '#f59e0b' } });
    fireEvent.keyDown(hexInput, { key: 'Enter' });

    const square = screen.getByRole('slider', { name: 'Saturation and brightness' });
    // `#f59e0b` has 96% saturation and 96% brightness; before the fix, Light-mode contrast clamping snapped the picker down.
    expect(square.getAttribute('aria-valuetext')).toBe('Saturation 96%, brightness 96%');
    expect(hexInput.value).toBe('#f59e0b');
    expect(screen.getByText(PREFERENCES_COPY.accentAdjusted(accentVarsFor('#f59e0b', 'light').accent))).toBeTruthy();

    // Picking `#0a84ff` stays blue instead of snapping back to Graphite.
    fireEvent.change(hexInput, { target: { value: '#0a84ff' } });
    fireEvent.keyDown(hexInput, { key: 'Enter' });
    expect(hexInput.value).toBe('#0a84ff');
    expect(square.getAttribute('aria-valuetext')).toBe('Saturation 96%, brightness 100%');
    expect(screen.getByText(PREFERENCES_COPY.accentAdjusted(accentVarsFor('#0a84ff', 'light').accent))).toBeTruthy();

    // Pointer drags into the bright upper-right corner keep the thumb under the pointer instead of snapping down.
    vi.spyOn(square, 'getBoundingClientRect').mockReturnValue({
      bottom: 100,
      height: 100,
      left: 0,
      right: 100,
      toJSON: () => ({}),
      top: 0,
      width: 100,
      x: 0,
      y: 0,
    });
    square.hasPointerCapture = () => true;
    fireEvent(square, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 90, clientY: 5 }));
    fireEvent(square, new MouseEvent('pointermove', { bubbles: true, button: 0, clientX: 95, clientY: 2 }));
    expect(square.getAttribute('aria-valuetext')).toBe('Saturation 95%, brightness 98%');
  });

  it('falls back safely to Graphite for an unknown accent and tracks System theme flips for the contrast note', () => {
    const unknownView = renderPreferences(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), { theme: 'light', accent: 'unknown-accent' });
    const unknownAppearance = screen.getByRole('region', { name: 'Appearance' });
    expect(within(unknownAppearance).getByRole('button', { name: 'Custom accent color' }).getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)?.textContent))
      .toContain(`Current colour ${accentVarsFor(GRAPHITE_ACCENT, 'light').accent}`);
    expect(within(unknownAppearance).getByRole('button', { name: 'Accent Graphite' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText(/Adjusted to .* for contrast\./)).toBeNull();
    unknownView.unmount();

    renderPreferences(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), { theme: 'system', accent: '#f59e0b' });
    expect(screen.queryByText(/Adjusted to .* for contrast\./)).toBeNull();
    act(() => {
      window.dispatchEvent(new CustomEvent(APPEARANCE_RESOLVED_EVENT, { detail: { theme: 'light' } }));
    });
    expect(screen.getByText(PREFERENCES_COPY.accentAdjusted(accentVarsFor('#f59e0b', 'light').accent))).toBeTruthy();
    act(() => {
      window.dispatchEvent(new CustomEvent(APPEARANCE_RESOLVED_EVENT, { detail: { theme: 'dark' } }));
    });
    expect(screen.queryByText(/Adjusted to .* for contrast\./)).toBeNull();
  });
});
