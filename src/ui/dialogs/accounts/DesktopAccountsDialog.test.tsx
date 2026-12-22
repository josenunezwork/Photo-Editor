// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopAccountList, DesktopEngineSetup } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { ACCOUNTS_COPY as COPY, HELPER_STATE_COPY, KEY_TEST_COPY, SANDBOX_COPY, plannerReadinessLine, type KeyTestResult } from './accountsCopy';
import { DesktopAccountsDialog } from './DesktopAccountsDialog';
import type { DesktopAccountsActions } from './desktopAccountsActions';
import type { AccountsKeyStore } from './useDesktopAccounts';

const current = vi.hoisted(() => ({ host: null as unknown }));
vi.mock('@/lib/platform/host/platformHost', () => ({ getPlatformHost: () => current.host }));

/** A synthetic, never-real key. */
const FAKE_KEY = 'synthetic-invalid-key-for-tests-0000';

const LIST: DesktopAccountList = { clis: [
  { id: 'claude', installed: true, version: '2.1.340', signedIn: 'yes' },
  { id: 'codex', installed: true, version: '0.9.1', signedIn: 'no' },
  { id: 'gemini', installed: true, signedIn: 'unknown' },
  { id: 'agy', installed: false, signedIn: 'unknown' },
] };

const SETUP: DesktopEngineSetup = {
  runtime: 'bundled', sandbox: 'stopped', nativeModels: 'not-configured',
  planner: { chosen: null, choices: ['claude-cli', 'codex-cli', 'openai'] }, keyUse: { openai: false, gemini: false },
};

function fakeHost(options: { accounts?: boolean; setup?: boolean; saved?: Array<'openai' | 'gemini'> } = {}) {
  let emit = null as ((list: DesktopAccountList) => void) | null;
  const saved = new Set<'openai' | 'gemini'>(options.saved ?? ['openai']);
  const keys = {
    describe: vi.fn(async () => ({ ok: true as const, value: { providers: [...saved].map(provider => ({ provider, hint: '0000' })) } })),
    test: vi.fn(), list: vi.fn(), get: vi.fn(), set: vi.fn(), forget: vi.fn(),
  };
  const accounts = {
    list: vi.fn(async () => ({ ok: true as const, value: LIST })),
    refresh: vi.fn(async () => ({ ok: true as const, value: LIST })),
    signIn: vi.fn(),
    onChanged: vi.fn((listener: (list: DesktopAccountList) => void) => { emit = listener; return () => { emit = null; }; }),
  };
  const engine = {
    status: vi.fn(async () => ({ ok: true as const, value: { state: 'running' as const } })),
    onChanged: vi.fn(() => () => undefined),
    start: vi.fn(), stop: vi.fn(), pairing: vi.fn(), configure: vi.fn(), startSandbox: vi.fn(),
    setup: vi.fn(async () => (options.setup === false ? { ok: false as const, code: 'unavailable' as const } : { ok: true as const, value: SETUP })),
  };
  const host = {
    window: { focus: () => undefined }, keys, engine, accounts: options.accounts === false ? null : accounts,
  } as unknown as PlatformHost;
  const store: AccountsKeyStore & { list: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn>; forget: ReturnType<typeof vi.fn> } = {
    list: vi.fn(async () => [...saved]),
    set: vi.fn(async (provider: 'openai' | 'gemini') => { saved.add(provider); }),
    forget: vi.fn(async (provider: 'openai' | 'gemini') => { saved.delete(provider); return true; }),
  };
  const actions = {
    testProviderKey: vi.fn(async (): Promise<KeyTestResult | 'refused'> => 'ok'),
    signInCli: vi.fn(async () => true),
    configureEngine: vi.fn(async () => ({ ...SETUP, keyUse: { openai: true, gemini: false } })),
    startEngineSandbox: vi.fn(async () => ({ ...SETUP, sandbox: 'ready' as const })),
  } satisfies DesktopAccountsActions;
  return { host, keys, accounts, engine, store, actions, emit: (list: DesktopAccountList) => act(async () => { emit?.(list); }) };
}

const flush = () => act(async () => { for (let i = 0; i < 5; i += 1) await new Promise(resolve => setTimeout(resolve, 0)); });

async function mount(f: ReturnType<typeof fakeHost>) {
  current.host = f.host;
  const view = render(<DesktopAccountsDialog open onOpenChange={vi.fn()} host={f.host} actions={f.actions} keyStore={f.store} />);
  await flush();
  return view;
}

const row = (selector: string) => document.querySelector(selector) as HTMLElement;

afterEach(() => { cleanup(); current.host = null; vi.clearAllMocks(); });

describe('DesktopAccountsDialog', () => {
  it('orders the sections Image engine, AI tools, API keys, and points a refused key below', async () => {
    await mount(fakeHost());
    expect([...document.querySelectorAll('[data-accounts-section]')].map(section => section.querySelector('h3')?.textContent))
      .toEqual(['Image engine', 'AI tools', 'API keys']);
    expect(plannerReadinessLine({ kind: 'unconfirmed', planner: 'openai', reason: 'key-refused', cli: null, switchTo: null })).toContain('Save a new key below.');
  });

  it('renders key, AI tool and engine rows from the shell', async () => {
    await mount(fakeHost());
    expect(within(row('[data-key-row="openai"]')).getByTitle('Saved · ends in 0000')).toBeTruthy();
    expect(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.test })).toBeTruthy();
    expect(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.forget })).toBeTruthy();
    expect(within(row('[data-key-row="gemini"]')).getByLabelText('Google Gemini API key')).toBeTruthy();
    expect(within(row('[data-cli-row="claude"]')).getByTitle('Installed · Signed in')).toBeTruthy();
    expect(within(row('[data-cli-row="codex"]')).getByRole('button', { name: COPY.signIn })).toBeTruthy();
    expect(within(row('[data-cli-row="gemini"]')).getByRole('button', { name: COPY.checkAgain })).toBeTruthy();
    expect(within(row('[data-cli-row="agy"]')).getByText(COPY.notInstalled)).toBeTruthy();
    expect(screen.getByText(HELPER_STATE_COPY.stopped)).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.startSandbox })).toBeTruthy();
    // Mac GPU models not set up needs nothing from the person, so nothing shows.
    expect(document.querySelector('[data-engine-native]')).toBeNull();
    expect(screen.getByRole('option', { name: 'OpenAI API key · costs per request' })).toBeTruthy();
    // The key-use switch shows the shell's value, off.
    expect(screen.getByRole('switch', { name: COPY.keyUse }).getAttribute('aria-checked')).toBe('false');
    // The name is the label alone; the cost is the muted second line, read as the switch's description.
    const keyUse = screen.getByRole('switch', { name: 'Let the image engine use this key' });
    const spend = document.getElementById(keyUse.getAttribute('aria-describedby')!);
    expect(spend?.textContent).toBe('It can then spend with this key: on image generation, and on planning and review when Ask plans with it.');
    expect(spend?.className.split(' ')).toEqual(expect.arrayContaining(['block', 'text-[11px]', 'text-muted']));
    // Drawn as a Preferences switch row, indented past the name column so it reads as belonging to this key.
    expect(keyUse.parentElement?.firstElementChild).toBe(keyUse);
    expect(keyUse.parentElement?.className.split(' ')).toContain('pl-[120px]');
  });

  it('speaks plainly: no versions, a next step for Can’t tell, not-signed-in planners marked, no Terminal command by default', async () => {
    await mount(fakeHost());
    const body = document.body.textContent ?? '';
    expect(body).not.toMatch(/v\d+\.\d+/);
    expect(within(row('[data-cli-row="gemini"]')).getByText('Open Terminal and run gemini once to sign in.')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Codex · not signed in' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Claude Code' })).toBeTruthy();
    expect(SANDBOX_COPY['not-installed']).not.toMatch(/brew|docker|Colima|sandbox/i);
    expect(Object.values(SANDBOX_COPY).join(' ')).not.toMatch(/sandbox/i);
    expect(Object.values(HELPER_STATE_COPY).join(' ')).not.toMatch(/brew|docker|Colima|sandbox/i);
  });

  it.each(Object.entries(HELPER_STATE_COPY))('names the helper row in the name column when it is %s', async (sandbox, words) => {
    const f = fakeHost();
    f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...SETUP, sandbox: sandbox as DesktopEngineSetup['sandbox'] } });
    await mount(f);
    const line = row(`[data-engine-sandbox="${sandbox}"]`).firstElementChild!;
    expect(line.firstElementChild?.textContent).toBe('Cut-out helper');
    expect(line.firstElementChild?.className.split(' ')).toContain('w-28');
    expect(within(line as HTMLElement).getByText(words)).toBeTruthy();
  });

  it('a missing cut-out helper explains itself and keeps the install command behind How to install', async () => {
    const f = fakeHost();
    f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...SETUP, sandbox: 'not-installed' as const } });
    await mount(f);
    const sandboxRow = row('[data-engine-sandbox="not-installed"]');
    expect(within(sandboxRow).getByText(HELPER_STATE_COPY['not-installed'])).toBeTruthy();
    const details = sandboxRow.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(within(details).getByText(COPY.sandboxHowTo)).toBeTruthy();
  });

  it('a missing cut-out helper offers Check again, which re-reads only the engine setup and shows Start Cut-out Helper', async () => {
    const f = fakeHost();
    f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...SETUP, sandbox: 'not-installed' as const } });
    await mount(f);
    const reads = f.engine.setup.mock.calls.length;
    const describes = f.keys.describe.mock.calls.length;
    const lists = f.accounts.list.mock.calls.length + f.accounts.refresh.mock.calls.length;
    let answer = null as ((value: { ok: true; value: DesktopEngineSetup }) => void) | null;
    f.engine.setup.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    const button = within(row('[data-engine-sandbox="not-installed"]')).getByRole('button', { name: COPY.checkAgain }) as HTMLButtonElement;
    // Check again sits right of the sentence, as Start Cut-out Helper does; How to install stays full width below it.
    expect(button.previousElementSibling?.textContent).toBe(HELPER_STATE_COPY['not-installed']);
    expect(button.nextElementSibling?.tagName).toBe('DETAILS');
    await act(async () => { fireEvent.click(button); });
    expect(f.engine.setup.mock.calls.length).toBe(reads + 1);
    const busy = within(row('[data-engine-sandbox="not-installed"]')).getByRole('button', { name: COPY.checking }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    await act(async () => { answer?.({ ok: true, value: { ...SETUP, sandbox: 'stopped' } }); });
    await flush();
    expect(document.querySelector('[data-engine-sandbox="not-installed"]')).toBeNull();
    expect(within(row('[data-engine-sandbox="stopped"]')).getByRole('button', { name: COPY.startSandbox })).toBeTruthy();
    expect(f.keys.describe.mock.calls.length).toBe(describes);
    expect(f.accounts.list.mock.calls.length + f.accounts.refresh.mock.calls.length).toBe(lists);
  });

  it('a failed Check again says so in the row', async () => {
    const f = fakeHost();
    f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...SETUP, sandbox: 'not-installed' as const } });
    await mount(f);
    f.engine.setup.mockResolvedValueOnce({ ok: false as const, code: 'unavailable' as const } as never);
    await act(async () => { fireEvent.click(within(row('[data-engine-sandbox="not-installed"]')).getByRole('button', { name: COPY.checkAgain })); });
    await flush();
    const sandboxRow = row('[data-engine-sandbox="not-installed"]');
    expect(within(sandboxRow).getByRole('status').textContent).toBe(COPY.sandboxCheckFailed);
    expect((within(sandboxRow).getByRole('button', { name: COPY.checkAgain }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a stale Check again reply does not overwrite a newer planner', async () => {
    const f = fakeHost();
    f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...SETUP, sandbox: 'not-installed' as const } });
    f.actions.configureEngine.mockResolvedValue({ ...SETUP, sandbox: 'not-installed', planner: { chosen: 'claude-cli', choices: SETUP.planner.choices } } as never);
    await mount(f);
    let answer = null as ((value: { ok: true; value: DesktopEngineSetup }) => void) | null;
    f.engine.setup.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    await act(async () => { fireEvent.click(within(row('[data-engine-sandbox="not-installed"]')).getByRole('button', { name: COPY.checkAgain })); });
    await act(async () => { fireEvent.change(screen.getByLabelText(COPY.plannerLabel), { target: { value: 'claude-cli' } }); });
    await flush();
    expect((screen.getByLabelText(COPY.plannerLabel) as HTMLSelectElement).value).toBe('claude-cli');
    // The read started before the switch answers with the old planner (none chosen); it is dropped.
    await act(async () => { answer?.({ ok: true, value: { ...SETUP, sandbox: 'not-installed' } }); });
    await flush();
    expect((screen.getByLabelText(COPY.plannerLabel) as HTMLSelectElement).value).toBe('claude-cli');
  });

  it('never fills the key field from a reply, and the key leaves the page once saved', async () => {
    const f = fakeHost({ saved: [] });
    const view = await mount(f);
    const field = within(row('[data-key-row="openai"]')).getByLabelText('OpenAI API key') as HTMLInputElement;
    expect(field.value).toBe('');
    expect(field.type).toBe('password');
    fireEvent.change(field, { target: { value: FAKE_KEY } });
    expect(field.value).toBe(FAKE_KEY);
    await act(async () => { fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.save })); });
    await flush();
    expect(f.store.set).toHaveBeenCalledWith('openai', FAKE_KEY);
    expect(view.container.ownerDocument.body.innerHTML).not.toContain(FAKE_KEY);
    for (const input of document.querySelectorAll('input')) expect(input.value).not.toContain(FAKE_KEY);
    expect(within(row('[data-key-row="openai"]')).getByTitle('Saved · ends in 0000')).toBeTruthy();
    // Forget, then the field is empty again: nothing refills it.
    fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.forget }));
    await act(async () => { fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.forget })); });
    await flush();
    expect(f.store.forget).toHaveBeenCalledWith('openai');
    expect(f.store.forget).toHaveBeenCalledTimes(1);
    expect((within(row('[data-key-row="openai"]')).getByLabelText('OpenAI API key') as HTMLInputElement).value).toBe('');
  });

  it('a failed save still empties the field and says so', async () => {
    const f = fakeHost({ saved: [] });
    f.store.set.mockRejectedValueOnce(new Error('refused'));
    await mount(f);
    const field = within(row('[data-key-row="gemini"]')).getByLabelText('Google Gemini API key') as HTMLInputElement;
    fireEvent.change(field, { target: { value: FAKE_KEY } });
    await act(async () => { fireEvent.submit(field.form as HTMLFormElement); });
    await flush();
    expect(document.body.innerHTML).not.toContain(FAKE_KEY);
    expect(screen.getByText(COPY.saveFailed)).toBeTruthy();
  });

  it.each(Object.entries(KEY_TEST_COPY))('Test shows %s', async (result, words) => {
    const f = fakeHost();
    f.actions.testProviderKey.mockResolvedValueOnce(result as KeyTestResult);
    await mount(f);
    await act(async () => { fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.test })); });
    await flush();
    expect(f.actions.testProviderKey).toHaveBeenCalledWith(expect.objectContaining({ type: 'click' }), 'openai');
    expect(screen.getByText(words)).toBeTruthy();
  });

  it('Sign in hands the person’s click to the action', async () => {
    const f = fakeHost();
    await mount(f);
    await act(async () => { fireEvent.click(within(row('[data-cli-row="codex"]')).getByRole('button', { name: COPY.signIn })); });
    await flush();
    expect(f.actions.signInCli).toHaveBeenCalledTimes(1);
    expect(f.actions.signInCli).toHaveBeenCalledWith(expect.objectContaining({ type: 'click' }), 'codex');
    expect(screen.getByText(COPY.signInOpened)).toBeTruthy();
  });

  it('accounts.changed updates a row', async () => {
    const f = fakeHost();
    await mount(f);
    await f.emit({ clis: LIST.clis.map(cli => (cli.id === 'codex' ? { ...cli, signedIn: 'yes' as const } : cli)) });
    expect(within(row('[data-cli-row="codex"]')).getByTitle('Installed · Signed in')).toBeTruthy();
    expect(within(row('[data-cli-row="codex"]')).queryByRole('button', { name: COPY.signIn })).toBeNull();
  });

  it('the key switch and sandbox go through the actions with the click; a running engine says restart', async () => {
    const f = fakeHost();
    await mount(f);
    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: COPY.keyUse })); });
    await flush();
    expect(f.actions.configureEngine).toHaveBeenCalledWith(expect.objectContaining({ type: 'click' }), { keyUse: { provider: 'openai', allowed: true } });
    expect(screen.getByRole('switch', { name: COPY.keyUse }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(COPY.restartToUse)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.startSandbox })); });
    await flush();
    expect(f.actions.startEngineSandbox).toHaveBeenCalledWith(expect.objectContaining({ type: 'click' }));
    expect(screen.getByText(HELPER_STATE_COPY.ready)).toBeTruthy();
    // No channel was called directly.
    expect(f.engine.configure).not.toHaveBeenCalled();
    expect(f.engine.startSandbox).not.toHaveBeenCalled();
    expect(f.keys.test).not.toHaveBeenCalled();
  });

  it('Forget turns the engine key switch off for that provider', async () => {
    const f = fakeHost();
    f.engine.setup.mockImplementation(async () => ({ ok: true as const, value: { ...SETUP, keyUse: { openai: true, gemini: false } } }));
    await mount(f);
    fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.forget }));
    await act(async () => { fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.forget })); });
    await flush();
    expect(f.actions.configureEngine).toHaveBeenCalledWith(expect.objectContaining({ type: 'click' }), { keyUse: { provider: 'openai', allowed: false } });
  });

  it('Save and Forget read the engine setup again', async () => {
    const f = fakeHost({ saved: [] });
    await mount(f);
    const before = f.engine.setup.mock.calls.length;
    const field = within(row('[data-key-row="openai"]')).getByLabelText('OpenAI API key');
    await act(async () => { fireEvent.change(field, { target: { value: FAKE_KEY } }); });
    await act(async () => { fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.save })); });
    await flush();
    expect(f.engine.setup.mock.calls.length).toBeGreaterThan(before);
  });

  it('without an accounts section the AI tools block is absent; without engine.setup the engine block is absent', async () => {
    await mount(fakeHost({ accounts: false, setup: false }));
    expect(document.querySelector('[data-key-row="openai"]')).not.toBeNull();
    expect(document.querySelector('[data-accounts-section="accounts-clis"]')).toBeNull();
    expect(document.querySelector('[data-accounts-section="accounts-engine"]')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText(COPY.clisHeading)).toBeNull();
  });

  it('renders nothing on a host without keys or accounts', async () => {
    const f = fakeHost();
    const host = { ...f.host, keys: null, accounts: null } as PlatformHost;
    current.host = host;
    render(<DesktopAccountsDialog open onOpenChange={vi.fn()} host={host} actions={f.actions} keyStore={f.store} />);
    await flush();
    expect(document.querySelector('[data-desktop-accounts]')).toBeNull();
  });
});

describe('DesktopAccountsDialog focus and Forget question', () => {
  const openai = () => row('[data-key-row="openai"]');
  const keyField = () => within(openai()).getByLabelText('OpenAI API key') as HTMLInputElement;
  const button = (name: string) => within(openai()).getByRole('button', { name });

  it('after Save, focus is on Test, not the page', async () => {
    const f = fakeHost({ saved: [] });
    await mount(f);
    fireEvent.change(keyField(), { target: { value: FAKE_KEY } });
    await act(async () => { fireEvent.click(button(COPY.save)); });
    await flush();
    expect(document.activeElement).toBe(button(COPY.test));
  });

  it('after a Save that fails, focus stays in the row on the key field', async () => {
    const f = fakeHost({ saved: [] });
    f.store.set.mockRejectedValueOnce(new Error('x'));
    await mount(f);
    fireEvent.change(keyField(), { target: { value: FAKE_KEY } });
    await act(async () => { fireEvent.click(button(COPY.save)); });
    await flush();
    expect(within(openai()).getByText(COPY.saveFailed)).toBeTruthy();
    expect(document.activeElement).toBe(keyField());
  });

  it('the first Forget asks and deletes nothing, with focus on Don’t forget', async () => {
    const f = fakeHost();
    await mount(f);
    fireEvent.click(button(COPY.forget));
    await flush();
    const question = within(openai()).getByRole('group', { name: COPY.forgetConfirm('OpenAI') });
    expect(question.textContent).toContain(COPY.forgetConfirm('OpenAI'));
    expect(f.store.forget).not.toHaveBeenCalled();
    expect(f.actions.configureEngine).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(within(question).getByRole('button', { name: COPY.keep }));
    expect(within(question).queryByRole('button', { name: 'Keep' })).toBeNull();
    expect(document.activeElement?.textContent).toBe('Don’t forget');
    expect(within(question).getByRole('button', { name: COPY.forget }).className).toContain('bg-danger-action');
  });

  it('Don’t forget leaves the key saved and puts focus back on Forget', async () => {
    const f = fakeHost();
    await mount(f);
    fireEvent.click(button(COPY.forget));
    fireEvent.click(button(COPY.keep));
    await flush();
    expect(f.store.forget).not.toHaveBeenCalled();
    expect(within(openai()).queryByRole('group')).toBeNull();
    expect(document.activeElement).toBe(button(COPY.forget));
  });

  it('Escape on the question answers Don’t forget and leaves the dialog open', async () => {
    const f = fakeHost();
    current.host = f.host;
    const onOpenChange = vi.fn();
    render(<DesktopAccountsDialog open onOpenChange={onOpenChange} host={f.host} actions={f.actions} keyStore={f.store} />);
    await flush();
    fireEvent.click(button(COPY.forget));
    await flush();
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    await flush();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(f.store.forget).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button(COPY.forget));
  });

  it('answering Forget deletes the key once and moves focus to the empty key field', async () => {
    const f = fakeHost();
    await mount(f);
    fireEvent.click(button(COPY.forget));
    await act(async () => { fireEvent.click(button(COPY.forget)); });
    await flush();
    expect(f.store.forget).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(keyField());
  });

  it('a Forget that fails keeps focus on Forget', async () => {
    const f = fakeHost();
    f.store.forget.mockResolvedValueOnce(false);
    await mount(f);
    fireEvent.click(button(COPY.forget));
    await act(async () => { fireEvent.click(button(COPY.forget)); });
    await flush();
    expect(within(openai()).getByText(COPY.forgetFailed)).toBeTruthy();
    expect(document.activeElement).toBe(button(COPY.forget));
  });

  it('Sign in… is busy while pending, so a double click opens Terminal once', async () => {
    const f = fakeHost();
    let answer = (_: boolean) => undefined as void;
    f.actions.signInCli.mockImplementation(() => new Promise<boolean>(resolve => { answer = resolve; }));
    await mount(f);
    const signIn = within(row('[data-cli-row="codex"]')).getByRole('button', { name: COPY.signIn });
    fireEvent.click(signIn);
    fireEvent.click(signIn);
    expect(f.actions.signInCli).toHaveBeenCalledTimes(1);
    expect(signIn.getAttribute('aria-busy')).toBe('true');
    expect(signIn.getAttribute('aria-disabled')).toBe('true');
    await act(async () => { answer(true); });
    await flush();
    expect(signIn.getAttribute('aria-busy')).toBeNull();
    expect(within(row('[data-cli-row="codex"]')).getByText(COPY.signInOpened)).toBeTruthy();
  });

  it('ends in a quiet Close, like Preferences, that closes the dialog and submits no key', async () => {
    const f = fakeHost({ saved: [] });
    current.host = f.host;
    const onOpenChange = vi.fn();
    render(<DesktopAccountsDialog open onOpenChange={onOpenChange} host={f.host} actions={f.actions} keyStore={f.store} />);
    await flush();
    fireEvent.change(keyField(), { target: { value: FAKE_KEY } });
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close.className).not.toContain('bg-action');
    expect(close.closest('form')).toBeNull();
    fireEvent.click(close);
    await flush();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(f.store.set).not.toHaveBeenCalled();
  });

  it('shows a quiet Preferences… footer button only when onOpenPreferences is supplied', async () => {
    const f = fakeHost();
    await mount(f);
    expect(screen.queryByRole('button', { name: COPY.openPreferences })).toBeNull();
    cleanup();

    const onOpenPreferences = vi.fn();
    current.host = f.host;
    render(<DesktopAccountsDialog open onOpenChange={vi.fn()} onOpenPreferences={onOpenPreferences} host={f.host} actions={f.actions} keyStore={f.store} />);
    await flush();
    const prefsButton = screen.getByRole('button', { name: COPY.openPreferences });
    fireEvent.click(prefsButton);
    expect(onOpenPreferences).toHaveBeenCalledTimes(1);
  });
});
