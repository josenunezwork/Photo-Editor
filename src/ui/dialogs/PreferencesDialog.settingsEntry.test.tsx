// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APPEARANCE } from '@/lib/platform/appearance';
import { TooltipProvider } from '@/ui/primitives';
import { PreferencesDialog } from './PreferencesDialog';

vi.mock('@/lib/platform/host/platformHost', () => ({ getPlatformHost: () => ({ keys: {}, accounts: null, engine: null }) }));
vi.mock('./accounts/DesktopAccountsDialog', () => ({
  default: ({ onOpenChange }: { onOpenChange: (open: boolean) => void }) => (
    <div data-testid="accounts-dialog"><button onClick={() => onOpenChange(false)} type="button">close accounts</button></div>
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
    expect(screen.queryByText('Workspace experience')).toBeNull();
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
});
