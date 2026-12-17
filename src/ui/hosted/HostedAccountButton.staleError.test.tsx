// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HostedAccessConfig } from '@/lib/hosted/config';
import type { HostedAccessGrant } from '@/lib/hosted/types';
import { TooltipProvider } from '@/ui/primitives';

import { HostedAccessContext, type HostedAccessContextValue } from './HostedAccessContext';
import { HostedAccountButton } from './HostedAccountButton';

// The gate exposes one shared `error`. Each surface (account popover, delete
// dialog) must only alert errors raised after it opened, never one left over
// from the other surface.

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

const paidGrant: HostedAccessGrant = {
  access: 'paid',
  activeFreeSeats: 4,
  expiresAt: '2030-01-01T00:00:00.000Z',
  freeSeatLimit: 10,
  granted: true,
  heartbeatIntervalSeconds: 30,
  leaseId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf18',
  requestId: 'request-account',
};

function accessValue(overrides: Partial<HostedAccessContextValue> = {}): HostedAccessContextValue {
  return {
    billingBusy: null,
    config,
    deleteAccount: vi.fn(async () => false),
    deleteBusy: false,
    enabled: true,
    error: null,
    getSyncClient: null,
    grant: paidGrant,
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

function tree(value: HostedAccessContextValue) {
  return (
    <HostedAccessContext.Provider value={value}>
      <TooltipProvider>
        <HostedAccountButton />
      </TooltipProvider>
    </HostedAccessContext.Provider>
  );
}

async function clickWhenEnabled(user: ReturnType<typeof userEvent.setup>, element: HTMLElement) {
  await waitFor(() => expect((element as HTMLButtonElement).disabled).toBe(false));
  await user.click(element);
}

async function openDeleteDialog(user: ReturnType<typeof userEvent.setup>) {
  await clickWhenEnabled(user, screen.getByRole('button', { name: 'Hosted account. Pro subscriber.' }));
  await clickWhenEnabled(user, await screen.findByRole('button', { name: 'Delete account' }));
  return screen.findByRole('alertdialog', { name: 'Delete Hosted Account?' });
}

async function confirmDelete(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByRole('textbox', { name: 'Type artist@gimpshop.test to confirm' }), 'artist@gimpshop.test');
  await user.click(screen.getByRole('checkbox', {
    name: 'I understand local-only documents are not deleted automatically and will remain on this browser.',
  }));
  await clickWhenEnabled(user, screen.getByRole('button', { name: 'Permanently delete hosted account' }));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('HostedAccountButton stale shared error', () => {
  it('does not alert an earlier billing failure inside the delete dialog, but alerts its own failure', async () => {
    const user = userEvent.setup();
    const access = accessValue({ error: 'Billing failed' });
    const view = render(tree(access));

    await openDeleteDialog(user);
    expect(screen.queryByRole('alert')).toBeNull();

    await confirmDelete(user);
    await waitFor(() => expect(access.deleteAccount).toHaveBeenCalledTimes(1));
    view.rerender(tree({ ...access, error: 'Account deletion failed.' }));

    expect(screen.getByRole('alert').textContent).toBe('Account deletion failed.');
  });

  it('alerts a delete failure even when it repeats the text present at open', async () => {
    const user = userEvent.setup();
    const message = 'Reconnect to hosted access before deleting this account.';
    const access = accessValue({ error: message });
    const view = render(tree(access));

    await openDeleteDialog(user);
    expect(screen.queryByRole('alert')).toBeNull();

    // The gate sets the identical string again; React would bail out of that
    // update, so the surface's own action must be what un-hides it.
    await confirmDelete(user);
    await waitFor(() => expect(access.deleteAccount).toHaveBeenCalledTimes(1));
    view.rerender(tree({ ...access }));

    expect(screen.getByRole('alert').textContent).toBe(message);
  });

  it('does not alert an earlier delete failure in the account popover, but alerts its own billing failure', async () => {
    const user = userEvent.setup();
    const access = accessValue({ error: 'Account deletion failed.' });
    const view = render(tree(access));

    await clickWhenEnabled(user, screen.getByRole('button', { name: 'Hosted account. Pro subscriber.' }));
    expect(await screen.findByRole('dialog', { name: 'Hosted Account' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();

    await clickWhenEnabled(user, screen.getByRole('button', { name: 'Manage subscription' }));
    expect(access.openBillingPortal).toHaveBeenCalledTimes(1);
    view.rerender(tree({ ...access, error: 'Billing failed' }));

    expect(screen.getByRole('alert').textContent).toBe('Billing failed');
  });

  it('alerts a billing failure that arrives while the popover is open', async () => {
    const user = userEvent.setup();
    const access = accessValue();
    const view = render(tree(access));

    await clickWhenEnabled(user, screen.getByRole('button', { name: 'Hosted account. Pro subscriber.' }));
    expect(await screen.findByRole('dialog', { name: 'Hosted Account' })).toBeTruthy();
    view.rerender(tree({ ...access, error: 'Billing failed' }));

    expect(screen.getByRole('alert').textContent).toBe('Billing failed');
  });
});
