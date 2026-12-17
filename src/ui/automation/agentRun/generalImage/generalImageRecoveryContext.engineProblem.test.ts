import { describe, expect, it } from 'vitest';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as MODEL_COPY } from '@/automationRuntime/generalImage/generalImageModelRoutingCopy';
import { engineProblemSentence } from './engineProblemCopy';
import { generalImageFailureHelp } from './generalImageFailureHelp';
import { generalImageFailureCause } from './generalImageRecoveryContext';
import { GENERAL_IMAGE_FAILURE_CAUSE_COPY } from './generalImageRecoveryCopy';

// What the request had when the Claude planner's sign-in had expired: the engine refused the first planner turn.
const signedOut = {
  taskId: 'task', phase: 'failed', terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-auth',
  engineProblem: { kind: 'cli-signed-out', tool: 'claude-cli' },
  error: 'The Claude CLI is not signed in, so every planner and critic turn is refused. /Users/someone/.local/bin/claude',
  notice: null, candidates: [], steps: [], modelCalls: 1, transitionPending: false, imageServiceFailure: null,
} as unknown as GeneralImageTaskView;
const help = (view: GeneralImageTaskView) => generalImageFailureHelp(view, { selected: null, canRetry: false, canRetryExpired: false, canTryOnDevice: false });

describe('a stopped request says the engine’s reason and its next step', () => {
  it('says the sign-in is missing, not that no usable answer came back', () => {
    const sentence = engineProblemSentence({ kind: 'cli-signed-out', tool: 'claude-cli' });
    expect(generalImageFailureCause(signedOut)).toBe(sentence);
    expect(help(signedOut)?.sentence).toBe(sentence);
    expect(sentence).not.toBe(GENERAL_IMAGE_FAILURE_CAUSE_COPY['provider-unavailable']);
  });

  it('says each closed reason the engine sends with the failure', () => {
    for (const engineProblem of [
      { kind: 'cli-missing', tool: 'codex-cli' }, { kind: 'usage-limit', tool: 'agy-cli' }, { kind: 'key-missing', tool: 'gemini' },
      { kind: 'key-refused', tool: 'openai' }, { kind: 'sandbox-down' }, { kind: 'offline', tool: 'gemini' },
      { kind: 'provider-refused', tool: 'openai' }, { kind: 'timed-out', tool: 'claude-cli' },
    ] as const) {
      const view = { ...signedOut, engineProblem };
      expect(generalImageFailureCause(view)).toBe(engineProblemSentence(engineProblem));
      // A refusal with nothing delivered ends as `partial`; it is presented as failed and says the same.
      expect(generalImageFailureCause({ ...view, phase: 'partial' })).toBe(engineProblemSentence(engineProblem));
    }
  });

  it('names a closed cause the engine sent without a problem, instead of the vague sentence', () => {
    expect(generalImageFailureCause({ ...signedOut, engineProblem: null, modelRefusalCause: 'provider-rate-limited' })).toBe(MODEL_COPY.refusal['provider-rate-limited']);
  });

  it('keeps today’s sentence for an unknown reason', () => {
    expect(generalImageFailureCause({ ...signedOut, engineProblem: null, modelRefusalCause: null })).toBe(GENERAL_IMAGE_FAILURE_CAUSE_COPY['provider-unavailable']);
    expect(generalImageFailureCause({ ...signedOut, engineProblem: undefined, modelRefusalCause: undefined } as unknown as GeneralImageTaskView)).toBe(GENERAL_IMAGE_FAILURE_CAUSE_COPY['provider-unavailable']);
  });

  it('never names a problem for an end that is not the engine’s', () => {
    expect(generalImageFailureCause({ ...signedOut, terminalReason: 'internal' })).toBe(GENERAL_IMAGE_FAILURE_CAUSE_COPY.internal);
    expect(generalImageFailureCause({ ...signedOut, terminalReason: 'expired', phase: 'failed' })).toBe(GENERAL_IMAGE_FAILURE_CAUSE_COPY.expired);
  });

  it('shows nothing private from the engine: no log line, path or role name', () => {
    for (const text of [generalImageFailureCause(signedOut), help(signedOut)?.sentence]) {
      expect(text).not.toContain('CLI is not signed in');
      expect(text).not.toMatch(/\/Users|\/|planner|critic/);
    }
  });
});
