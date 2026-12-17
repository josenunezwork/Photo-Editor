// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import { GeneralImageSendCard } from './GeneralImageSendCard';
import { engineProblemSentence } from './engineProblemCopy';
import { GENERAL_IMAGE_SEND_CARD_COPY as COPY } from './generalImageSendCardCopy';

afterEach(cleanup);

const claudeWorker = (extra: Partial<GeneralImageWorkerStatus> = {}): GeneralImageWorkerStatus => ({
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker-test', runtime: 'ready', provider: 'claude-cli', model: 'claude-test', providerReady: true,
  modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, plannerProvider: 'claude-cli', plannerAdapterRevision: 'claude-cli-stream-json-v1' } as GeneralImageWorkerStatus['modelRouting'],
  imageService: null, ...extra,
});

function card(worker: GeneralImageWorkerStatus) {
  const onSend = vi.fn();
  const view = render(<GeneralImageSendCard goal="Remove the sticker" worker={worker} photoUrl={null} maxModelCostMicros={0}
    sending={false} blockedReason={null} onSend={onSend} onMoreOptions={vi.fn()} />);
  return { ...view, onSend, send: () => screen.getByRole('button', { name: COPY.sendWithPhoto }), wordsOnly: () => screen.getByRole('button', { name: COPY.sendWithoutPhoto }) };
}

describe('Send card, before Send: a planner that cannot be used is said, and Send is not offered', () => {
  it('says the planner’s sign-in is missing and keeps both sends off', () => {
    const problem: GeneralImageEngineProblem = { kind: 'cli-signed-out', tool: 'claude-cli' };
    const { container, send, wordsOnly } = card(claudeWorker({ engineProblem: problem }));
    expect(container.querySelector('[data-general-image-send-engine-problem]')?.textContent).toBe(engineProblemSentence(problem));
    expect((send() as HTMLButtonElement).disabled).toBe(true);
    expect((wordsOnly() as HTMLButtonElement).disabled).toBe(true);
    expect(container.textContent).not.toContain(COPY.connecting);
    expect(container.querySelector('[data-general-image-send-recipient]')).toBeNull();
  });

  it('says a missing tool, a missing key and a stopped sandbox instead of waiting or a generic sign-in line', () => {
    for (const [problem, extra] of [
      [{ kind: 'cli-missing', tool: 'claude-cli' }, { providerReady: false }],
      [{ kind: 'key-missing', tool: 'gemini' }, { providerReady: false }],
      [{ kind: 'sandbox-down' }, { runtime: 'unavailable' }],
    ] as const) {
      const { container, send, unmount } = card(claudeWorker({ ...extra, engineProblem: problem }));
      expect(container.querySelector('[data-general-image-send-engine-problem]')?.textContent).toBe(engineProblemSentence(problem));
      expect((send() as HTMLButtonElement).disabled).toBe(true);
      expect(container.textContent).not.toContain(COPY.connecting);
      unmount();
    }
  });

  it('blocks a usage limit until its reset, and offers Send for a limit with no known reset', () => {
    const later = card(claudeWorker({ engineProblem: { kind: 'usage-limit', tool: 'claude-cli', until: Date.now() + 3_600_000 } }));
    expect((later.send() as HTMLButtonElement).disabled).toBe(true);
    later.unmount();
    const unknown = card(claudeWorker({ engineProblem: { kind: 'usage-limit', tool: 'claude-cli' } }));
    expect((unknown.send() as HTMLButtonElement).disabled).toBe(false);
  });

  it('offers Send as before when the engine reports no problem', () => {
    const { container, send } = card(claudeWorker());
    expect(container.querySelector('[data-general-image-send-engine-problem]')).toBeNull();
    expect((send() as HTMLButtonElement).disabled).toBe(false);
  });
});
