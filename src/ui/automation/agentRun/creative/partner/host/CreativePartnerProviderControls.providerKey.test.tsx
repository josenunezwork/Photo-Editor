// @vitest-environment jsdom
/**
 * ADR 0046 — what Ask's provider panel is allowed to tell the operator about
 * their own stored key, exercised against the *real* `providerKeyStore` over a
 * real (fake-indexeddb) database. Nothing here is mocked: the point of these
 * cases is the seam between the store's boolean/listing contract and the panel,
 * and a stubbed store would test the stub.
 *
 * Two failures are deliberately kept apart, because conflating them is the bug
 * these cases exist to prevent:
 *
 *   - a **failed delete** — the key may still be on the device, and the panel
 *     must keep showing it and say so;
 *   - a **failed read** — the panel knows nothing, and "No key stored" must
 *     never be presented as the answer without that qualification.
 *
 * The store is broken by taking IndexedDB away mid-test, which is how it breaks
 * for real (a revoked storage grant, an evicted origin, a private window that
 * refuses to open the database).
 */
import { IDBFactory } from 'fake-indexeddb';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { getProviderKey, setProviderKey } from '@/lib/library/providerKeyStore';
import type { CreativePartnerProviderControlsV1, CreativePartnerProviderViewV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { PROVIDER_KEY_CONTROL_COPY } from '@/ui/automation/agentRun/provider/providerKeyControlCopy';

import { CreativePartnerProviderControls } from './CreativePartnerProviderControls';

/**
 * Shaped like a key without being one. A real vendor prefix in committed source
 * is exactly what the build-time key-shape rule fails artifacts for, and a test
 * file is source too.
 */
const KEY = 'zzzz0000-1111-2222-3333-444455556666';

/** A storage layer that is present but refuses to open — the realistic failure. */
const UNREACHABLE_IDB = {
  open: () => {
    throw new Error('IndexedDB is unreachable in this browsing context.');
  },
} as unknown as IDBFactory;

let liveIdb: IDBFactory;

beforeEach(() => {
  liveIdb = new IDBFactory();
  vi.stubGlobal('indexedDB', liveIdb);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderControls(): void {
  const view: CreativePartnerProviderViewV1 = {
    available: true, failure: null, model: 'reviewed-model', provider: 'openai', review: null, route: 'model', status: 'idle',
  };
  const controls: CreativePartnerProviderControlsV1 = {
    approve: vi.fn(() => true), cancel: vi.fn(), getView: () => view, setProvider: vi.fn(), setRoute: vi.fn(), subscribe: () => () => undefined,
  };
  render(<CreativePartnerProviderControls assignment={creativeAssignmentViewFixtureV1({ execution: 'idle' })}
    controls={controls} mode="setup" onCancel={vi.fn()} sourceLabel="Photo" />);
}

const openaiState = (): string | null => screen.getByTestId('agent-browser-provider-state-openai-browser').textContent;
const summary = (): string | null => screen.getByTestId('agent-browser-provider-summary').textContent;

describe('Ask provider keys: what a failed Forget is allowed to look like', () => {
  it('keeps the key shown, names revocation, and never re-reads the store when Forget fails', async () => {
    await setProviderKey('openai', KEY);
    renderControls();
    await waitFor(() => { expect(openaiState()).toBe('Key stored'); });

    // Storage dies between the listing and the delete: `forgetProviderKey`
    // returns false, and a refresh — if one ran — would read as "no keys".
    vi.stubGlobal('indexedDB', UNREACHABLE_IDB);
    fireEvent.click(screen.getByTestId('agent-browser-provider-forget-openai-browser'));
    await screen.findByTestId('creative-partner-provider-key-forget-failed');

    // The delete failure is reported as a delete failure. An `unreadable`
    // notice here would mean the control refreshed after an unconfirmed delete —
    // the exact step that turns a surviving key into an absent-looking one.
    expect(screen.queryByTestId('creative-partner-provider-key-unreadable-failed')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('may still be stored on this device');
    expect(openaiState()).toBe('Key stored');
    expect(summary()).toBe(PROVIDER_KEY_CONTROL_COPY.storedCount(1));
    // Retrying stays possible: the affordance is not withdrawn by its own failure.
    expect(screen.queryByTestId('agent-browser-provider-forget-openai-browser')).not.toBeNull();

    // The durable truth the panel is claiming: the credential really is still there.
    vi.stubGlobal('indexedDB', liveIdb);
    expect(await getProviderKey('openai')).toBe(KEY);
  });

  it('re-reads the store after a delete the store confirmed', async () => {
    await setProviderKey('openai', KEY);
    renderControls();
    await waitFor(() => { expect(openaiState()).toBe('Key stored'); });

    fireEvent.click(screen.getByTestId('agent-browser-provider-forget-openai-browser'));

    await waitFor(() => { expect(openaiState()).toBe('No key'); });
    expect(summary()).toBe('No key stored');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(await getProviderKey('openai')).toBeNull();
  });
});

describe('Ask provider keys: an unreadable store is not an empty one', () => {
  it('names key status as unavailable when the listing could not be read at all', async () => {
    await setProviderKey('openai', KEY);
    vi.stubGlobal('indexedDB', UNREACHABLE_IDB);

    renderControls();
    await screen.findByTestId('creative-partner-provider-key-unreadable-failed');

    expect(summary()).toBe(PROVIDER_KEY_CONTROL_COPY.summaryUnavailable);
    expect(openaiState()).toBe(PROVIDER_KEY_CONTROL_COPY.rowUnavailable);
    expect(screen.getByRole('alert').textContent).toContain('could not be read');
    // A read failure is never dressed up as a delete failure either.
    expect(screen.queryByTestId('creative-partner-provider-key-forget-failed')).toBeNull();

    // And it was never true: the key is still there the moment storage returns.
    vi.stubGlobal('indexedDB', liveIdb);
    expect(await getProviderKey('openai')).toBe(KEY);
  });

  it('reports a rejected paste as an update failure, not as a missing store', async () => {
    renderControls();
    await waitFor(() => { expect(openaiState()).toBe('No key'); });

    vi.stubGlobal('indexedDB', UNREACHABLE_IDB);
    fireEvent.change(screen.getByTestId('agent-browser-provider-key-openai-browser'), { target: { value: KEY } });
    fireEvent.click(screen.getByTestId('agent-browser-provider-save-openai-browser'));

    await screen.findByTestId('creative-partner-provider-key-update-failed');
    expect(screen.queryByTestId('creative-partner-provider-key-unreadable-failed')).toBeNull();
    expect(screen.queryByTestId('creative-partner-provider-key-forget-failed')).toBeNull();
  });
});
