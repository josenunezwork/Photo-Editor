// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APPEARANCE } from '@/lib/platform/appearance';
import { TooltipProvider } from '@/ui/primitives';
import { PreferencesDialog } from './PreferencesDialog';
import { ACCOUNTS_PREFERENCE_COPY } from './preferencesCopy';

vi.mock('@/lib/platform/host/platformHost', () => ({ getPlatformHost: () => ({ keys: {}, accounts: null, engine: null }) }));
vi.mock('./accounts/DesktopAccountsDialog', () => ({
  default: ({ onOpenChange }: { onOpenChange: (open: boolean) => void }) => (
    <div data-testid="accounts-dialog"><button onClick={() => onOpenChange(false)} type="button">close accounts</button></div>
  ),
}));

afterEach(cleanup);

/** Owns Preferences' open state the way the menu bar does, with a button that opens it. */
function Host({ accountsRequest = 0, onOpenChange }: { accountsRequest?: number; onOpenChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  return <TooltipProvider>
    <button onClick={() => setOpen(true)} type="button">open preferences</button>
    <PreferencesDialog
      appearance={DEFAULT_APPEARANCE} canResetWorkspace experienceMode="pro" onAccentChange={vi.fn()}
      onExperienceModeChange={vi.fn()} onOpenChange={(next) => { onOpenChange?.(next); setOpen(next); }} onResetWorkspace={vi.fn()}
      onThemeChange={vi.fn()} onTogglePixelGrid={vi.fn()} open={open} showPixelGrid={false} accountsRequest={accountsRequest} />
  </TooltipProvider>;
}

const frames = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });

describe('Closing Accounts opened from Preferences', () => {
  it('returns to Preferences with focus on its Accounts… button', async () => {
    render(<Host />);
    const opener = screen.getByRole('button', { name: 'open preferences' });
    act(() => opener.focus());
    fireEvent.click(opener);
    fireEvent.click(await screen.findByRole('button', { name: ACCOUNTS_PREFERENCE_COPY.open }));
    expect(await screen.findByTestId('accounts-dialog')).toBeTruthy();
    await frames();
    fireEvent.click(screen.getByText('close accounts'));
    await waitFor(() => expect(screen.queryByTestId('accounts-dialog')).toBeNull());
    await frames();
    const back = screen.getByRole('button', { name: ACCOUNTS_PREFERENCE_COPY.open });
    expect(document.activeElement).toBe(back);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('then closing Preferences returns to what first opened it', async () => {
    render(<Host />);
    const opener = screen.getByRole('button', { name: 'open preferences' });
    act(() => opener.focus());
    fireEvent.click(opener);
    fireEvent.click(await screen.findByRole('button', { name: ACCOUNTS_PREFERENCE_COPY.open }));
    await screen.findByTestId('accounts-dialog');
    await frames();
    fireEvent.click(screen.getByText('close accounts'));
    await frames();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Preferences' })).toBeNull());
    await frames();
    expect(document.activeElement).toBe(opener);
  });

  it('Accounts opened by Settings… does not reopen Preferences on close', async () => {
    const onOpenChange = vi.fn();
    render(<Host accountsRequest={1} onOpenChange={onOpenChange} />);
    fireEvent.click(await screen.findByText('close accounts'));
    await frames();
    expect(onOpenChange).not.toHaveBeenCalledWith(true);
    expect(screen.queryByRole('dialog', { name: 'Preferences' })).toBeNull();
  });
});
