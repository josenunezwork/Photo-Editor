// The `accounts` section through the router: list, refresh, sign-in, and the re-probe on focus after a sign-in click.

import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { on: () => undefined, removeListener: () => undefined } }));

import type { DesktopAccountList } from '../../../src/lib/platform/host/desktopBridgeContract';
import type { CliAccounts } from '../cliAccounts';
import { createRoute, type AppWindowLike, type InvokeEventLike } from '../ipcRouter';
import { createSection, SIGN_IN_REPROBE_WINDOW_MS } from './accounts';

const signedOut: DesktopAccountList = { clis: [
  { id: 'claude', installed: true, version: '2.1.340', signedIn: 'no' },
  { id: 'codex', installed: true, version: '0.174.0', signedIn: 'yes' },
  { id: 'gemini', installed: false, signedIn: 'unknown' },
  { id: 'agy', installed: true, version: '1.5.29', signedIn: 'unknown' },
] };
const signedIn: DesktopAccountList = { clis: signedOut.clis.map(cli => (cli.id === 'claude' ? { ...cli, signedIn: 'yes' as const } : cli)) };

function setup() {
  let clock = 1_000_000;
  let state = signedOut;
  const probes = { count: 0 }, asked: string[] = [];
  const emitted: [string, unknown][] = [];
  const focusListeners = new Set<() => void>();
  const accounts: CliAccounts & { signIns: string[]; stopped: number } = {
    signIns: [],
    stopped: 0,
    list: () => { probes.count += 1; return Promise.resolve(state); },
    one: (id) => { asked.push(id); return Promise.resolve(state.clis.find(cli => cli.id === id)!); },
    signIn: (id) => { accounts.signIns.push(id); return Promise.resolve(); },
    stop: () => { accounts.stopped += 1; return Promise.resolve(); },
  };
  const section = createSection(
    { emit: (event: string, payload: unknown) => emitted.push([event, payload]), userDataPath: '/data', isSmoke: false } as never,
    {
      accounts,
      onAppFocus: (listener) => { focusListeners.add(listener); return () => { focusListeners.delete(listener); }; },
      now: () => clock,
    },
  );
  const frame = { url: 'gimpshop://app/index.html', parent: null };
  const window = {
    webContents: { mainFrame: frame, send: () => undefined, isDestroyed: () => false },
    isDestroyed: () => false, isMinimized: () => false, restore: () => undefined, show: () => undefined, focus: () => undefined,
  } as AppWindowLike;
  const route = createRoute({ getWindow: () => window, sections: { names: ['window', 'accounts'], sections: new Map([['accounts', section]]) } });
  const trusted: InvokeEventLike = { sender: window.webContents, senderFrame: frame };
  const call = (channel: string, payload: unknown) => route(channel, trusted, payload);
  const focus = async () => {
    for (const listener of focusListeners) listener();
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  return {
    section, call, focus, accounts, asked, probes, emitted, focusListeners,
    advance: (ms: number) => { clock += ms; },
    setState: (next: DesktopAccountList) => { state = next; },
  };
}

describe('accounts section', () => {
  it('says what pays for claude only to a page that asks, and looks it up anew each time', async () => {
    const s = setup(), paid = (paidBy: 'plan' | 'billed'): DesktopAccountList => ({ clis: signedIn.clis.map(cli => (cli.id === 'claude' ? { ...cli, paidBy } : cli)) });
    s.setState(paid('plan'));
    expect(await s.call('accounts.list', {})).toEqual({ ok: true, value: signedIn });
    expect(await s.call('accounts.list', { refusals: true })).toEqual({ ok: true, value: signedIn });
    expect(await s.call('accounts.list', { signIns: true })).toEqual({ ok: true, value: { clis: [paid('plan').clis.find(({ id }) => id === 'claude')] } });
    s.setState(paid('billed'));
    expect(await s.call('accounts.list', { signIns: true })).toMatchObject({ ok: true, value: { clis: [{ id: 'claude', paidBy: 'billed' }] } });
    expect([s.asked, s.probes.count]).toEqual([['claude', 'claude'], 1]);
  });

  it('says where a tool was refused only to a page that asks, so an older page can still read the list', async () => {
    const s = setup();
    const refused: DesktopAccountList = { clis: signedOut.clis.map(cli => (cli.id === 'gemini' ? { ...cli, refusedAt: '~/shared' } : cli)) };
    s.setState(refused);
    s.section.start?.();
    expect(await s.call('accounts.list', {})).toEqual({ ok: true, value: signedOut });
    await s.call('accounts.signIn', { id: 'claude' });
    await s.focus();
    expect(s.emitted).toEqual([]);
    s.setState({ clis: refused.clis.map(cli => (cli.id === 'claude' ? { ...cli, signedIn: 'yes' as const } : cli)) });
    await s.focus();
    expect(s.emitted.splice(0)).toEqual([['accounts.changed', signedIn]]);
    s.setState(refused);
    expect(await s.call('accounts.refresh', { refusals: true })).toEqual({ ok: true, value: refused });
    s.setState(signedOut);
    await s.focus();
    s.setState(refused);
    await s.focus();
    expect(s.emitted.map(([, payload]) => payload)).toEqual([signedOut, refused]);
    expect(await s.call('accounts.refresh', {})).toEqual({ ok: true, value: signedOut });
  });

  it('list probes once and then answers the last probe; refresh probes again', async () => {
    const s = setup();
    expect(await s.call('accounts.list', {})).toEqual({ ok: true, value: signedOut });
    expect(await s.call('accounts.list', {})).toEqual({ ok: true, value: signedOut });
    expect(s.probes.count).toBe(1);
    s.setState(signedIn);
    expect(await s.call('accounts.refresh', {})).toEqual({ ok: true, value: signedIn });
    expect(s.probes.count).toBe(2);
  });

  it('signIn passes the contract id through and answers null; an unknown id never reaches it', async () => {
    const s = setup();
    expect(await s.call('accounts.signIn', { id: 'claude' })).toEqual({ ok: true, value: null });
    expect(await s.call('accounts.signIn', { id: 'bash' })).toEqual({ ok: false, code: 'bad-request' });
    expect(await s.call('accounts.signIn', { id: 'claude', argv: ['x'] })).toEqual({ ok: false, code: 'bad-request' });
    expect(s.accounts.signIns).toEqual(['claude']);
  });

  it('focus with no sign-in click probes nothing', async () => {
    const s = setup();
    s.section.start?.();
    await s.call('accounts.list', {});
    await s.focus();
    expect(s.probes.count).toBe(1);
    expect(s.emitted).toEqual([]);
  });

  it('a focus 1 minute after the click re-probes and emits accounts.changed once', async () => {
    const s = setup();
    s.section.start?.();
    await s.call('accounts.list', {});
    await s.call('accounts.signIn', { id: 'claude' });
    s.setState(signedIn);
    s.advance(60_000);
    await s.focus();
    expect(s.probes.count).toBe(2);
    expect(s.emitted).toEqual([['accounts.changed', signedIn]]);
    // Nothing changed since: another focus re-probes but emits nothing more.
    await s.focus();
    expect(s.probes.count).toBe(3);
    expect(s.emitted).toHaveLength(1);
  });

  it('a focus 16 minutes after the click does not re-probe', async () => {
    const s = setup();
    s.section.start?.();
    await s.call('accounts.list', {});
    await s.call('accounts.signIn', { id: 'codex' });
    s.setState(signedIn);
    s.advance(16 * 60_000);
    expect(16 * 60_000).toBeGreaterThan(SIGN_IN_REPROBE_WINDOW_MS);
    await s.focus();
    expect(s.probes.count).toBe(1);
    expect(s.emitted).toEqual([]);
  });

  it('a failed signIn starts no re-probe window', async () => {
    const s = setup();
    s.section.start?.();
    await s.call('accounts.list', {});
    s.accounts.signIn = () => Promise.reject(Object.assign(new Error('x'), { desktopCode: 'not-found' }));
    expect(await s.call('accounts.signIn', { id: 'gemini' })).toEqual({ ok: false, code: 'not-found' });
    await s.focus();
    expect(s.probes.count).toBe(1);
  });

  it('stop unsubscribes from focus and removes sign-in folders', async () => {
    const s = setup();
    s.section.start?.();
    expect(s.focusListeners.size).toBe(1);
    await s.section.stop?.();
    expect(s.focusListeners.size).toBe(0);
    expect(s.accounts.stopped).toBe(1);
  });
});
