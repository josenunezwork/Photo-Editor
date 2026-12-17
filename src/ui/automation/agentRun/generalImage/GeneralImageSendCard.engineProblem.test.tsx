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

/** The desktop app's Accounts section, answering its offline sign-in check with `signedIn`. */
function desktopAccounts(signedIn: 'yes' | 'no' | 'unknown' | Error) {
  let changed: ((list: DesktopAccountList) => void) | null = null;
  const list = (state: 'yes' | 'no' | 'unknown'): DesktopAccountList => ({ clis: [{ id: 'claude', installed: true, signedIn: state }, { id: 'codex', installed: true, signedIn: state }] });
  const accounts = {
    list: vi.fn(), signIn: vi.fn(),
    refresh: vi.fn(async () => { if (signedIn instanceof Error) throw signedIn; return { ok: true, value: list(signedIn) }; }),
    onChanged: vi.fn((listener: (next: DesktopAccountList) => void) => { changed = listener; return () => { changed = null; }; }),
  } as unknown as PlatformAccountsSection;
  installPlatformHost({ ...webHost, accounts });
  return { accounts, signInNow: () => act(() => { changed?.(list('yes')); }) };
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

describe('Send card on the desktop app: its offline sign-in check makes a remembered sign-out fresh', () => {
  const remembered: GeneralImageEngineProblem = { kind: 'cli-signed-out', tool: 'claude-cli' };

  it('signed in now: no warning, Send on', async () => {
    const { accounts } = desktopAccounts('yes');
    const { line, send } = card(worker('claude-cli', { engineProblem: remembered }));
    await waitFor(() => expect(line()).toBeNull());
    expect(send().disabled).toBe(false);
    expect(accounts.refresh).toHaveBeenCalledTimes(1);
  });

  it('signed out now: says where to sign in and holds Send back, then lets it go once the person signs in, without a restart', async () => {
    const { signInNow } = desktopAccounts('no');
    const { line, send } = card(worker('codex-cli', { engineProblem: { kind: 'cli-signed-out', tool: 'codex-cli' } }));
    await waitFor(() => expect(line()?.getAttribute('data-general-image-send-engine-problem')).toBe('blocking'));
    expect(line()?.textContent).toBe('The Codex command-line tool isn’t signed in. In Preferences › Accounts…, choose Sign in… for Codex, then send again.');
    expect(send().disabled).toBe(true);
    signInNow();
    await waitFor(() => expect(line()).toBeNull());
    expect(send().disabled).toBe(false);
  });

  it('no answer from the check: the warning stays and Send stays on', async () => {
    const { accounts } = desktopAccounts(new Error('unavailable'));
    const { line, send } = card(worker('claude-cli', { engineProblem: remembered }));
    await waitFor(() => expect(accounts.refresh).toHaveBeenCalled());
    expect(line()?.getAttribute('data-general-image-send-engine-problem')).toBe('warning');
    expect(send().disabled).toBe(false);
  });
});
