// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APPEARANCE } from '@/lib/platform/appearance';
import { TooltipProvider } from '@/ui/primitives';
import { PreferencesDialog } from './PreferencesDialog';

vi.mock('@/lib/platform/host/platformHost', () => ({ getPlatformHost: () => ({ keys: {}, accounts: null, engine: null }) }));
vi.mock('./accounts/DesktopAccountsDialog', () => ({ default: () => <div data-testid="accounts-dialog" /> }));

afterEach(cleanup);

function renderPrefs(accountsOnOpen: boolean) {
  return render(<TooltipProvider><PreferencesDialog
    appearance={DEFAULT_APPEARANCE} canResetWorkspace experienceMode="pro" onAccentChange={vi.fn()}
    onExperienceModeChange={vi.fn()} onOpenChange={vi.fn()} onResetWorkspace={vi.fn()} onThemeChange={vi.fn()}
    onTogglePixelGrid={vi.fn()} open showPixelGrid={false} accountsOnOpen={accountsOnOpen} /></TooltipProvider>);
}

describe('Preferences opened from Settings…', () => {
  it('opens straight on Accounts', async () => {
    renderPrefs(true);
    expect(await screen.findByTestId('accounts-dialog')).toBeTruthy();
  });
  it('Edit › Preferences… still opens on Preferences', async () => {
    renderPrefs(false);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByTestId('accounts-dialog')).toBeNull();
  });
});
