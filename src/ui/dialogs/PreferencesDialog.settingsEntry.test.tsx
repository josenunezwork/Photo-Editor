// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APPEARANCE } from '@/lib/platform/appearance';
import { TooltipProvider } from '@/ui/primitives';
import { PreferencesDialog } from './PreferencesDialog';
import { ACCOUNTS_PREFERENCE_COPY } from './preferencesCopy';

vi.mock('@/lib/platform/host/platformHost', () => ({ getPlatformHost: () => ({ keys: {}, accounts: null, engine: null }) }));
vi.mock('./accounts/DesktopAccountsDialog', () => ({
  default: ({ onOpenChange, onOpenPreferences }: { onOpenChange: (open: boolean) => void; onOpenPreferences?: () => void }) => (
    <div data-testid="accounts-dialog">
      {onOpenPreferences ? <button onClick={onOpenPreferences} type="button">open preferences</button> : null}
      <button onClick={() => onOpenChange(false)} type="button">close accounts</button>
    </div>
  ),
}));

afterEach(cleanup);

function prefs(open: boolean, accountsRequest: number, onOpenChange = vi.fn()) {
  return <TooltipProvider><PreferencesDialog
    appearance={DEFAULT_APPEARANCE} canResetWorkspace experienceMode="pro" onAccentChange={vi.fn()}
    onExperienceModeChange={vi.fn()} onOpenChange={onOpenChange} onResetWorkspace={vi.fn()} onThemeChange={vi.fn()}
    onTogglePixelGrid={vi.fn()} open={open} showPixelGrid={false} accountsRequest={accountsRequest} /></TooltipProvider>;
}

describe('Accounts opened from Settings…', () => {
  it('opens Accounts alone, without Preferences behind it', async () => {
    render(prefs(false, 1));
    expect(await screen.findByTestId('accounts-dialog')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Preferences' })).toBeNull();
  });
  it('Edit › Preferences… still opens on Preferences', async () => {
    render(prefs(true, 0));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByTestId('accounts-dialog')).toBeNull();
  });
  it('a second Settings… opens Accounts again after it was closed', async () => {
    const view = render(prefs(false, 1));
    fireEvent.click(await screen.findByText('close accounts'));
    expect(screen.queryByTestId('accounts-dialog')).toBeNull();
    view.rerender(prefs(false, 2));
    expect(await screen.findByTestId('accounts-dialog')).toBeTruthy();
  });
  it('Settings… while Preferences is open replaces Preferences with Accounts', async () => {
    const onOpenChange = vi.fn();
    const view = render(prefs(true, 0, onOpenChange));
    view.rerender(prefs(true, 1, onOpenChange));
    expect(await screen.findByTestId('accounts-dialog')).toBeTruthy();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
  it('the Accounts… button in Preferences replaces Preferences too, like Settings…', async () => {
    const onOpenChange = vi.fn();
    render(prefs(true, 0, onOpenChange));
    const button = screen.getByRole('button', { name: ACCOUNTS_PREFERENCE_COPY.open });
    // A glyph beside the words, hidden from screen readers.
    expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    // The last row of Ask's box, right after Allow paid images: the keys and the paid-image choice read together.
    expect(screen.queryByRole('region', { name: 'Accounts' })).toBeNull();
    const region = screen.getByRole('region', { name: 'Ask' });
    const box = button.parentElement!.parentElement!;
    expect(box.lastElementChild).toBe(button.parentElement);
    expect(within(box.children[box.children.length - 2] as HTMLElement).getByRole('switch', { name: 'Allow paid images' })).toBeTruthy();
    const line = within(region).getByText('API keys, AI tool sign-ins and the AI that Ask plans with.');
    expect(line.parentElement).toBe(button.parentElement);
    expect(button.parentElement?.className.split(' ')).toEqual(expect.arrayContaining(['flex', 'justify-between']));
    expect(button.parentElement?.lastElementChild).toBe(button);
    fireEvent.click(button);
    expect(await screen.findByTestId('accounts-dialog')).toBeTruthy();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    // Accounts opened from Preferences returns to Preferences on close; no redundant jump button.
    expect(screen.queryByText('open preferences')).toBeNull();
  });
  it('offers a Preferences link when opened from Settings… and switches back cleanly', async () => {
    const onOpenChange = vi.fn();
    render(prefs(false, 1, onOpenChange));
    const openPreferences = await screen.findByText('open preferences');
    fireEvent.click(openPreferences);
    expect(screen.queryByTestId('accounts-dialog')).toBeNull();
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });
});
