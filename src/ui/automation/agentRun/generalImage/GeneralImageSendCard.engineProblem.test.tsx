// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import type { DesktopAccountList } from '@/lib/platform/host/desktopBridgeContract';
import { getPlatformHost, installPlatformHost, type PlatformAccountsSection } from '@/lib/platform/host/platformHost';
import { GeneralImageSendCard } from './GeneralImageSendCard';
import { engineProblemSentence } from './engineProblemCopy';
import { GENERAL_IMAGE_SEND_CARD_COPY as COPY } from './generalImageSendCardCopy';
import { ENGINE_PROBLEM_FIX_COPY as FIX_COPY } from './engineProblemFixCopy';

const webHost = getPlatformHost();
afterEach(() => { cleanup(); installPlatformHost(webHost); });

const worker = (provider: string, extra: Partial<GeneralImageWorkerStatus> = {}): GeneralImageWorkerStatus => ({
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker-test', runtime: 'ready', provider, model: 'model-test', providerReady: true,
  modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, plannerProvider: provider } as GeneralImageWorkerStatus['modelRouting'],
  imageService: null, ...extra,
});

function card(status: GeneralImageWorkerStatus) {
  const onSend = vi.fn();
  const view = render(<GeneralImageSendCard goal="Remove the sticker" worker={status} photoUrl={null} maxModelCostMicros={0}
    sending={false} blockedReason={null} onSend={onSend} onMoreOptions={vi.fn()} />);
  const send = () => screen.getByRole('button', { name: COPY.sendWithPhoto }) as HTMLButtonElement;
  const wordsOnly = () => screen.getByRole('button', { name: COPY.sendWithoutPhoto }) as HTMLButtonElement;
  const line = () => view.container.querySelector('[data-general-image-send-engine-problem]');
  return { ...view, onSend, send, wordsOnly, line };
}

/** The desktop app's Accounts section: its offline sign-in check answers `answer.state` (changeable later). */
function desktopAccounts(initial: 'yes' | 'no' | 'unknown' | Error) {
  const answer = { state: initial };
  let changed: ((list: DesktopAccountList) => void) | null = null;
  const list = (state: 'yes' | 'no' | 'unknown'): DesktopAccountList => ({ clis: [{ id: 'claude', installed: true, signedIn: state }, { id: 'codex', installed: true, signedIn: state }] });
  const accounts = {
    list: vi.fn(), signIn: vi.fn(),
    refresh: vi.fn(async () => { if (answer.state instanceof Error) throw answer.state; return { ok: true, value: list(answer.state) }; }),
    onChanged: vi.fn((listener: (next: DesktopAccountList) => void) => { changed = listener; return () => { changed = null; }; }),
  } as unknown as PlatformAccountsSection;
  installPlatformHost({ ...webHost, accounts });
  return { accounts, answer, announce: (state: 'yes' | 'no') => act(() => { changed?.(list(state)); }) };
}

describe('Send card: remembered news is a warning and never holds Send back', () => {
  it.each(['claude-cli', 'codex-cli', 'agy-cli'] as const)('a sign-out a %s turn met: says it, and Send stays on so signing in again is enough', tool => {
    const problem: GeneralImageEngineProblem = { kind: 'cli-signed-out', tool };
    const { send, wordsOnly, line } = card(worker(tool, { engineProblem: problem }));
    expect(line()?.getAttribute('data-general-image-send-engine-problem')).toBe('warning');
    expect(line()?.textContent).toBe(engineProblemSentence(problem));
    expect(send().disabled).toBe(false);
    expect(wordsOnly().disabled).toBe(false);
  });

  it('a signed-out critic, one refused key and a used-up quota with a reset ahead also leave Send on', () => {
    for (const [provider, problem] of [
      ['claude-cli', { kind: 'cli-signed-out' }],
      ['openai', { kind: 'key-refused', tool: 'openai' }],
      ['claude-cli', { kind: 'usage-limit', tool: 'claude-cli', until: Date.now() + 3_600_000 }],
    ] as const) {
      const { send, line, unmount } = card(worker(provider, { engineProblem: problem }));
      expect(line()?.getAttribute('data-general-image-send-engine-problem')).toBe('warning');
      expect(send().disabled).toBe(false);
      unmount();
    }
  });

  it('holds Send back only for what the engine checked just now: a missing tool, a missing key, a stopped sandbox', () => {
    for (const [problem, extra] of [
      [{ kind: 'cli-missing', tool: 'claude-cli', checked: true }, { providerReady: false }],
      [{ kind: 'key-missing', tool: 'gemini', checked: true }, { providerReady: false }],
      [{ kind: 'sandbox-down', checked: true }, { runtime: 'unavailable' }],
      [{ kind: 'sandbox-recovering', checked: true }, { runtime: 'unavailable' }],
    ] as const) {
      const { container, send, line, unmount } = card(worker('claude-cli', { ...extra, engineProblem: problem }));
      expect(line()?.getAttribute('data-general-image-send-engine-problem')).toBe('blocking');
      expect(line()?.textContent).toBe(engineProblemSentence(problem));
      expect(send().disabled).toBe(true);
      expect(container.textContent).not.toContain(COPY.connecting);
      unmount();
    }
  });

  it('offers Send as before when the engine reports no problem', () => {
    const { line, send } = card(worker('claude-cli'));
    expect(line()).toBeNull();
    expect(send().disabled).toBe(false);
  });
});

describe('Send card on the desktop app: its sign-in check clears the warning on "yes" and never holds Send back', () => {
  const remembered: GeneralImageEngineProblem = { kind: 'cli-signed-out', tool: 'claude-cli' };
  const warning = 'The Claude Code command-line tool isn’t signed in. In Preferences → Accounts…, choose Sign In… for Claude Code, then send again.';
  const signedOutCard = async () => {
    const desktop = desktopAccounts('no');
    const view = card(worker('claude-cli', { engineProblem: remembered }));
    await waitFor(() => expect(desktop.accounts.refresh).toHaveBeenCalledTimes(1));
    expect(view.line()?.getAttribute('data-general-image-send-engine-problem')).toBe('warning');
    expect(view.line()?.textContent).toBe(warning);
    expect(view.send().disabled).toBe(false);
    return { ...desktop, ...view };
  };

  it('signed in now: no warning, Send on', async () => {
    const { accounts } = desktopAccounts('yes');
    const { line, send } = card(worker('claude-cli', { engineProblem: remembered }));
    await waitFor(() => expect(line()).toBeNull());
    expect(send().disabled).toBe(false);
    expect(accounts.refresh).toHaveBeenCalledTimes(1);
  });

  it('signs in via Accounts: Send was on all along, and the announced sign-in clears the warning', async () => {
    const { announce, line, send } = await signedOutCard();
    announce('yes');
    await waitFor(() => expect(line()).toBeNull());
    expect(send().disabled).toBe(false);
  });

  it('signs in from their own Terminal, with nothing announced: the warning stays and Send is on', async () => {
    const { answer, line, send, onSend } = await signedOutCard();
    answer.state = 'yes';
    send().click();
    expect(onSend).toHaveBeenCalledWith(true);
    expect(line()?.getAttribute('data-general-image-send-engine-problem')).toBe('warning');
  });

  it('signs in 16 minutes later, after the app stopped re-checking: Send is on', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { answer, send, rerender } = await signedOutCard();
      answer.state = 'yes';
      await act(async () => { await vi.advanceTimersByTimeAsync(16 * 60_000); });
      rerender(<GeneralImageSendCard goal="Remove the sticker" worker={worker('claude-cli', { engineProblem: remembered })} photoUrl={null} maxModelCostMicros={0}
        sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
      expect(send().disabled).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('a stale "no" announced after the change, or fresh status reads: Send stays on', async () => {
    const { announce, send, line, rerender } = await signedOutCard();
    announce('no');
    rerender(<GeneralImageSendCard goal="Remove the sticker" worker={worker('claude-cli', { engineProblem: { ...remembered } })} photoUrl={null} maxModelCostMicros={0}
      sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
    expect(line()?.getAttribute('data-general-image-send-engine-problem')).toBe('warning');
    expect(send().disabled).toBe(false);
  });

  it('card reopened: Send is on whether the check now says no or yes', async () => {
    const first = await signedOutCard();
    first.unmount();
    const again = card(worker('claude-cli', { engineProblem: remembered }));
    await waitFor(() => expect(first.accounts.refresh).toHaveBeenCalledTimes(2));
    expect(again.send().disabled).toBe(false);
    again.unmount();
    first.answer.state = 'yes';
    const signedIn = card(worker('claude-cli', { engineProblem: remembered }));
    await waitFor(() => expect(signedIn.line()).toBeNull());
    expect(signedIn.send().disabled).toBe(false);
  });

  it('no answer from the check: the warning stays and Send stays on', async () => {
    const { accounts } = desktopAccounts(new Error('unavailable'));
    const { line, send } = card(worker('claude-cli', { engineProblem: remembered }));
    await waitFor(() => expect(accounts.refresh).toHaveBeenCalled());
    expect(line()?.getAttribute('data-general-image-send-engine-problem')).toBe('warning');
    expect(send().disabled).toBe(false);
  });
});

describe('Send card: the fix sits under the sentence and changes nothing about Send', () => {
  const fixRow = (container: HTMLElement) => container.querySelector('[data-engine-problem-fix]');

  it('blocking, on the desktop app: Open Accounts directly under the sentence, primary, and Send still off', () => {
    desktopAccounts('unknown');
    const problem: GeneralImageEngineProblem = { kind: 'cli-missing', tool: 'claude-cli', checked: true };
    const { container, send, wordsOnly, line } = card(worker('claude-cli', { providerReady: false, engineProblem: problem }));
    const row = fixRow(container);
    expect(line()?.nextElementSibling).toBe(row);
    const button = screen.getByRole('button', { name: FIX_COPY.openAccounts });
    expect(row?.contains(button)).toBe(true);
    expect(button.className).toContain('bg-ask-action');
    expect(send().disabled).toBe(true);
    expect(wordsOnly().disabled).toBe(true);
  });

  it('warning, on the web: Copy Sign-In Command under the sentence, quiet, and Send and the recipients exactly as without it', () => {
    const problem: GeneralImageEngineProblem = { kind: 'cli-signed-out', tool: 'claude-cli' };
    const plain = card(worker('claude-cli'));
    const recipientsBefore = plain.container.querySelector('[data-general-image-send-recipient]')?.textContent;
    plain.unmount();
    const { container, send, wordsOnly, line } = card(worker('claude-cli', { engineProblem: problem }));
    expect(line()?.nextElementSibling).toBe(fixRow(container));
    const button = screen.getByRole('button', { name: FIX_COPY.copySignIn });
    expect(button.className).not.toContain('bg-ask-action');
    expect(send().disabled).toBe(false);
    expect(wordsOnly().disabled).toBe(false);
    expect(container.querySelector('[data-general-image-send-recipient]')?.textContent).toBe(recipientsBefore);
  });

  it('no problem, no fix row', () => {
    const { container } = card(worker('claude-cli'));
    expect(fixRow(container)).toBeNull();
  });
});
