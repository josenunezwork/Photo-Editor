// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HostedAccessConfig } from '@/lib/hosted/config';
import type { HostedAccessGrant } from '@/lib/hosted/types';
import { TooltipProvider } from '@/ui/primitives';
import { BUTTON_DANGER_GHOST } from '@/ui/primitives/buttonStyles';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';

import { HostedAccessContext, type HostedAccessContextValue } from './HostedAccessContext';
import { HostedAccountButton } from './HostedAccountButton';


const config: HostedAccessConfig = {
  billingPriceLabel: '$9 / month',
  enabled: true,
  privacyUrl: 'https://privacy.test/policy',
  supabaseAnonKey: 'test-public-key-with-no-live-credential',
  supabaseUrl: 'https://supabase.hosted-ui.test',
  supportEmail: null,
  termsUrl: 'https://terms.test/terms',
  turnstileSiteKey: 'test-turnstile-site-key',
};

function grant(access: 'free' | 'paid'): HostedAccessGrant {
  return {
    access,
    activeFreeSeats: 4,
    expiresAt: '2030-01-01T00:00:00.000Z',
    freeSeatLimit: 10,
    granted: true,
    heartbeatIntervalSeconds: 30,
    leaseId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf18',
    requestId: 'request-account',
  };
}

function accessValue(overrides: Partial<HostedAccessContextValue> = {}): HostedAccessContextValue {
  return {
    billingBusy: null,
    config,
    deleteAccount: vi.fn(async () => true),
    deleteBusy: false,
    enabled: true,
    error: null,
    getSyncClient: null,
    grant: grant('free'),
    openBillingPortal: vi.fn(async () => undefined),
    retryAccess: vi.fn(async () => undefined),
    signOut: vi.fn(async () => undefined),
    signOutBusy: false,
    startCheckout: vi.fn(async () => undefined),
    userEmail: 'artist@gimpshop.test',
    userId: 'user-test-1',
    ...overrides,
  };
}

function renderAccount(value: HostedAccessContextValue) {
  return render(
    <HostedAccessContext.Provider value={value}>
      <TooltipProvider>
        <HostedAccountButton />
      </TooltipProvider>
    </HostedAccessContext.Provider>,
  );
}

async function clickWhenEnabled(user: ReturnType<typeof userEvent.setup>, element: HTMLElement) {
  await waitFor(() => expect((element as HTMLButtonElement).disabled).toBe(false));
  await user.click(element);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('HostedAccountButton account states', () => {
  it.each([
    ['hosted access is disabled', { enabled: false }],
    ['there is no current grant', { grant: null }],
  ] as const)('does not offer account actions when %s', (_label, override) => {
    const view = renderAccount(accessValue(override));

    expect(view.container.childElementCount).toBe(0);
    expect(screen.queryByRole('button', { name: /Hosted account/ })).toBeNull();
  });

  it('shows the free-seat snapshot, reports errors, and dispatches checkout only', async () => {
    const user = userEvent.setup();
    const access = accessValue();
    const view = renderAccount(access);

    const trigger = screen.getByRole('button', { name: 'Hosted account. Free seat.' });
    expect(trigger.className).toContain('text-[11px]');
    await clickWhenEnabled(user, trigger);
    expect(await screen.findByRole('dialog', { name: 'Hosted Account' })).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Hosted Account' }).innerHTML).not.toMatch(/text-\[(8|9|10)px\]/);
    expect(screen.getByText('Free active seat')).toBeTruthy();
    expect(screen.getByText('4 of 10 free seats active')).toBeTruthy();
    const checkout = screen.getByRole('button', { name: 'Review Pro options' });
    await clickWhenEnabled(user, checkout);

    expect(access.startCheckout).toHaveBeenCalledTimes(1);
    // An error raised by this popover's own checkout is alerted here.
    view.rerender(
      <HostedAccessContext.Provider value={{ ...access, error: 'Billing is temporarily unavailable.' }}>
        <TooltipProvider>
          <HostedAccountButton />
        </TooltipProvider>
      </HostedAccessContext.Provider>,
    );
    expect(screen.getByRole('alert').textContent).toBe('Billing is temporarily unavailable.');
    expect(access.openBillingPortal).not.toHaveBeenCalled();
    expect(screen.getByText(/current price, taxes, and renewal terms/i)).toBeTruthy();
  });

  it('shows paid admission and dispatches the billing portal instead of checkout', async () => {
    const user = userEvent.setup();
    const access = accessValue({ grant: grant('paid') });
    renderAccount(access);

    await clickWhenEnabled(user, screen.getByRole('button', { name: 'Hosted account. Pro subscriber.' }));
    expect(await screen.findByText('Pro access')).toBeTruthy();
    expect(screen.getByText('Guaranteed admission')).toBeTruthy();
    const manage = screen.getByRole('button', { name: 'Manage subscription' });
    await clickWhenEnabled(user, manage);

    expect(access.openBillingPortal).toHaveBeenCalledTimes(1);
    expect(access.startCheckout).not.toHaveBeenCalled();
    expect(screen.queryByText(/current price, taxes, and renewal terms/i)).toBeNull();
  });

  it('closes the account dialog and delegates sign-out without deleting local data itself', async () => {
    const user = userEvent.setup();
    const access = accessValue();
    renderAccount(access);

    await clickWhenEnabled(user, screen.getByRole('button', { name: 'Hosted account. Free seat.' }));
    const signOut = await screen.findByRole('button', { name: 'Sign out' });
    await clickWhenEnabled(user, signOut);

    expect(access.signOut).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Hosted Account' })).toBeNull());
    expect(access.deleteAccount).not.toHaveBeenCalled();
  });
});

describe('HostedAccountButton destructive confirmation', () => {
  it('requires both the matching email and local-files acknowledgement before deletion', async () => {
    const user = userEvent.setup();
    const access = accessValue();
    renderAccount(access);

    await clickWhenEnabled(user, screen.getByRole('button', { name: 'Hosted account. Free seat.' }));
    await clickWhenEnabled(user, await screen.findByRole('button', { name: 'Delete account' }));
    expect(await screen.findByRole('alertdialog', { name: 'Delete Hosted Account?' })).toBeTruthy();
    const confirm = screen.getByRole('button', { name: 'Permanently delete hosted account' });
    const email = screen.getByRole('textbox', { name: 'Type artist@gimpshop.test to confirm' });
    const acknowledgement = screen.getByRole('checkbox', {
      name: 'I understand local-only documents are not deleted automatically and will remain on this browser.',
    });

    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await user.type(email, 'wrong@gimpshop.test');
    await user.click(acknowledgement);
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(email, { target: { value: '  ARTIST@GIMPSHOP.TEST  ' } });
    await clickWhenEnabled(user, confirm);

    // Browsers sanitize surrounding whitespace from an email input; casing is
    // still preserved and the component must compare it case-insensitively.
    await waitFor(() => expect(access.deleteAccount).toHaveBeenCalledWith('ARTIST@GIMPSHOP.TEST'));
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Delete Hosted Account?' })).toBeNull());
  });

  it('keeps the destructive dialog open when account deletion is not confirmed by the boundary', async () => {
    const user = userEvent.setup();
    const deleteAccount = vi.fn(async () => false);
    const access = accessValue({ deleteAccount });
    renderAccount(access);

    await clickWhenEnabled(user, screen.getByRole('button', { name: 'Hosted account. Free seat.' }));
    await clickWhenEnabled(user, await screen.findByRole('button', { name: 'Delete account' }));
    const email = await screen.findByRole('textbox', { name: 'Type artist@gimpshop.test to confirm' });
    await user.type(email, 'artist@gimpshop.test');
    await user.click(screen.getByRole('checkbox', {
      name: 'I understand local-only documents are not deleted automatically and will remain on this browser.',
    }));
    await clickWhenEnabled(user, screen.getByRole('button', { name: 'Permanently delete hosted account' }));

    await waitFor(() => expect(deleteAccount).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('alertdialog', { name: 'Delete Hosted Account?' })).toBeTruthy();
  });

  it('locks every account exit while sign-out is already in progress', async () => {
    const user = userEvent.setup();
    const access = accessValue({ signOutBusy: true });
    renderAccount(access);

    await clickWhenEnabled(user, screen.getByRole('button', { name: 'Hosted account. Free seat.' }));
    expect((screen.getByRole('button', { name: 'Signing out…' }) as HTMLButtonElement).disabled).toBe(true);
    const deleteAccount = screen.getByRole('button', { name: 'Delete account' }) as HTMLButtonElement;
    expect(deleteAccount.disabled).toBe(true);
    // Red words at rest and the icon takes the text colour, not a red icon beside black words.
    expect(deleteAccount.className).toBe(`${BUTTON_DANGER_GHOST} ${DIALOG_ACTION_HEIGHT_CLASS} mr-auto`);
    expect(deleteAccount.querySelector('svg')!.getAttribute('class')).not.toContain('text-danger');
    expect(access.signOut).not.toHaveBeenCalled();
  });
});
