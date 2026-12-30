// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopAccountList, DesktopEngineConfigure, DesktopEngineSetup, DesktopPicturesReport, DesktopPictureService } from '@/lib/platform/host/desktopBridgeContract';
import { restPictures } from '@/lib/shell/pictureRest';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { ACCOUNTS_COPY as COPY, HELPER_STATE_COPY, PICTURE_SOURCES, KEY_TEST_COPY, powerSuggestion, thinkingRequest, type KeyTestResult } from './accountsCopy';
import { DesktopAccountsDialog } from './DesktopAccountsDialog';
import type { DesktopAccountsActions, RestartOutcome } from './desktopAccountsActions';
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
    configureEngine: vi.fn(async (_click: unknown, _request: DesktopEngineConfigure): Promise<DesktopEngineSetup | null> => ({ ...SETUP, keyUse: { openai: true, gemini: false } })),
    startEngineSandbox: vi.fn(async () => ({ ...SETUP, sandbox: 'ready' as const })),
    restartEngine: vi.fn(async (): Promise<RestartOutcome> => 'idle'),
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
const card = (job: 'thinking' | 'pictures') => row(`[data-power-card="${job}"]`);
const choice = (id: string) => within(row(`[data-power-choice="${id}"]`)).getAllByRole('button')[0]!;
/** Forget lives in the key tile's menu; choosing it only asks. */
const askForget = () => {
  fireEvent.keyDown(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.more('OpenAI') }), { key: 'Enter' });
  fireEvent.click(screen.getByRole('menuitem', { name: COPY.forget }));
};

afterEach(() => { cleanup(); current.host = null; vi.clearAllMocks(); });

describe('DesktopAccountsDialog', () => {
  it('shows what each account needs, by its one next step', async () => {
    await mount(fakeHost());
    const next = (selector: string) => within(row(selector)).queryAllByRole('button').map(button => button.textContent || button.getAttribute('aria-label'));
    expect(next('[data-cli-row="claude"]')).toEqual([]);
    expect(next('[data-cli-row="codex"]')).toEqual([COPY.signIn]);
    expect(next('[data-cli-row="gemini"]')).toEqual([expect.stringContaining(COPY.checkAgain)]);
    expect(next('[data-key-row="openai"]')).toEqual([COPY.more('OpenAI'), expect.stringContaining(COPY.test)]);
    expect(within(row('[data-key-row="gemini"]')).getByLabelText('Google Gemini API key')).toBeTruthy();
    expect(within(row('[data-engine-sandbox="stopped"]')).getByRole('button', { name: COPY.startSandbox })).toBeTruthy();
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
    await act(async () => { fireEvent.click(button); });
    expect(f.engine.setup.mock.calls.length).toBe(reads + 1);
    const busy = within(row('[data-engine-sandbox="not-installed"]')).getByRole('button', { name: COPY.checking }) as HTMLButtonElement;
    expect(busy.getAttribute('aria-disabled')).toBe('true');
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
    expect(within(sandboxRow).getByRole('button', { name: COPY.checkAgain }).getAttribute('aria-disabled')).toBeNull();
  });

  it('a stale Check again reply does not overwrite a newer planner', async () => {
    const f = fakeHost();
    f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...SETUP, sandbox: 'not-installed' as const } });
    f.actions.configureEngine.mockResolvedValue({ ...SETUP, sandbox: 'not-installed', planner: { chosen: 'claude-cli', choices: SETUP.planner.choices } } as never);
    await mount(f);
    let answer = null as ((value: { ok: true; value: DesktopEngineSetup }) => void) | null;
    f.engine.setup.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    await act(async () => { fireEvent.click(within(row('[data-engine-sandbox="not-installed"]')).getByRole('button', { name: COPY.checkAgain })); });
    fireEvent.click(card('thinking'));
    await act(async () => { fireEvent.click(choice('claude-cli')); });
    await flush();
    expect(card('thinking').getAttribute('data-power-source')).toBe('claude-cli');
    // The read started before the switch answers with the old planner (none chosen); it is dropped.
    await act(async () => { answer?.({ ok: true, value: { ...SETUP, sandbox: 'not-installed' } }); });
    await flush();
    expect(card('thinking').getAttribute('data-power-source')).toBe('claude-cli');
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
    expect(row('[data-key-row="openai"]').getAttribute('data-key-saved')).toBe('true');
    // Forget, then the field is empty again: nothing refills it.
    askForget();
    await act(async () => { fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.forget })); });
    await flush();
    expect(f.store.forget).toHaveBeenCalledWith('openai');
    expect(f.store.forget).toHaveBeenCalledTimes(1);
    expect((within(row('[data-key-row="openai"]')).getByLabelText('OpenAI API key') as HTMLInputElement).value).toBe('');
  });

  it('a key is in the page only while typed: gone while the save runs, and gone if it fails', async () => {
    const f = fakeHost({ saved: [] });
    let refuse = () => undefined as void;
    f.store.set.mockImplementationOnce(() => new Promise<void>((_, reject) => { refuse = () => reject(new Error('refused')); }));
    await mount(f);
    const absent = () => {
      expect(document.documentElement.outerHTML).not.toContain(FAKE_KEY);
      for (const input of document.querySelectorAll('input')) expect(input.value).not.toContain(FAKE_KEY);
    };
    const field = within(row('[data-key-row="gemini"]')).getByLabelText('Google Gemini API key') as HTMLInputElement;
    fireEvent.change(field, { target: { value: FAKE_KEY } });
    await act(async () => { fireEvent.submit(field.form as HTMLFormElement); });
    expect(f.store.set).toHaveBeenCalledWith('gemini', FAKE_KEY);
    absent();
    await act(async () => { refuse(); });
    await flush();
    absent();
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

  it('the cut-out helper starts through the action with the click', async () => {
    const f = fakeHost();
    await mount(f);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.startSandbox })); });
    await flush();
    expect(f.actions.startEngineSandbox).toHaveBeenCalledWith(expect.objectContaining({ type: 'click' }));
    expect(document.querySelector('[data-engine-sandbox="ready"]')).not.toBeNull();
    // No channel was called directly.
    expect(f.engine.startSandbox).not.toHaveBeenCalled();
  });

  it('Forget turns the engine key switch off for that provider', async () => {
    const f = fakeHost();
    f.engine.setup.mockImplementation(async () => ({ ok: true as const, value: { ...SETUP, keyUse: { openai: true, gemini: false } } }));
    await mount(f);
    askForget();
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

  it('without tools or engine setup only the keys show, and nothing offers to choose', async () => {
    await mount(fakeHost({ accounts: false, setup: false }));
    expect(document.querySelector('[data-key-row="openai"]')).not.toBeNull();
    expect(document.querySelector('[data-cli-row]')).toBeNull();
    expect(document.querySelector('[data-power-cards], [data-power-suggestion], [data-engine-sandbox]')).toBeNull();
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
    askForget();
    await flush();
    const question = within(openai()).getByRole('group', { name: COPY.forgetConfirm('OpenAI') });
    expect(question.textContent).toContain(COPY.forgetConfirm('OpenAI'));
    expect(f.store.forget).not.toHaveBeenCalled();
    expect(f.actions.configureEngine).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(within(question).getByRole('button', { name: COPY.keep }));
  });

  it('Don’t forget leaves the key saved and puts focus back on the menu', async () => {
    const f = fakeHost();
    await mount(f);
    askForget();
    fireEvent.click(button(COPY.keep));
    await flush();
    expect(f.store.forget).not.toHaveBeenCalled();
    expect(within(openai()).queryByRole('group')).toBeNull();
    expect(document.activeElement).toBe(button(COPY.more('OpenAI')));
  });

  it('Escape on the question answers Don’t forget and leaves the dialog open', async () => {
    const f = fakeHost();
    current.host = f.host;
    const onOpenChange = vi.fn();
    render(<DesktopAccountsDialog open onOpenChange={onOpenChange} host={f.host} actions={f.actions} keyStore={f.store} />);
    await flush();
    askForget();
    await flush();
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    await flush();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(f.store.forget).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button(COPY.more('OpenAI')));
  });

  it('answering Forget deletes the key once and moves focus to the empty key field', async () => {
    const f = fakeHost();
    await mount(f);
    askForget();
    await act(async () => { fireEvent.click(button(COPY.forget)); });
    await flush();
    expect(f.store.forget).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(keyField());
  });

  it('a Forget that fails puts focus on the menu that holds it', async () => {
    const f = fakeHost();
    f.store.forget.mockResolvedValueOnce(false);
    await mount(f);
    askForget();
    await act(async () => { fireEvent.click(button(COPY.forget)); });
    await flush();
    expect(within(openai()).getByText(COPY.forgetFailed)).toBeTruthy();
    expect(document.activeElement).toBe(button(COPY.more('OpenAI')));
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
});

describe('Power screen choices', () => {
  const FREE: DesktopEngineSetup = { ...SETUP, sandbox: 'ready', planner: { chosen: 'claude-cli', choices: ['claude-cli', 'openai'], saved: 'claude-cli' },
    pictures: { chosen: 'none', choices: ['gemini', 'openai', 'none'], saved: 'none' } };
  const PAID: DesktopEngineSetup = { ...FREE, pictures: { chosen: 'openai', choices: ['gemini', 'openai', 'none'], saved: 'openai' }, keyUse: { openai: true, gemini: false } };
  const start = async (setup: DesktopEngineSetup, next: DesktopEngineSetup | null = PAID) => {
    const f = fakeHost();
    f.engine.setup.mockResolvedValue({ ok: true as const, value: setup } as never);
    f.actions.configureEngine.mockResolvedValue(next);
    await mount(f);
    return f;
  };
  const requests = (f: ReturnType<typeof fakeHost>) => f.actions.configureEngine.mock.calls.map(call => call[1]);

  it('a key is spent only after one yes, which saves the choice and its switch together', async () => {
    const f = await start(FREE);
    expect(card('pictures').getAttribute('data-power-source')).toBe('none');
    fireEvent.click(card('pictures'));
    fireEvent.click(choice('openai'));
    await flush();
    expect(f.actions.configureEngine).not.toHaveBeenCalled();
    const question = row('[data-power-spend="pictures"]');
    // Return pressed again by habit answers no.
    expect(document.activeElement).toBe(within(question).getByRole('button', { name: COPY.notNow }));
    const yes = within(question).getByRole('button', { name: COPY.useKey });
    fireEvent.click(yes); fireEvent.click(yes);
    await flush();
    expect(requests(f)).toEqual([{ pictures: 'openai', keyUse: { provider: 'openai', allowed: true } }]);
    expect(f.actions.configureEngine).toHaveBeenCalledWith(expect.objectContaining({ type: 'click' }), expect.anything());
    expect(card('pictures').getAttribute('data-power-source')).toBe('openai');
    expect(row('[data-key-row="openai"]').querySelector('[data-power-badge="pictures"]')).not.toBeNull();
    expect(f.engine.configure).not.toHaveBeenCalled();
  });

  it('Not Now spends nothing and saves nothing', async () => {
    const f = await start(FREE);
    fireEvent.click(card('pictures'));
    fireEvent.click(choice('openai'));
    fireEvent.click(within(row('[data-power-spend]')).getByRole('button', { name: COPY.notNow }));
    await flush();
    expect(f.actions.configureEngine).not.toHaveBeenCalled();
    expect(document.querySelector('[data-power-spend]')).toBeNull();
  });

  it('Off asks nothing, and the shell’s reply shows the key no longer used', async () => {
    const f = await start(PAID, FREE);
    fireEvent.click(card('pictures'));
    fireEvent.click(choice('none'));
    await flush();
    expect(requests(f)).toEqual([{ pictures: 'none' }]);
    expect(card('pictures').getAttribute('data-power-source')).toBe('none');
    expect(document.querySelector('[data-power-badge="pictures"]')).toBeNull();
  });

  describe('Antigravity for pictures', () => {
    const choices = ['gemini', 'openai', 'agy', 'none'] as const;
    /** What the engine reports: what it would use now, and what it has had ready since it started. */
    const report = (uses: readonly DesktopPictureService[], holds = uses): DesktopPicturesReport => ({ uses, holds });
    const OFF: DesktopEngineSetup = { ...FREE, pictures: { chosen: 'none', choices, saved: 'none' } };
    const ON: DesktopEngineSetup = { ...FREE, pictures: { chosen: 'agy', choices, saved: 'agy' } };
    const open = async (setup: DesktopEngineSetup, next: DesktopEngineSetup | null, agy: Partial<DesktopAccountList['clis'][number]> = {}) => {
      const f = fakeHost();
      f.engine.setup.mockResolvedValue({ ok: true as const, value: setup } as never);
      f.accounts.list.mockResolvedValue({ ok: true as const, value: { clis: LIST.clis.map(cli => (cli.id === 'agy' ? { ...cli, installed: true, version: '1.6.4', ...agy } : cli)) } });
      f.actions.configureEngine.mockResolvedValue(next);
      await mount(f);
      return f;
    };

    it('is chosen only after a question that says who gets the photo, what they may do with it and what it costs', async () => {
      const f = await open(OFF, ON);
      fireEvent.click(card('pictures'));
      fireEvent.click(choice('agy'));
      await flush();
      expect(f.actions.configureEngine).not.toHaveBeenCalled();
      const question = row('[data-power-spend="pictures"]');
      expect(question.textContent).toMatch(/photo.*Google.*Antigravity account.*improve its products.*opt out.*Uses your Antigravity plan\. This app doesn’t charge for it and can’t see whether Google counts it as plan usage or AI credits\./u);
      expect(question.textContent).toMatch(/Your own Antigravity rules and hooks also apply.*keeps its own copy of the conversation on this Mac.*Google.*settings/u);
      // The app cannot see the account, and nothing but its own checks stands around agy: neither is claimed.
      expect(question.textContent).not.toMatch(/not billed|free|no extra cost|sandbox|isolat|secure|protected|only the/iu);
      expect(question.getAttribute('aria-label')).toMatch(/Google/u);
      expect(document.activeElement).toBe(within(question).getByRole('button', { name: COPY.notNow }));
      fireEvent.click(within(question).getByRole('button', { name: COPY.useAntigravity }));
      await flush();
      expect(requests(f)).toEqual([{ pictures: 'agy' }]);
      expect(card('pictures').textContent).toContain(PICTURE_SOURCES.agy.name);
      expect(row('[data-cli-row="agy"]').querySelector('[data-power-badge="pictures"]')).not.toBeNull();
    });

    it('says that a chosen version the app was not checked with makes no pictures, names it, and gives the next step', async () => {
      await open(ON, ON, { version: '1.7.0' });
      expect(card('pictures').textContent).toContain('Antigravity 1.7.0 hasn’t been checked with this app, so it can’t make pictures here. Checked versions: 1.6.4 and 1.6.6.');
      expect(card('pictures').textContent).toContain(COPY.picturesOffRefused);
      expect(row('[data-cli-row="agy"]').querySelector('[data-power-badge="pictures"]')).toBeNull();
      expect(card('pictures').querySelector('[data-power-line]')?.getAttribute('data-power-line')).toBe('warn');
    });

    it('says nothing of the kind for a checked version', async () => {
      await open(ON, ON, { version: '1.6.4', signedIn: 'yes' });
      expect(card('pictures').textContent).toContain(PICTURE_SOURCES.agy.cost);
      expect(card('pictures').textContent).not.toContain('checked');
    });

    it.each([['a version that was not checked', { version: '1.7.0' }, 'Antigravity 1.7.0 hasn’t'], ['a tool whose version the app cannot tell', { version: undefined }, 'This version of Antigravity hasn’t']] as const)(
      'does not offer %s: the row says why and what to do, and a working key goes on making pictures', async (_name, agy, why) => {
        const GEMINI: DesktopEngineSetup = { ...FREE, keyUse: { openai: false, gemini: true }, pictures: { chosen: 'gemini', choices, saved: 'gemini' } };
        const f = await open(GEMINI, ON, agy);
        fireEvent.click(card('pictures'));
        const offered = row('[data-power-choice="agy"]');
        expect(offered.getAttribute('data-power-ready')).toBe('false');
        expect(offered.textContent).toContain(why);
        expect(offered.textContent).toContain(COPY.agyNextStep);
        expect(within(offered).getAllByRole('button').map(button => button.textContent)).toEqual([expect.stringContaining(COPY.checkAgain)]);
        fireEvent.click(within(offered).getByText(PICTURE_SOURCES.agy.name));
        await flush();
        expect(document.querySelector('[data-power-spend]')).toBeNull();
        expect(f.actions.configureEngine).not.toHaveBeenCalled();
        // The same tool may still do the thinking.
        fireEvent.click(card('thinking'));
        expect(row('[data-power-choice="agy-cli"]').getAttribute('data-power-ready')).toBe('true');
      });

    it('says on the card that its sign-in is not confirmed, as Thinking does for the same account', async () => {
      await open({ ...ON, planner: { chosen: 'agy-cli', saved: 'agy-cli', choices: ['agy-cli'] } }, ON);
      for (const job of ['thinking', 'pictures'] as const) {
        expect(card(job).querySelector('[data-power-line="warn"]')?.textContent, job).toBe(COPY.cantTell);
      }
    });

    describe('saved, and gone', () => {
      const GONE: DesktopEngineSetup = { ...FREE, pictures: { chosen: null, choices, saved: 'agy' } };
      const line = () => card('pictures').querySelector('[data-power-line]')?.textContent;
      it.each([['still being read', () => new Promise(() => undefined), COPY.checking], ['unreadable', async () => ({ ok: false, code: 'unavailable' }), COPY.clisUnreadable]])(
        'says so while the tool list is %s', async (_name, list, said) => {
          const f = fakeHost();
          f.engine.setup.mockResolvedValue({ ok: true as const, value: GONE } as never);
          f.accounts.list.mockImplementation(list as never);
          await mount(f);
          expect(line()).toBe(said);
        });
      it('is back after Check Again, and never says it was not allowed to spend', async () => {
        const f = await open(GONE, ON, { installed: false, version: undefined });
        f.accounts.refresh.mockResolvedValue({ ok: true as const, value: { clis: LIST.clis.map(cli => (cli.id === 'agy' ? { ...cli, installed: true, version: '1.6.4' } : cli)) } });
        fireEvent.click(card('pictures'));
        // The setup is read again after the tools; until then it still says gone.
        fireEvent.click(within(row('[data-power-choice="agy"]')).getByRole('button', { name: new RegExp(COPY.checkAgain, 'u') }));
        await flush();
        expect(line()).toBe(COPY.picturesNoTool(PICTURE_SOURCES.agy.name));
      });
    });

    describe('while the running engine was started with something else', () => {
      const HELD: DesktopEngineSetup = { ...OFF, picturesInUse: report([], ['agy']) };
      const held = () => document.querySelector<HTMLElement>('[data-pictures-held]');

      it('never says only Off: it names Antigravity, what still happens, and offers the restart, also after the screen is opened again', async () => {
        const f = await open({ ...ON, picturesInUse: report(['agy']) }, HELD);
        expect(held()).toBeNull();
        f.actions.restartEngine.mockResolvedValue('busy');
        fireEvent.click(card('pictures'));
        fireEvent.click(choice('none'));
        await flush();
        const check = () => {
          expect(card('pictures').querySelector('[data-power-line="warn"]')?.textContent).toBe('No new pictures go to Antigravity');
          expect(held()?.textContent).toContain('No new pictures go to Antigravity. One already started may finish. Restart the engine to finish switching.');
          expect(document.body.textContent).not.toContain('Still using Antigravity');
          expect(within(held()!).getByRole('button', { name: COPY.restartEngine })).toBeTruthy();
        };
        check();
        cleanup();
        f.engine.setup.mockResolvedValue({ ok: true as const, value: HELD } as never);
        await mount(f);
        check();
        // Too busy: said beside the button, which stays.
        f.actions.restartEngine.mockClear();
        await act(async () => { fireEvent.click(within(held()!).getByRole('button', { name: COPY.restartEngine })); });
        await flush();
        expect(f.actions.restartEngine).toHaveBeenCalledTimes(1);
        expect(held()?.textContent).toContain(COPY.engineBusy);
        f.actions.restartEngine.mockResolvedValue('restarted');
        f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...OFF, picturesInUse: report([]) } } as never);
        await act(async () => { fireEvent.click(within(held()!).getByRole('button', { name: COPY.restartEngine })); });
        await flush();
        expect(held()).toBeNull();
        expect(card('pictures').querySelector('[data-power-line="plain"]')?.textContent).toBe(PICTURE_SOURCES.none.cost);
        expect(document.activeElement).toBe(card('pictures'));
      });

      it('says the same of a key, and of pictures that stay off, and nothing when no engine runs', async () => {
        await open({ ...ON, picturesInUse: report(['gemini']) }, ON, { signedIn: 'yes' });
        expect(card('pictures').textContent).toContain('Still using the Google Gemini key until the engine restarts');
        expect(held()?.textContent).toContain('Still using the Google Gemini key until the engine restarts.');
        cleanup();
        await open({ ...ON, picturesInUse: report([]) }, ON, { signedIn: 'yes' });
        expect(card('pictures').textContent).toContain('Pictures stay off until the engine restarts');
        cleanup();
        await open({ ...ON, picturesInUse: null }, ON);
        expect(held()).toBeNull();
      });
    });

    describe('the running engine against the saved choice', () => {
      type Service = 'gemini' | 'openai' | 'agy';
      interface Saved { readonly name: string; readonly setup: Partial<DesktopEngineSetup>; readonly next: readonly Service[]; readonly version?: string; readonly reason?: string }
      const both = { openai: true, gemini: true };
      const pictures = (chosen: Service | 'none' | null, saved: Service | 'none' | null) => ({ pictures: { chosen, choices, saved } });
      const SAVED: readonly Saved[] = [
        { name: 'Off', setup: pictures('none', 'none'), next: [] },
        { name: 'Gemini', setup: { ...pictures('gemini', 'gemini'), keyUse: { openai: false, gemini: true } }, next: ['gemini'] },
        { name: 'OpenAI', setup: { ...pictures('openai', 'openai'), keyUse: { openai: true, gemini: false } }, next: ['openai'] },
        { name: 'agy', setup: pictures('agy', 'agy'), next: ['agy'] },
        { name: 'agy, now a refused version', setup: pictures('agy', 'agy'), next: [], version: '1.7.0', reason: 'hasn’t been checked' },
        { name: 'agy, now gone or open to others', setup: pictures(null, 'agy'), next: [], reason: 'so pictures are off' },
        { name: 'Gemini, its key forgotten', setup: pictures(null, 'gemini'), next: [], reason: 'pictures are off' },
        { name: 'older setup, one key', setup: { ...pictures('gemini', null), keyUse: { openai: false, gemini: true } }, next: ['gemini'] },
        { name: 'older setup, both keys', setup: { ...pictures('gemini', null), keyUse: both }, next: ['gemini', 'openai'] },
        { name: 'nothing chosen', setup: pictures(null, null), next: [] },
      ];
      const NAMES = { gemini: 'the Google Gemini key', openai: 'the OpenAI key', agy: 'Antigravity' } as const;
      // Antigravity is asked about again before every picture, so an engine that had it ready may use it no more.
      const RUNNING: readonly (DesktopPicturesReport | null)[] = [null, report([]), report(['agy']), report([], ['agy']), report(['gemini']), report(['openai']), report(['gemini', 'openai'])];
      const rows = SAVED.flatMap(saved => RUNNING.flatMap(running => [true, false].map(busy => ({ saved, running, busy,
        title: `saved ${saved.name}, engine ${running === null ? 'not running' : `uses ${running.uses.join(' then ') || 'nothing'}${running.uses.length < running.holds.length ? ', had agy' : ''}`}, ${busy ? 'busy' : 'free'}` }))));
      const bar = () => document.querySelector<HTMLElement>('[data-pictures-held]');
      const line = () => card('pictures').querySelector('[data-power-line]')?.textContent ?? '';
      const badges = () => [...document.querySelectorAll<HTMLElement>('[data-power-badge="pictures"]')].map(badge => badge.closest<HTMLElement>('[data-key-row], [data-cli-row]')!).map(tile => tile.dataset.keyRow ?? tile.dataset.cliRow);
      const show = async (setup: DesktopEngineSetup, version: string | undefined = '1.6.4', stored: Array<'openai' | 'gemini'> = ['gemini', 'openai']) => {
        const f = fakeHost({ saved: stored });
        f.engine.setup.mockResolvedValue({ ok: true as const, value: setup } as never);
        f.accounts.list.mockResolvedValue({ ok: true as const, value: { clis: LIST.clis.map(cli => (cli.id === 'agy' ? { ...cli, installed: true, signedIn: 'yes' as const, version } : cli)) } });
        await mount(f);
        return f;
      };

      it.each(rows)('$title', async ({ saved, running, busy }) => {
        const setup: DesktopEngineSetup = { ...FREE, ...saved.setup, keysInUse: (running?.uses ?? []).filter(id => id !== 'agy'), picturesInUse: running };
        const f = await show(setup, saved.version);
        // The engine reports agy only after it checked it, so what the app's own look says about it no longer counts.
        const next = running?.uses.includes('agy') && saved.setup.pictures!.chosen === 'agy' ? ['agy'] : saved.next;
        const stopped = running !== null && running.uses.length === 0 && running.holds.length > 0 && !next.includes('agy');
        if (running !== null) expect(badges().sort()).toEqual([...running.uses].sort());
        if (running === null || running.uses.join() === next.join() && !stopped) {
          expect(bar()).toBeNull();
          expect(line()).not.toMatch(/until the engine restarts|No new pictures/u);
          if (running?.uses.length) expect(line()).not.toMatch(/pictures are off|hasn’t been checked/iu);
          return;
        }
        const text = bar()!.textContent!;
        if (running.uses.length > 0) {
          // Whatever still gets photos is named on the card, whatever else is wrong, and its tile says what it does.
          const still = `Still using ${running.uses.map(id => NAMES[id]).join(' and ')} until the engine restarts`;
          expect(text).toContain(`${still}.`);
          expect(line()).toBe(still);
          expect(card('pictures').textContent).not.toMatch(/pictures are off|Only free tools/u);
        } else if (stopped) {
          expect(text).toContain('No new pictures go to Antigravity. One already started may finish. Restart the engine to ');
          expect(line()).toContain(saved.reason ?? 'No new pictures go to Antigravity');
        } else {
          expect(text).toContain('Pictures stay off until the engine restarts.');
          expect(line()).toBe('Pictures stay off until the engine restarts');
        }
        f.actions.restartEngine.mockResolvedValue(busy ? 'busy' : 'restarted');
        if (!busy) f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...setup, picturesInUse: report(saved.next), keysInUse: saved.next.filter(id => id !== 'agy') } } as never);
        await act(async () => { fireEvent.click(within(bar()!).getByRole('button', { name: COPY.restartEngine })); });
        await flush();
        if (busy) expect(bar()!.textContent).toContain(COPY.engineBusy);
        else expect(bar()).toBeNull();
      });

      it('Antigravity in use is in use, also when the app itself could not read its version', async () => {
        await show({ ...ON, picturesInUse: report(['agy']) }, undefined);
        expect(line()).toBe(PICTURE_SOURCES.agy.cost);
        expect(badges()).toEqual(['agy']);
        expect(document.body.textContent).not.toMatch(/No new pictures|Pictures stay off|Pictures are off/u);
      });

      describe('keys the engine found outside this app', () => {
        const FOUND = { ...FREE, ...pictures(null, null), keysInUse: [], picturesInUse: report(['gemini', 'openai']) } satisfies DesktopEngineSetup;
        it('are named before anything is chosen, with no restart to offer, since it would find them again', async () => {
          await show(FOUND, '1.6.4', []);
          expect(line()).toBe('Using the Google Gemini key and the OpenAI key, found outside this app');
          expect(card('pictures').textContent).toContain(COPY.choose);
          expect(bar()).toBeNull();
          expect(badges().sort()).toEqual(['gemini', 'openai']);
        });
        it('are still named after Off was saved while the engine is busy, and gone after the restart', async () => {
          const f = await show(FOUND, '1.6.4', []);
          f.actions.configureEngine.mockResolvedValue({ ...FOUND, ...pictures('none', 'none') });
          f.actions.restartEngine.mockResolvedValue('busy');
          fireEvent.click(card('pictures'));
          fireEvent.click(choice('none'));
          await flush();
          expect(line()).toBe('Still using the Google Gemini key and the OpenAI key until the engine restarts');
          expect(bar()!.textContent).toContain('Still using the Google Gemini key and the OpenAI key until the engine restarts.');
          f.actions.restartEngine.mockResolvedValue('restarted');
          f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...FOUND, ...pictures('none', 'none'), picturesInUse: report([]) } } as never);
          await act(async () => { fireEvent.click(within(bar()!).getByRole('button', { name: COPY.restartEngine })); });
          await flush();
          expect(bar()).toBeNull();
          expect(line()).toBe(PICTURE_SOURCES.none.cost);
        });
      });

      it('says it is checking until the engine has decided, whatever is saved, and then what it decided', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        try {
          for (const saved of SAVED) {
            const setup = { ...FREE, ...saved.setup, picturesInUse: 'checking' as const };
            const f = await show(setup, saved.version);
            expect(line(), saved.name).toBe(COPY.picturesChecking);
            expect([badges(), bar()], saved.name).toEqual([[], null]);
            f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...setup, picturesInUse: report(['openai']), keysInUse: ['openai'] } } as never);
            await act(async () => { vi.advanceTimersByTime(2_000); });
            await flush();
            expect(badges(), saved.name).toEqual(['openai']);
            expect(line(), saved.name).not.toBe(COPY.picturesChecking);
            const asked = f.engine.setup.mock.calls.length;
            await act(async () => { vi.advanceTimersByTime(20_000); });
            await flush();
            expect(f.engine.setup).toHaveBeenCalledTimes(asked);
            cleanup();
          }
        } finally { vi.useRealTimers(); }
      });

      it('says so when the engine gives no answer, and offers the restart', async () => {
        for (const saved of SAVED) {
          await show({ ...FREE, ...saved.setup, picturesInUse: 'unknown' }, saved.version);
          expect(line(), saved.name).toBe('The engine didn’t say what makes pictures');
          expect(badges(), saved.name).toEqual([]);
          expect(within(bar()!).getByRole('button', { name: COPY.restartEngine })).toBeTruthy();
          cleanup();
        }
      });

      // The guard for the rule itself: while an engine runs, what Power says makes pictures is the engine's report and nothing else.
      it('takes what makes pictures now from the engine’s report alone', async () => {
        for (const running of RUNNING) {
          if (running === null) continue;
          const names = running.uses.map(id => NAMES[id]);
          for (const saved of SAVED) for (const version of ['1.6.4', '1.7.0', undefined]) for (const stored of [['gemini', 'openai'], []] as Array<'openai' | 'gemini'>[]) for (const given of [['gemini', 'openai'], []] as Array<'openai' | 'gemini'>[]) {
            await show({ ...FREE, ...saved.setup, keysInUse: given, picturesInUse: running }, version, stored);
            const at = `${running.uses.join('+') || 'nothing'} | ${saved.name} | ${String(version)} | stored ${stored.length} | given ${given.length}: ${line()}`;
            expect(badges().sort(), at).toEqual([...running.uses].sort());
            const { chosen } = saved.setup.pictures!, source = chosen === null ? null : PICTURE_SOURCES[chosen];
            const plain = source !== null && line().startsWith(source.cost);
            if (plain) expect(running.uses, at).toEqual(chosen === 'none' ? [] : line().includes(COPY.backup('OpenAI key')) ? ['gemini', 'openai'] : [chosen]);
            else for (const name of names) expect(line(), at).toContain(name);
            if (running.uses.length === 0) expect(line(), at).not.toMatch(/^(Still using|Using)/u);
            else expect(line(), at).not.toMatch(/off|No new pictures|hasn’t been checked/u);
            cleanup();
          }
        }
      }, 60_000);

      it('the list calls the new choice chosen, not in use', async () => {
        await open({ ...ON, picturesInUse: report(['gemini']) }, ON, { signedIn: 'yes' });
        fireEvent.click(card('pictures'));
        expect(choice('agy').textContent).toContain(COPY.chosen);
        expect(choice('agy').textContent).not.toContain(COPY.inUse);
      });
    });

    it('says what Google answered last while that stands, for the service in use only', async () => {
      const f = await open(ON, ON, { signedIn: 'yes' });
      for (const text of ['Google has no room for images right now.', 'Google says your Antigravity account has reached a limit for now.']) {
        act(() => { restPictures('agy', text, 60_000); });
        expect(card('pictures').querySelector('[data-power-line="warn"]')?.textContent).toBe(text);
      }
      act(() => { restPictures('gemini', 'Another service.', 60_000); });
      expect(card('pictures').textContent).toContain(PICTURE_SOURCES.agy.cost);
      act(() => { restPictures('gemini', null); });
      expect(f.actions.configureEngine).not.toHaveBeenCalled();
    });

    it('Not Now changes nothing', async () => {
      const f = await open(OFF, ON);
      fireEvent.click(card('pictures'));
      fireEvent.click(choice('agy'));
      fireEvent.click(within(row('[data-power-spend]')).getByRole('button', { name: COPY.notNow }));
      await flush();
      expect(f.actions.configureEngine).not.toHaveBeenCalled();
      expect(card('pictures').getAttribute('data-power-source')).toBe('none');
    });

    it('says which key stops being used, and asks no such question for thinking', async () => {
      const f = await open({ ...PAID, planner: { ...PAID.planner, choices: ['claude-cli', 'agy-cli'] }, pictures: { chosen: 'openai', choices, saved: 'openai' } }, ON);
      fireEvent.click(card('pictures'));
      fireEvent.click(choice('agy'));
      expect(row('[data-power-spend]').textContent).toContain(COPY.otherKeyStops('OpenAI key'));
      fireEvent.click(card('thinking'));
      fireEvent.click(choice('agy-cli'));
      await flush();
      expect(requests(f)).toEqual([{ planner: 'agy-cli' }]);
    });

    it('cannot be chosen while it is not installed, and a saved choice then says pictures are off', async () => {
      const gone: DesktopEngineSetup = { ...FREE, pictures: { chosen: null, choices, saved: 'agy' } };
      await open(gone, ON, { installed: false });
      expect(card('pictures').textContent).toContain(COPY.picturesNoTool(PICTURE_SOURCES.agy.name));
      fireEvent.click(card('pictures'));
      expect(row('[data-power-choice="agy"]').getAttribute('data-power-ready')).toBe('false');
    });

    it('no suggestion names it, even if its sign-in could be confirmed', () => {
      const agy = [{ id: 'agy' as const, installed: true, signedIn: 'yes' as const }, { id: 'claude' as const, installed: true, signedIn: 'yes' as const }];
      const never: DesktopEngineSetup = { ...SETUP, planner: { chosen: null, choices: ['claude-cli', 'agy-cli'] }, pictures: { chosen: null, choices: ['agy', 'gemini', 'none'], saved: null } };
      expect(powerSuggestion(never, { clis: agy, savedKeys: new Set(), keyTests: {} })?.request).toEqual({ planner: 'claude-cli' });
      expect(powerSuggestion(never, { clis: agy, savedKeys: new Set(['gemini'] as const), keyTests: {} })?.request).toMatchObject({ pictures: 'gemini' });
      expect(powerSuggestion({ ...never, planner: { ...never.planner, chosen: 'claude-cli' } }, { clis: agy, savedKeys: new Set(), keyTests: {} })).toBeNull();
    });
  });

  it('paying for thinking never turns on paid pictures that nobody chose', () => {
    const never: DesktopEngineSetup = { ...SETUP, pictures: { chosen: null, choices: ['gemini', 'openai', 'none'], saved: null } };
    expect(thinkingRequest('openai', never)).toEqual({ planner: 'openai', pictures: 'none', keyUse: { provider: 'openai', allowed: true } });
    expect(thinkingRequest('openai', PAID)).toEqual({ planner: 'openai', keyUse: { provider: 'openai', allowed: true } });
    expect(thinkingRequest('claude-cli', never)).toEqual({ planner: 'claude-cli' });
  });

  it('a source that is not ready cannot be chosen and offers its one step in place', async () => {
    const f = await start(FREE);
    fireEvent.click(card('thinking'));
    expect(row('[data-power-choice="codex-cli"]').getAttribute('data-power-ready')).toBe('false');
    fireEvent.click(choice('codex-cli'));
    await flush();
    expect(f.actions.signInCli).toHaveBeenCalledWith(expect.objectContaining({ type: 'click' }), 'codex');
    expect(f.actions.configureEngine).not.toHaveBeenCalled();
  });

  it('a key added inside the list leaves the page once saved, and saving it does not choose it', async () => {
    const f = await start(FREE);
    fireEvent.click(card('pictures'));
    fireEvent.click(choice('gemini'));
    const field = within(row('[data-power-choice="gemini"]')).getByLabelText('Google Gemini API key') as HTMLInputElement;
    expect(field.type).toBe('password');
    fireEvent.change(field, { target: { value: FAKE_KEY } });
    await act(async () => { fireEvent.submit(field.form!); });
    await flush();
    expect(f.store.set).toHaveBeenCalledWith('gemini', FAKE_KEY);
    expect(document.body.innerHTML).not.toContain(FAKE_KEY);
    for (const input of document.querySelectorAll('input')) expect(input.value).not.toContain(FAKE_KEY);
    expect(f.actions.configureEngine).not.toHaveBeenCalled();
    expect(row('[data-power-choice="gemini"]').getAttribute('data-power-ready')).toBe('true');
  });

  it('a save the shell refused keeps the old choice, the list and says so', async () => {
    const f = await start(PAID, null);
    fireEvent.click(card('pictures'));
    fireEvent.click(choice('none'));
    await flush();
    expect(card('pictures').getAttribute('data-power-source')).toBe('openai');
    expect(row('[data-power-note]').textContent).toBe(COPY.choiceFailed);
    expect(f.actions.restartEngine).not.toHaveBeenCalled();
  });

  it('restarts for a changed choice only, one at a time, and says when it waits for the next start', async () => {
    const f = await start(PAID, FREE);
    let finish = (_: RestartOutcome) => undefined as void;
    f.actions.restartEngine.mockImplementationOnce(() => new Promise<RestartOutcome>(resolve => { finish = resolve; }));
    fireEvent.click(card('pictures'));
    fireEvent.click(choice('none'));
    await flush();
    expect(card('pictures').querySelector('[data-power-phase="restarting"]')).not.toBeNull();
    // A second choice while the first is being put to use does nothing.
    fireEvent.click(card('pictures'));
    fireEvent.click(choice('openai'));
    await flush();
    expect(f.actions.configureEngine).toHaveBeenCalledTimes(1);
    await act(async () => { finish('next-start'); });
    await flush();
    expect(row('[data-power-note]').textContent).toBe(COPY.nextStart);
    // Saving what is already in use changes nothing the engine reads, so it is left alone.
    f.actions.configureEngine.mockResolvedValue({ ...FREE, planner: { ...FREE.planner, saved: null } });
    fireEvent.click(choice('openai'));
    fireEvent.click(within(row('[data-power-spend]')).getByRole('button', { name: COPY.useKey }));
    await flush();
    expect(f.actions.configureEngine).toHaveBeenCalledTimes(2);
    expect(f.actions.restartEngine).toHaveBeenCalledTimes(1);
  });

  it('[R1-2] a key the running engine still holds is said so, and the restart is offered, not taken', async () => {
    const f = await start({ ...PAID, keysInUse: ['openai'] }, { ...FREE, keysInUse: ['openai'] });
    // Off while a task runs: the engine goes on with the key.
    f.actions.restartEngine.mockResolvedValue('next-start');
    fireEvent.click(card('pictures'));
    fireEvent.click(choice('none'));
    await flush();
    f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...FREE, keysInUse: ['openai'] } } as never);
    askForget();
    await act(async () => { fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.forget })); });
    await flush();
    expect(f.actions.restartEngine).toHaveBeenCalledTimes(1);
    const held = row('[data-key-held="openai"]');
    expect(held.textContent).toContain(COPY.keyHeld);
    f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...FREE, keysInUse: [] } } as never);
    f.actions.restartEngine.mockResolvedValue('restarted');
    await act(async () => { fireEvent.click(within(held).getByRole('button', { name: COPY.restartEngine })); });
    await flush();
    expect(f.actions.restartEngine).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-key-held]')).toBeNull();
  });

  it('[R2-1] a key replaced after this screen restarted the engine with it: the old one is said to be held', async () => {
    const f = await start(FREE, PAID);
    f.actions.restartEngine.mockImplementation(async () => {
      f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...PAID, keysInUse: ['openai'] } } as never);
      return 'restarted';
    });
    fireEvent.click(card('pictures'));
    fireEvent.click(choice('openai'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.useKey })); });
    await flush();
    await refuseAndReplace(f);
    expect(row('[data-key-held="openai"]').textContent).toContain(COPY.oldKeyHeld);
  });

  it('a choice whose restart took the new key clears the old-key line', async () => {
    const held = { ...PAID, planner: { chosen: 'openai', choices: ['claude-cli', 'openai'], saved: 'openai' }, keysInUse: ['openai'] } as DesktopEngineSetup;
    const f = await start(held, { ...held, planner: { ...held.planner, chosen: 'claude-cli', saved: 'claude-cli' } });
    await refuseAndReplace(f);
    expect(row('[data-key-held="openai"]').textContent).toContain(COPY.oldKeyHeld);
    fireEvent.click(card('thinking'));
    // Too busy to restart: the engine still holds the old key.
    f.actions.restartEngine.mockResolvedValueOnce('busy');
    await act(async () => { fireEvent.click(choice('claude-cli')); });
    await flush();
    expect(row('[data-key-held="openai"]')).not.toBeNull();
    f.actions.configureEngine.mockResolvedValue(held);
    f.actions.restartEngine.mockResolvedValue('restarted');
    fireEvent.click(card('thinking'));
    fireEvent.click(choice('openai'));
    await act(async () => { fireEvent.click(within(row('[data-power-spend]')).getByRole('button', { name: COPY.useKey })); });
    await flush();
    expect(f.actions.restartEngine).toHaveBeenCalledTimes(2);
    expect(row('[data-key-held="openai"]')).toBeNull();
  });

  it('a key replaced while the engine restarts is still said to be waiting', async () => {
    const f = await start({ ...PAID, keysInUse: ['openai'] }, { ...FREE, keysInUse: ['openai'] });
    let finish = (_: RestartOutcome) => undefined as void;
    f.actions.restartEngine.mockImplementationOnce(() => new Promise<RestartOutcome>(resolve => { finish = resolve; }));
    fireEvent.click(card('pictures'));
    await act(async () => { fireEvent.click(choice('none')); });
    await flush();
    await refuseAndReplace(f);
    await act(async () => { finish('restarted'); });
    await flush();
    expect(row('[data-key-held="openai"]').textContent).toContain(COPY.oldKeyHeld);
  });

  it('a key the restart is only now giving to the engine is marked when it is replaced meanwhile', async () => {
    const f = await start({ ...FREE, keysInUse: [] }, { ...PAID, keysInUse: [] });
    let finish = (_: RestartOutcome) => undefined as void;
    f.actions.restartEngine.mockImplementationOnce(() => new Promise<RestartOutcome>(resolve => { finish = resolve; }));
    fireEvent.click(card('pictures'));
    fireEvent.click(choice('openai'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.useKey })); });
    await flush();
    await refuseAndReplace(f);
    expect(document.querySelector('[data-key-held="openai"]')).toBeNull();
    f.engine.setup.mockResolvedValue({ ok: true as const, value: { ...PAID, keysInUse: ['openai'] } } as never);
    await act(async () => { finish('restarted'); });
    await flush();
    expect(row('[data-key-held="openai"]').textContent).toContain(COPY.oldKeyHeld);
  });

  it('a tool the app refuses to run says where, and an absent one says it is not installed', async () => {
    const f = fakeHost();
    const clis = LIST.clis.map(cli => (cli.id === 'codex' ? { id: cli.id, installed: false, signedIn: 'unknown' as const, refusedAt: '~/shared' } : cli));
    f.accounts.list.mockResolvedValue({ ok: true as const, value: { clis } });
    await mount(f);
    expect(row('[data-cli-row="codex"]').textContent).toContain('~/shared');
    expect(row('[data-cli-row="codex"] [data-source-state]').dataset.sourceState).toBe('refused');
    expect(row('[data-cli-row="agy"] [data-source-state]').dataset.sourceState).toBe('not-installed');
  });

  it('asks for the refusals, and asks again plainly when an older shell refuses the question', async () => {
    const f = fakeHost();
    f.accounts.list.mockImplementation((async (request: { refusals?: true }) => (
      request.refusals ? { ok: false, code: 'bad-request' } : { ok: true, value: LIST })) as never);
    await mount(f);
    expect(f.accounts.list.mock.calls).toEqual([[{ refusals: true }], [{}]]);
    expect(row('[data-cli-row="claude"]').dataset.cliState).toBe('yes');
  });

  it('[R2-2] focus stays on the source after its key is replaced', async () => {
    const f = await start(FREE);
    await refuseAndReplace(f);
    expect(document.activeElement).toBe(choice('openai'));
  });

  it('[R2-2] focus stays on the source after Check Again reads its key', async () => {
    const f = fakeHost();
    f.engine.setup.mockResolvedValue({ ok: true as const, value: FREE } as never);
    f.store.list.mockResolvedValueOnce(null);
    await mount(f);
    fireEvent.click(card('pictures'));
    const again = within(row('[data-power-choice="openai"]')).getByRole('button', { name: COPY.checkAgain });
    again.focus();
    await act(async () => { fireEvent.click(again); });
    await flush();
    expect(document.activeElement).toBe(choice('openai'));
  });

  it('[R2-2] focus stays on the source after Check Again finds its tool signed in, unless the person moved on', async () => {
    for (const moved of [false, true]) {
      const f = await start({ ...FREE, planner: { chosen: 'claude-cli', choices: ['claude-cli', 'agy-cli'], saved: 'claude-cli' } });
      fireEvent.click(card('thinking'));
      const again = within(row('[data-power-choice="agy-cli"]')).getByRole('button', { name: COPY.checkAgain });
      f.accounts.refresh.mockResolvedValue({ ok: true as const, value: { clis: LIST.clis.map(cli => (cli.id === 'agy' ? { ...cli, installed: true, signedIn: 'yes' as const } : cli)) } });
      again.focus();
      fireEvent.click(again);
      if (moved) choice('claude-cli').focus();
      await flush();
      expect(document.activeElement).toBe(choice(moved ? 'claude-cli' : 'agy-cli'));
      cleanup();
    }
  });

  it('[R2-3] a restart the engine is too busy for says so beside its button, and nowhere else', async () => {
    const f = await start({ ...FREE, keysInUse: ['gemini'] });
    const held = () => row('[data-key-held="gemini"]');
    for (const [outcome, line] of [['busy', COPY.engineBusy], ['next-start', COPY.restartLater]] as const) {
      f.actions.restartEngine.mockResolvedValue(outcome);
      const button = within(held()).getByRole('button', { name: COPY.restartEngine });
      button.focus();
      await act(async () => { fireEvent.click(button); });
      await flush();
      expect(held().textContent).toContain(line);
      expect(document.querySelector('[data-power-note]')).toBeNull();
      expect(document.activeElement).toBe(button);
    }
  });

  it('[R1-1] an older setup with both keys on: picking one saves it and says the other stops', async () => {
    const both: DesktopEngineSetup = { ...FREE, pictures: { chosen: 'gemini', choices: ['gemini', 'openai', 'none'], saved: null }, keyUse: { openai: true, gemini: true } };
    const f = fakeHost({ saved: ['openai', 'gemini'] });
    f.engine.setup.mockResolvedValue({ ok: true as const, value: both } as never);
    await mount(f);
    fireEvent.click(card('pictures'));
    fireEvent.click(choice('gemini'));
    await flush();
    const question = row('[data-power-spend="pictures"]');
    expect(question.textContent).toContain(COPY.otherKeyStops('OpenAI key'));
    fireEvent.click(within(question).getByRole('button', { name: COPY.useKey }));
    await flush();
    expect(requests(f)).toEqual([{ pictures: 'gemini', keyUse: { provider: 'gemini', allowed: true } }]);
  });

  it('[R1-8] Escape in the key field inside a list returns to that source, and [R1-9] Escape on its Save keeps the dialog', async () => {
    const f = fakeHost();
    f.engine.setup.mockResolvedValue({ ok: true as const, value: FREE } as never);
    const change = vi.fn();
    render(<DesktopAccountsDialog open onOpenChange={change} host={f.host} actions={f.actions} keyStore={f.store} />);
    await flush();
    fireEvent.click(card('pictures'));
    const gemini = () => row('[data-power-choice="gemini"]');
    for (const from of ['field', 'save'] as const) {
      await act(async () => { fireEvent.click(within(gemini()).getByRole('button', { name: COPY.addKey })); });
      const target = from === 'field' ? within(gemini()).getByLabelText('Google Gemini API key') : within(gemini()).getByRole('button', { name: COPY.save });
      target.focus();
      await act(async () => { fireEvent.keyDown(target, { key: 'Escape' }); });
      await flush();
      expect(document.activeElement, from).toBe(within(gemini()).getByRole('button', { name: COPY.addKey }));
    }
    expect(change).not.toHaveBeenCalled();
  });

  it('[R1-11] a refused key offers a new one in place, and saving it clears the refusal', async () => {
    const f = await start(FREE);
    f.actions.testProviderKey.mockResolvedValue('rejected');
    await act(async () => { fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.test })); });
    await flush();
    fireEvent.click(card('pictures'));
    await act(async () => { fireEvent.click(within(row('[data-power-choice="openai"]')).getByRole('button', { name: COPY.replaceKey })); });
    const field = within(row('[data-power-choice="openai"]')).getByLabelText('OpenAI API key') as HTMLInputElement;
    fireEvent.change(field, { target: { value: FAKE_KEY } });
    await act(async () => { fireEvent.submit(field.form!); });
    await flush();
    expect(f.store.set).toHaveBeenCalledWith('openai', FAKE_KEY);
    expect(row('[data-power-choice="openai"]').getAttribute('data-power-ready')).toBe('true');
  });

  it('[R1-12] saved keys that cannot be read say so with one way on', async () => {
    const f = fakeHost();
    f.engine.setup.mockResolvedValue({ ok: true as const, value: FREE } as never);
    f.store.list.mockResolvedValueOnce(null);
    await mount(f);
    fireEvent.click(card('pictures'));
    const openai = () => row('[data-power-choice="openai"]');
    expect(openai().querySelector('[data-source-state]')?.getAttribute('data-source-state')).toBe('unreadable');
    await act(async () => { fireEvent.click(within(openai()).getByRole('button', { name: COPY.checkAgain })); });
    await flush();
    expect(openai().getAttribute('data-power-ready')).toBe('true');
  });

  it('[R1-14] the restart is announced from outside the card, which is a button', async () => {
    const f = await start(PAID, FREE);
    f.actions.restartEngine.mockImplementationOnce(() => new Promise<RestartOutcome>(() => undefined));
    fireEvent.click(card('pictures'));
    fireEvent.click(choice('none'));
    await flush();
    expect(document.querySelector('button [role="status"]')).toBeNull();
    expect([...document.querySelectorAll('[role="status"]')].some(region => region.textContent === COPY.restarting)).toBe(true);
  });

  it('says on the card when paid images are switched off in Preferences', async () => {
    await start(PAID);
    expect(card('pictures').querySelector('[data-power-line]')?.getAttribute('data-power-line')).toBe('plain');
    act(() => { usePaidImageGenerationPreference.getState().setChoice(false); });
    try { expect(card('pictures').textContent).toContain(COPY.paidImagesOff); }
    finally { act(() => { usePaidImageGenerationPreference.setState({ choice: null }); localStorage.clear(); }); }
  });

  /** Test refuses the OpenAI key, then a new one is pasted from the Pictures list. */
  const refuseAndReplace = async (f: ReturnType<typeof fakeHost>) => {
    f.actions.testProviderKey.mockResolvedValue('rejected');
    await act(async () => { fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.test })); });
    await flush();
    fireEvent.click(card('pictures'));
    await act(async () => { fireEvent.click(within(row('[data-power-choice="openai"]')).getByRole('button', { name: COPY.replaceKey })); });
    const field = within(row('[data-power-choice="openai"]')).getByLabelText('OpenAI API key') as HTMLInputElement;
    fireEvent.change(field, { target: { value: FAKE_KEY } });
    await act(async () => { fireEvent.submit(field.form!); });
    await flush();
  };

  describe('the suggestion', () => {
    const none: DesktopEngineSetup = { ...SETUP, planner: { chosen: null, choices: ['claude-cli', 'codex-cli', 'openai', 'gemini'] }, pictures: { chosen: null, choices: ['gemini', 'openai', 'none'], saved: null } };
    const facts = (signedIn: boolean, keys: Array<'openai' | 'gemini'>) => ({ clis: [{ id: 'claude' as const, installed: true, signedIn: signedIn ? 'yes' as const : 'no' as const }], savedKeys: new Set(keys), keyTests: {} });

    it('never proposes a key for Thinking', () => {
      expect(powerSuggestion(none, facts(false, ['openai', 'gemini']))).toBeNull();
      expect(powerSuggestion(none, facts(true, ['openai', 'gemini']))?.request).toEqual({ planner: 'claude-cli', pictures: 'gemini', keyUse: { provider: 'gemini', allowed: true } });
      expect(powerSuggestion(none, facts(true, []))).toMatchObject({ spend: null, request: { planner: 'claude-cli' } });
    });

    it('[R1-10] Use This Setup hands focus to the card it fills', async () => {
      const f = await start(none, FREE);
      const use = screen.getByRole('button', { name: COPY.useSetup });
      use.focus();
      await act(async () => { fireEvent.click(use); });
      await flush();
      expect(f.actions.configureEngine).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(card('thinking'));
    });

    it('[R1-13] does not hide that the chosen planner is signed out', async () => {
      await start({ ...none, planner: { chosen: 'codex-cli', choices: ['claude-cli', 'codex-cli'], saved: 'codex-cli' } });
      expect(row('[data-power-suggestion]')).not.toBeNull();
      expect(within(row('[data-planner-notice="not-signed-in"]')).getByRole('button', { name: COPY.signIn })).toBeTruthy();
    });

    it('leaves a choice the person made alone', () => {
      expect(powerSuggestion(FREE, facts(true, ['gemini']))).toBeNull();
      expect(powerSuggestion({ ...none, pictures: FREE.pictures }, facts(true, ['gemini']))?.request).toEqual({ planner: 'claude-cli' });
    });

    it('says what it will spend beside the button that says yes', async () => {
      const f = await start(none);
      const box = row('[data-power-suggestion]');
      expect(box.querySelector('[data-power-suggestion-spend]')?.textContent).toContain(COPY.picturesSpend);
      await act(async () => { fireEvent.click(within(box).getByRole('button', { name: COPY.useSetup })); });
      await flush();
      expect(requests(f)).toEqual([{ planner: 'claude-cli', pictures: 'openai', keyUse: { provider: 'openai', allowed: true } }]);
    });
  });
});
