// @vitest-environment jsdom
// The planner notice (no planner confirmed working says so, with the next step) and where focus lands on open.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopAccountCli, DesktopAccountList, DesktopEngineSetup } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { ACCOUNTS_COPY as COPY, cliStatusLine, plannerLabel, plannerReadiness, plannerReadinessLine, type KeyTestResult } from './accountsCopy';
import { DesktopAccountsDialog } from './DesktopAccountsDialog';
import type { DesktopAccountsActions } from './desktopAccountsActions';
import type { AccountsKeyStore } from './useDesktopAccounts';

const cli = (id: DesktopAccountCli['id'], installed: boolean, signedIn: DesktopAccountCli['signedIn']): DesktopAccountCli => ({ id, installed, signedIn });
const CANT_TELL: DesktopAccountList = { clis: [cli('claude', true, 'unknown'), cli('codex', false, 'unknown'), cli('gemini', false, 'unknown'), cli('agy', false, 'unknown')] };
const setupWith = (chosen: DesktopEngineSetup['planner']['chosen'], choices: DesktopEngineSetup['planner']['choices'], extra: Partial<DesktopEngineSetup> = {}): DesktopEngineSetup => ({
  runtime: 'bundled', sandbox: 'ready', nativeModels: 'not-configured', planner: { chosen, choices }, keyUse: { openai: false, gemini: false }, ...extra,
});

function fakeHost(list: DesktopAccountList | 'pending', setup: DesktopEngineSetup) {
  const keys = { describe: vi.fn(async () => ({ ok: true as const, value: { providers: [] } })), test: vi.fn(), list: vi.fn(), get: vi.fn(), set: vi.fn(), forget: vi.fn() };
  const pendingList = new Promise<never>(() => undefined);
  const accounts = {
    list: vi.fn(async () => (list === 'pending' ? pendingList : { ok: true as const, value: list })),
    refresh: vi.fn(async () => (list === 'pending' ? pendingList : { ok: true as const, value: list })),
    signIn: vi.fn(), onChanged: vi.fn(() => () => undefined),
  };
  const engine = {
    status: vi.fn(async () => ({ ok: true as const, value: { state: 'stopped' as const } })), onChanged: vi.fn(() => () => undefined),
    start: vi.fn(), stop: vi.fn(), pairing: vi.fn(), configure: vi.fn(), startSandbox: vi.fn(),
    setup: vi.fn(async () => ({ ok: true as const, value: setup })),
  };
  const host = { window: { focus: () => undefined }, keys, engine, accounts } as unknown as PlatformHost;
  const store: AccountsKeyStore = { list: vi.fn(async () => (setup.planner.choices.includes('openai') ? ['openai' as const] : [])), set: vi.fn(async () => undefined), forget: vi.fn(async () => true) };
  const actions = {
    testProviderKey: vi.fn(async (): Promise<KeyTestResult | 'refused'> => 'ok'),
    signInCli: vi.fn(async () => true),
    configureEngine: vi.fn(async () => setupWith('codex-cli', setup.planner.choices)),
    startEngineSandbox: vi.fn(async () => setup),
  } satisfies DesktopAccountsActions;
  return { host, accounts, engine, store, actions };
}

const flush = () => act(async () => { for (let i = 0; i < 5; i += 1) await new Promise(resolve => setTimeout(resolve, 0)); });
async function mount(f: ReturnType<typeof fakeHost>) {
  render(<DesktopAccountsDialog open onOpenChange={vi.fn()} host={f.host} actions={f.actions} keyStore={f.store} />);
  await flush();
}
const notice = () => document.querySelector('[data-planner-notice]') as HTMLElement | null;

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('plannerReadiness', () => {
  const claudeOnly = { chosen: 'claude-cli' as const, choices: ['claude-cli' as const] };
  it('is ready only for a signed-in tool', () => {
    expect(plannerReadiness(claudeOnly, [cli('claude', true, 'yes')]).kind).toBe('ready');
    expect(plannerReadiness(claudeOnly, [cli('claude', true, 'unknown')])).toMatchObject({ kind: 'unconfirmed', reason: 'cant-tell', cli: 'claude' });
    expect(plannerReadiness(claudeOnly, [cli('claude', true, 'no')])).toMatchObject({ kind: 'unconfirmed', reason: 'not-signed-in' });
    expect(plannerReadiness(claudeOnly, [cli('claude', false, 'unknown')])).toMatchObject({ kind: 'unconfirmed', reason: 'cant-tell' });
    expect(plannerReadiness(claudeOnly, [cli('claude', false, 'no')])).toMatchObject({ kind: 'unconfirmed', reason: 'not-installed' });
    // No tool list (unreadable, or no accounts section): not confirmed.
    expect(plannerReadiness(claudeOnly, null)).toMatchObject({ kind: 'unconfirmed', reason: 'cant-tell' });
    // Still loading: no verdict yet.
    expect(plannerReadiness(claudeOnly, undefined).kind).toBe('checking');
  });
  it('offers only a signed-in tool to switch to, never a key planner', () => {
    const planner = { chosen: 'claude-cli' as const, choices: ['claude-cli' as const, 'codex-cli' as const, 'openai' as const] };
    expect(plannerReadiness(planner, [cli('claude', true, 'unknown'), cli('codex', true, 'yes')])).toMatchObject({ switchTo: 'codex-cli' });
    expect(plannerReadiness(planner, [cli('claude', true, 'unknown'), cli('codex', true, 'no')])).toMatchObject({ switchTo: null });
    expect(plannerReadiness({ chosen: null, choices: ['openai'] }, [])).toEqual({ kind: 'none', switchTo: null });
  });
  it('a key planner is flagged only when the provider refused its key', () => {
    const planner = { chosen: 'openai' as const, choices: ['openai' as const] };
    expect(plannerReadiness(planner, []).kind).toBe('ready');
    expect(plannerReadiness(planner, [], { openai: 'rejected' })).toMatchObject({ kind: 'unconfirmed', reason: 'key-refused' });
  });
  it('speaks plainly', () => {
    expect(cliStatusLine(cli('claude', true, 'unknown'))).toBe('Installed · Sign-in not confirmed');
    expect(plannerLabel('claude-cli', [cli('claude', true, 'unknown')])).toBe('Claude Code · sign-in not confirmed');
    const line = plannerReadinessLine(plannerReadiness({ chosen: 'claude-cli', choices: ['claude-cli'] }, [cli('claude', true, 'unknown')]));
    expect(line).toContain('can’t confirm Claude Code is signed in');
    expect(line).toContain('run claude once');
    expect(line).not.toMatch(/can.t tell|planner|CLI/i);
    expect(COPY.nativeModels['not-configured']).toBeNull();
  });
});

describe('DesktopAccountsDialog planner notice', () => {
  it('Claude Code chosen but sign-in not confirmed: says so, offers Check again, and changes nothing by itself', async () => {
    const f = fakeHost(CANT_TELL, setupWith('claude-cli', ['claude-cli']));
    await mount(f);
    const box = notice();
    expect(box?.getAttribute('data-planner-notice')).toBe('cant-tell');
    expect(box?.textContent).toContain('Ask is set to plan with Claude Code');
    // The person's choice stays selected, flagged.
    const select = screen.getByLabelText(COPY.plannerLabel) as HTMLSelectElement;
    expect(select.value).toBe('claude-cli');
    expect(select.getAttribute('data-planner-confirmed')).toBe('false');
    expect(select.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('option', { name: 'Claude Code · sign-in not confirmed' })).toBeTruthy();
    expect(f.actions.configureEngine).not.toHaveBeenCalled();
    const before = f.accounts.refresh.mock.calls.length;
    await act(async () => { fireEvent.click(within(box as HTMLElement).getByRole('button', { name: COPY.checkAgain })); });
    expect(f.accounts.refresh.mock.calls.length).toBe(before + 1);
  });

  it('a signed-in planner shows no notice and is not flagged', async () => {
    const f = fakeHost({ clis: [cli('claude', true, 'yes')] }, setupWith('claude-cli', ['claude-cli']));
    await mount(f);
    expect(notice()).toBeNull();
    expect((screen.getByLabelText(COPY.plannerLabel) as HTMLSelectElement).getAttribute('data-planner-confirmed')).toBe('true');
  });

  it('no notice while the tool list loads', async () => {
    const f = fakeHost('pending', setupWith('claude-cli', ['claude-cli']));
    await mount(f);
    expect(notice()).toBeNull();
  });

  it('a not-signed-in planner offers Sign in… with the person’s click', async () => {
    const f = fakeHost({ clis: [cli('claude', true, 'no')] }, setupWith('claude-cli', ['claude-cli']));
    await mount(f);
    expect(notice()?.getAttribute('data-planner-notice')).toBe('not-signed-in');
    await act(async () => { fireEvent.click(within(notice() as HTMLElement).getByRole('button', { name: COPY.signIn })); });
    await flush();
    expect(f.actions.signInCli).toHaveBeenCalledWith(expect.objectContaining({ type: 'click' }), 'claude');
    expect(within(notice() as HTMLElement).getByText(COPY.signInOpened)).toBeTruthy();
  });

  it('no planner at all says Ask can’t edit yet; a signed-in tool can be chosen with a click', async () => {
    const f = fakeHost({ clis: [cli('codex', true, 'yes')] }, setupWith(null, ['codex-cli', 'openai']));
    await mount(f);
    expect(notice()?.getAttribute('data-planner-notice')).toBe('none');
    expect(notice()?.textContent).toContain('Ask has no AI to plan with yet');
    expect(f.actions.configureEngine).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(notice() as HTMLElement).getByRole('button', { name: 'Use Codex' })); });
    await flush();
    expect(f.actions.configureEngine).toHaveBeenCalledWith(expect.objectContaining({ type: 'click' }), { planner: 'codex-cli' });
  });

  it('a key planner whose key the provider refused is flagged after Test', async () => {
    const f = fakeHost({ clis: [] }, setupWith('openai', ['openai'], { keyUse: { openai: true, gemini: false } }));
    f.actions.testProviderKey.mockResolvedValueOnce('rejected');
    await mount(f);
    expect(notice()).toBeNull();
    await act(async () => { fireEvent.click(within(document.querySelector('[data-key-row="openai"]') as HTMLElement).getByRole('button', { name: COPY.test })); });
    await flush();
    expect(notice()?.getAttribute('data-planner-notice')).toBe('key-refused');
  });
});

describe('DesktopAccountsDialog focus on open', () => {
  it('opens on the first useful control, not the close button', async () => {
    const f = fakeHost(CANT_TELL, setupWith('claude-cli', ['claude-cli']));
    await mount(f);
    const active = document.activeElement as HTMLElement;
    expect(active.getAttribute('aria-label') ?? '').not.toMatch(/close/i);
    // The planner's next step comes first when Ask has no confirmed planner.
    expect(active.textContent).toBe(COPY.checkAgain);
    expect(notice()?.contains(active)).toBe(true);
  });

  it('with a working planner, focus goes to the first key control', async () => {
    const f = fakeHost({ clis: [cli('claude', true, 'yes')] }, setupWith('claude-cli', ['claude-cli']));
    await mount(f);
    expect(document.activeElement).toBe(within(document.querySelector('[data-key-row="openai"]') as HTMLElement).getByLabelText('OpenAI API key'));
  });

  it('reopened with a slow tool list, focus still moves to the first useful control once the reads settle', async () => {
    const f = fakeHost(CANT_TELL, setupWith('claude-cli', ['claude-cli']));
    const props = { onOpenChange: vi.fn(), host: f.host, actions: f.actions, keyStore: f.store };
    const { rerender } = render(<DesktopAccountsDialog open {...props} />);
    await flush();
    rerender(<DesktopAccountsDialog open={false} {...props} />);
    await flush();
    let release: () => void = () => undefined;
    f.accounts.list.mockImplementationOnce(async () => { await new Promise<void>(resolve => { release = resolve; }); return { ok: true as const, value: CANT_TELL }; });
    rerender(<DesktopAccountsDialog open {...props} />);
    await flush();
    await act(async () => { release(); });
    await flush();
    const active = document.activeElement as HTMLElement;
    expect(active.hasAttribute('data-desktop-accounts')).toBe(false);
    expect(active.textContent).toBe(COPY.checkAgain);
  });

  it('closed before the first reads settle and reopened, the old reads do not count as loaded', async () => {
    const f = fakeHost(CANT_TELL, setupWith('claude-cli', ['claude-cli']));
    const props = { onOpenChange: vi.fn(), host: f.host, actions: f.actions, keyStore: f.store };
    const releases: (() => void)[] = [];
    f.accounts.list.mockImplementation(async () => { await new Promise<void>(resolve => { releases.push(resolve); }); return { ok: true as const, value: CANT_TELL }; });
    const { rerender } = render(<DesktopAccountsDialog open {...props} />);
    await flush();
    rerender(<DesktopAccountsDialog open={false} {...props} />);
    await flush();
    rerender(<DesktopAccountsDialog open {...props} />);
    await flush();
    // The first open's read settles late; the second open's is still out.
    await act(async () => { releases[0]!(); });
    await flush();
    expect((document.activeElement as HTMLElement | null)?.textContent).not.toBe(COPY.checkAgain);
    await act(async () => { releases[1]!(); });
    await flush();
    expect((document.activeElement as HTMLElement).textContent).toBe(COPY.checkAgain);
  });
});
