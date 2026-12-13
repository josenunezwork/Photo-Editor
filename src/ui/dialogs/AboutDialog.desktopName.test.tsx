// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ value: { keys: {} as object | null, accounts: null } }));
vi.mock('@/lib/platform/host/platformHost', () => ({ getPlatformHost: () => host.value }));
vi.stubGlobal('__APP_VERSION__', '0');
vi.stubGlobal('__BUILD_SHA__', '0');
import { AboutDialog } from './AboutDialog';

afterEach(cleanup);

describe('About dialog name', () => {
  it('says GIMPshop on desktop', () => {
    host.value = { keys: {}, accounts: null };
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'GIMPshop' })).toBeTruthy();
    expect(screen.queryByText(/GIMPshop Web/)).toBeNull();
  });
  it('keeps About GIMPshop Web on the web', () => {
    host.value = { keys: null, accounts: null };
    render(<AboutDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'About GIMPshop Web' })).toBeTruthy();
  });
});
