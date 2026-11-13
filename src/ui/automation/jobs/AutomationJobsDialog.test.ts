// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AutomationJobRecord } from '@/lib/automation/project/jobs/index';
import { isAutomationWorkspaceTarget } from '@/lib/shell/keymap';
import { AUTOMATION_PANEL_COMMAND_EVENT } from '@/lib/shell/panelDock';
import {
  clearInteractiveAgentRunRecoveryBridgeForTests,
  subscribeInteractiveAgentRunRecovery,
} from '@/automationRuntime/interactiveAgentRunRecoveryBridge';

import {
  AUTOMATION_JOBS_DIALOG_ANNOUNCEMENT_MS,
  AUTOMATION_JOBS_EMPTY_COPY,
  AUTOMATION_JOBS_CONTINUE_INTERACTIVE_AGENT_RUN_EVENT,
  automationJobResumeAvailability,
  automationJobResumeHandoff,
  automationJobsExactTargetResolution,
  automationJobsExactTargetHandoff,
  automationJobsMaySetExactTargetVerification,
  automationJobsMayFocusExactTargetDestination,
  automationJobsMayUseRetryFocusAllowance,
  automationJobsExactTargetSelector,
  automationJobsFocusCandidates,
  automationJobsFocusTarget,
  automationJobsHealthActionLabel,
  automationJobsMayFocusAfterRefresh,
  automationJobsMayTakeExactTargetFocus,
  automationJobsShouldResolveExactTarget,
  automationJobCancelCopy,
  automationJobReviewAcknowledgement,
  automationJobsDialogFooter,
  automationJobsDialogHealthPresentation,
  automationJobsRefreshFeedback,
  automationJobsVisibleRefreshFeedback,
  dispatchAutomationJobsContinueInteractiveAgentRun,
  openInteractiveAgentRunRecovery,
  refreshAutomationJobsWithoutUnhandledRejection,
} from './AutomationJobsDialog';
import { automationJobsHealth } from './automationJobsHealth';
import {
  AUTOMATION_JOBS_REFRESH_LABEL,
  AUTOMATION_JOBS_RESUME_SAVED_COPY,
} from './automationJobsCopy';

describe('Automation Jobs dialog contracts', () => {
  it('uses the bounded announcement duration', () => {
    expect(AUTOMATION_JOBS_DIALOG_ANNOUNCEMENT_MS).toBe(2000);
  });
});

describe('Review to Jobs exact-row handoff', () => {
  const target = { jobId: 'job.[exact]:7', requestToken: 'request-7' };

  afterEach(() => {
    document.body.replaceChildren();
    if (globalThis.CSS === undefined) {
      Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { escape: escapeCssIdentifier } });
    }
  });

  const escapeCssIdentifier = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, (character) => `\\${character}`);

  if (globalThis.CSS === undefined) {
    Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { escape: escapeCssIdentifier } });
  }

  it('uses an escaped exact-row selector across every lifecycle section', () => {
    const root = document.createElement('div');
    const attention = document.createElement('article');
    attention.dataset.automationJob = target.jobId;
    root.append(attention);
    document.body.append(root);

    expect(automationJobsExactTargetSelector(target)).toBe(
      `[data-automation-job="${CSS.escape(target.jobId)}"]`,
    );
    expect(automationJobsExactTargetResolution(root, target, 'ready', false)).toBe('exact');
  });

  it('waits through hydration, then truthfully distinguishes a missing snapshot from an error', () => {
    const root = document.createElement('div');
    document.body.append(root);

    expect(automationJobsExactTargetResolution(null, target, 'ready', true)).toBe('pending');
    expect(automationJobsExactTargetResolution(root, target, 'loading', false)).toBe('pending');
    expect(automationJobsExactTargetResolution(root, target, 'error', true)).toBe('pending');
    expect(automationJobsExactTargetResolution(root, target, 'ready', false)).toBe('pending');
    expect(automationJobsExactTargetResolution(root, target, 'ready', true)).toBe('missing');
    expect(
      automationJobsFocusTarget(
        automationJobsFocusCandidates(false, true),
        (candidate) => candidate === '#automation-jobs-history',
      ),
    ).toBe('#automation-jobs-history');
  });

  it('consumes one target token once, so refreshes and reclassification cannot refocus it', () => {
    expect(automationJobsShouldResolveExactTarget(null, target)).toBe(true);
    expect(automationJobsShouldResolveExactTarget('request-7', target)).toBe(false);
    expect(automationJobsShouldResolveExactTarget('request-8', target)).toBe(true);
  });

  it('keeps protected exact rows and unverified refreshes pending for a later Review retry', () => {
    expect(automationJobsExactTargetHandoff('exact', false, false)).toBe('pending');
    expect(automationJobsExactTargetHandoff('pending', true, false)).toBe('pending');
    expect(automationJobsExactTargetHandoff('pending', true, true)).toBe('unverified');
    expect(automationJobsExactTargetHandoff('exact', true, false)).toBe('exact');
    expect(automationJobsExactTargetHandoff('missing', false, true)).toBe('missing');
  });

  it('rejects a closed dialog’s stale refresh result but admits the current retry result', () => {
    expect(automationJobsMaySetExactTargetVerification(3, 2, false, 'request-7', 'request-7')).toBe(false);
    expect(automationJobsMaySetExactTargetVerification(3, 2, true, 'request-7', 'request-7')).toBe(false);
    expect(automationJobsMaySetExactTargetVerification(3, 3, true, 'request-8', 'request-7')).toBe(false);
    expect(automationJobsMaySetExactTargetVerification(4, 4, true, 'request-7', 'request-7')).toBe(true);
  });

  it('keeps a deferred old-open completion from settling a reopened target', async () => {
    let resolveOldRefresh: ((value: boolean) => void) | undefined;
    const oldRefresh = new Promise<boolean>((resolve) => { resolveOldRefresh = resolve; });
    const oldGeneration = 1;
    const reopenedGeneration = 2;
    const applyOldCompletion = oldRefresh.then((succeeded) =>
      succeeded && automationJobsMaySetExactTargetVerification(
        reopenedGeneration, oldGeneration, true, 'request-7', 'request-7',
      ),
    );

    resolveOldRefresh?.(true);
    await expect(applyOldCompletion).resolves.toBe(false);
  });

  it('lets a successful retry verify an absent target after an opening refresh failure', () => {
    expect(automationJobsExactTargetHandoff('pending', true, true)).toBe('unverified');
    expect(automationJobsMaySetExactTargetVerification(6, 6, true, 'request-7', 'request-7')).toBe(true);
    expect(automationJobsExactTargetResolution(document.createElement('div'), target, 'ready', true)).toBe('missing');
    expect(automationJobsExactTargetHandoff('missing', false, false)).toBe('missing');
  });

  it('permits only the unchanged explicit Retry control to reveal a recovered exact row', () => {
    const root = document.createElement('div');
    const retry = document.createElement('button');
    const otherControl = document.createElement('input');
    root.append(retry, otherControl);
    document.body.append(root);
    const allowance = { element: retry, generation: 9, requestToken: target.requestToken };

    const retryMayReveal = automationJobsMayUseRetryFocusAllowance(allowance, 9, target.requestToken, retry);
    const movedFocusMayReveal = automationJobsMayUseRetryFocusAllowance(allowance, 9, target.requestToken, otherControl);
    expect(retryMayReveal).toBe(true);
    const recovered = automationJobsExactTargetHandoff('exact', retryMayReveal, false);
    expect(recovered).toBe('exact');
    expect(automationJobsMayFocusExactTargetDestination(recovered, retryMayReveal, root)).toBe(true);
    expect(movedFocusMayReveal).toBe(false);
    otherControl.focus();
    const protectedHandoff = automationJobsExactTargetHandoff('exact', movedFocusMayReveal, false);
    expect(protectedHandoff).toBe('pending');
    expect(automationJobsMayFocusExactTargetDestination(protectedHandoff, movedFocusMayReveal, root)).toBe(false);
    expect(automationJobsMayUseRetryFocusAllowance(allowance, 10, target.requestToken, retry)).toBe(false);
    expect(automationJobsMayUseRetryFocusAllowance(allowance, 9, 'new-request', retry)).toBe(false);
  });

  it('leaves user typing, editable content, and nested modal focus alone', () => {
    const root = document.createElement('div');
    const input = document.createElement('input');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const nestedDialog = document.createElement('div');
    nestedDialog.setAttribute('role', 'dialog');
    const nestedButton = document.createElement('button');
    nestedDialog.append(nestedButton);
    root.append(input, editable, nestedDialog);
    document.body.append(root);

    expect(automationJobsMayTakeExactTargetFocus(root, root)).toBe(true);
    const button = document.createElement('button');
    root.append(button);
    expect(automationJobsMayTakeExactTargetFocus(root, input)).toBe(false);
    expect(automationJobsMayTakeExactTargetFocus(root, editable)).toBe(false);
    expect(automationJobsMayTakeExactTargetFocus(root, nestedButton)).toBe(false);
    expect(automationJobsMayTakeExactTargetFocus(root, button)).toBe(false);
  });

  it('keeps the target prop and escaped row selector wired into the dialog effect', () => {
    const source = readFileSync(join(process.cwd(), 'src/ui/automation/jobs/AutomationJobsDialog.tsx'), 'utf8');
    expect(source).toContain('exactTarget?: AutomationJobsExactTarget | null');
    expect(source).toContain('automationJobsExactTargetSelector(exactTarget)');
    expect(source).toContain('resolvedExactTargetToken.current = exactTarget.requestToken');
    expect(source).toContain("openingRefreshState === 'succeeded'");
    expect(source).toContain('automationJobsExactTargetHandoff(');
  });

  it('pins the footer with Close outside the scrolling body', () => {
    const source = readFileSync(join(process.cwd(), 'src/ui/automation/jobs/AutomationJobsDialog.tsx'), 'utf8');
    const bodyStart = source.indexOf('<main className="min-h-0 flex-1 overflow-y-auto');
    const bodyEnd = source.indexOf('</main>', bodyStart);
    const footer = source.indexOf('<footer', bodyStart);
    expect(bodyStart).toBeGreaterThan(0);
    expect(footer).toBeGreaterThan(bodyEnd);
    expect(source.slice(footer, source.indexOf('</footer>', footer))).toContain('shrink-0');
    expect(source.slice(footer, source.indexOf('</footer>', footer))).toContain('<Dialog.Close asChild>');
  });

  it('sizes the desktop surface to its content, capped at 800px, growing downward from a fixed top', () => {
    const source = readFileSync(join(process.cwd(), 'src/ui/automation/jobs/AutomationJobsDialog.tsx'), 'utf8');
    const surface = /data-automation-jobs-dialog="true"/.test(source)
      ? source.slice(source.indexOf('<Dialog.Content'), source.indexOf('data-automation-jobs-dialog="true"'))
      : '';
    expect(surface).toContain('sm:h-auto sm:max-h-[min(800px,calc(100dvh-48px))]');
    expect(surface).toContain('sm:top-[max(24px,calc(50dvh-400px))]');
    expect(surface).not.toContain('sm:h-[min(800px');
    expect(surface).not.toContain('sm:-translate-y-1/2');
    expect(source).not.toContain('height: `${surfaceHeight}px`');
  });
});

describe('interactive Agent Run handoff event', () => {
  afterEach(() => clearInteractiveAgentRunRecoveryBridgeForTests());
  it('emits only the verified local checkpoint locator and grants no authority', () => {
    const receive = vi.fn();
    window.addEventListener(
      AUTOMATION_JOBS_CONTINUE_INTERACTIVE_AGENT_RUN_EVENT,
      receive,
      { once: true },
    );

    dispatchAutomationJobsContinueInteractiveAgentRun({
      jobId: 'interactive-job',
      checkpointDigest: 'a'.repeat(64),
      authorityGranted: false,
    });

    expect(receive).toHaveBeenCalledTimes(1);
    const event = receive.mock.calls[0]?.[0] as CustomEvent;
    expect(event.detail).toEqual({
      jobId: 'interactive-job',
      checkpointDigest: 'a'.repeat(64),
      authorityGranted: false,
    });
    expect(Object.keys(event.detail)).toEqual([
      'jobId',
      'checkpointDigest',
      'authorityGranted',
    ]);
  });

  it('opens and focuses mounted narrow Automation before delivering recovery', () => {
    const goal = document.createElement('textarea');
    goal.id = 'agent-run-goal';
    document.body.append(goal);
    const sequence: string[] = [];
    const focusPanel = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: string }>).detail;
      if (detail?.command !== 'focus') return;
      sequence.push('panel-focus');
      goal.focus();
    };
    const receiveRecovery = () => sequence.push('recovery');
    window.addEventListener(AUTOMATION_PANEL_COMMAND_EVENT, focusPanel);
    window.addEventListener(
      AUTOMATION_JOBS_CONTINUE_INTERACTIVE_AGENT_RUN_EVENT,
      receiveRecovery,
    );

    try {
      openInteractiveAgentRunRecovery({
        jobId: 'interactive-job',
        checkpointDigest: 'b'.repeat(64),
        authorityGranted: false,
      });
      expect(sequence).toEqual(['panel-focus', 'recovery']);
      expect(document.activeElement).toBe(goal);
    } finally {
      window.removeEventListener(AUTOMATION_PANEL_COMMAND_EVENT, focusPanel);
      window.removeEventListener(
        AUTOMATION_JOBS_CONTINUE_INTERACTIVE_AGENT_RUN_EVENT,
        receiveRecovery,
      );
      goal.remove();
    }
  });

  it('queues a verified recovery locator until a lazy Agent Run host mounts', () => {
    dispatchAutomationJobsContinueInteractiveAgentRun({
      jobId: 'interactive-job',
      checkpointDigest: 'd'.repeat(64),
      authorityGranted: false,
    });
    const receive = vi.fn();
    subscribeInteractiveAgentRunRecovery(receive);
    expect(receive).toHaveBeenCalledOnce();
    expect(receive.mock.calls[0]?.[0]).toEqual({
      jobId: 'interactive-job',
      checkpointDigest: 'd'.repeat(64),
      authorityGranted: false,
    });
  });
});

function queuedProjectBatch(
  batchSummary: AutomationJobRecord['batchSummary'],
): Pick<AutomationJobRecord, 'status' | 'plan' | 'batchSummary'> {
  return {
    status: 'queued',
    batchSummary,
    plan: {
      schemaVersion: 1,
      kind: 'project-batch-v1',
      recipeId: 'recipe',
      recipeVersion: '1',
      recipeSnapshot: {
        id: 'recipe',
        name: 'Recipe',
        description: 'Recipe',
        loop: 'social-variants',
        tags: [],
        steps: [],
      },
      target: { kind: 'project', projectId: 'project' },
      parameters: {},
      attachments: [],
      steps: [],
    },
  };
}

describe('automationJobCancelCopy', () => {
  it('describes an untouched queued batch as not started', () => {
    expect(
      automationJobCancelCopy(
        queuedProjectBatch({
          total: 3,
          completed: 0,
          processed: 0,
          skipped: 0,
          exported: 0,
          nextOrdinal: 0,
          activeOrdinal: null,
          activeTimeMs: null,
          resumeSafety: 'safe',
        }),
      ),
    ).toMatchObject({
      title: 'Cancel Queued Batch?',
      body: 'This queued batch will not start. No target work or browser download requests have begun. Prior browser download requests cannot be retracted. Confirm any requested files were saved.',
      cancelLabel: 'Keep Queued',
    });
  });

  it('does not overstate saved browser downloads when a resumed batch returns to the queue', () => {
    expect(
      automationJobCancelCopy(
        queuedProjectBatch({
          total: 3,
          completed: 1,
          processed: 1,
          skipped: 0,
          exported: 1,
          nextOrdinal: 1,
          activeOrdinal: null,
          activeTimeMs: null,
          resumeSafety: 'safe',
        }),
      ),
    ).toMatchObject({
      title: 'Cancel Remaining Batch?',
      body: 'The remaining targets will not start. Prior browser download requests cannot be retracted. Confirm any requested files were saved.',
      cancelLabel: 'Keep Remaining Batch',
    });
  });

  it.each(['running', 'paused', 'interrupted'] as const)(
    'keeps %s cancellation truthful about earlier browser requests',
    (status) => {
      const copy = automationJobCancelCopy({
        ...queuedProjectBatch({
          total: 3,
          completed: 1,
          processed: 1,
          skipped: 0,
          exported: 1,
          nextOrdinal: 1,
          activeOrdinal: status === 'running' ? 1 : null,
          activeTimeMs: null,
          resumeSafety: 'safe',
        }),
        status,
      });

      expect(copy?.body).toContain(
        'Prior browser download requests cannot be retracted. Confirm any requested files were saved.',
      );
      expect(copy?.body).not.toMatch(
        /completed downloads remain available|downloads are not undone|does not undo completed downloads/i,
      );
    },
  );
});

describe('automationJobReviewAcknowledgement', () => {
  it('uses the authoritative returned status rather than the stale attention-row status', () => {
    // Another tab can terminalize a paused/interrupted row before this tab's
    // acknowledgement transaction commits. The returned record is durable;
    // the rendered row is only an old snapshot and must not choose Saved.
    const staleRenderedStatus: AutomationJobRecord['status'] = 'interrupted';
    const authoritativeReturnedStatus: AutomationJobRecord['status'] =
      'cancelled';

    expect(staleRenderedStatus).toBe('interrupted');
    expect(
      automationJobReviewAcknowledgement({
        status: authoritativeReturnedStatus,
      }),
    ).toEqual({
      announcement: 'Alert acknowledged. The job moved to History.',
      destination: 'history',
    });
  });

  it('keeps acknowledged operational work in Saved', () => {
    expect(automationJobReviewAcknowledgement({ status: 'paused' })).toEqual({
      announcement: 'Alert acknowledged. The saved job remains operational.',
      destination: 'saved',
    });
  });
});

describe('automationJobResumeAvailability', () => {
  it('disables Resume only for the known-unavailable runner in this tab', () => {
    expect(
      automationJobResumeAvailability({
        capability: { available: false, reason: 'web-locks-rejected' },
        latestPumpFailure: 'raw lock error',
      }),
    ).toEqual({
      disabled: true,
      description:
        'This tab could not obtain the Web Locks coordination required to resume Jobs. This applies only to this tab; another tab’s runner may differ.',
    });
  });

  it('does not turn an unavailable runner in this tab into a claim about peer tabs', () => {
    const availability = automationJobResumeAvailability({
      capability: { available: false, reason: 'insecure-context' },
      latestPumpFailure: null,
    });
    expect(availability.description).toContain(
      'This applies only to this tab; another tab’s runner may differ.',
    );
    expect(availability.description).not.toContain('will run');
  });

  it('keeps Resume available when the current tab has no known capability failure', () => {
    expect(automationJobResumeAvailability(undefined)).toEqual({
      disabled: false,
      description: null,
    });
    expect(
      automationJobResumeAvailability({
        capability: { available: true, mode: 'web-locks' },
        latestPumpFailure: 'runner stopped',
      }),
    ).toEqual({ disabled: false, description: null });
  });
});

describe('automationJobResumeHandoff', () => {
  it('uses the returned durable status for routing the reclassified row', () => {
    // The stale rendered row was Saved before Resume. The mutation result is
    // authoritative and moves it into Queued before row-local feedback paints.
    const staleRenderedStatus: AutomationJobRecord['status'] = 'paused';
    const authoritativeReturnedStatus: AutomationJobRecord['status'] = 'queued';

    expect(staleRenderedStatus).toBe('paused');
    expect(
      automationJobResumeHandoff({
        id: 'resume-job',
        status: authoritativeReturnedStatus,
      }),
    ).toEqual({
      announcement: AUTOMATION_JOBS_RESUME_SAVED_COPY,
      destination: 'queued',
      jobId: 'resume-job',
    });
  });

  it('keeps a concurrently claimed returned record focused in Running', () => {
    expect(
      automationJobResumeHandoff({ id: 'claimed-job', status: 'running' }),
    ).toEqual({
      announcement: AUTOMATION_JOBS_RESUME_SAVED_COPY,
      destination: 'running',
      jobId: 'claimed-job',
    });
  });
});

describe('Jobs degraded-health presentation', () => {
  const clear = {
    fatalLoadUnavailable: false,
    mutationUnconfirmed: false,
    runnerUnavailable: false,
    runnerStopped: false,
    snapshotStale: false,
  };

  it('renders fixed issue copy in precedence order without surfacing raw store errors', () => {
    const presentation = automationJobsDialogHealthPresentation(
      automationJobsHealth({
        ...clear,
        mutationUnconfirmed: true,
        runnerUnavailable: true,
        snapshotStale: true,
      }),
      'web-locks-rejected',
    );
    expect(presentation).toEqual({
      heading: 'Jobs Need Attention',
      bodies: [
        'The last Jobs change was not confirmed. Do not assume it took effect; review the saved job before trying again.',
        'The local runner is unavailable because this browser rejected the Web Locks request. Keep Jobs open and reload in a secure browser context before resuming queued work.',
        'Jobs could not refresh. This view shows the last saved local snapshot and may be out of date.',
      ],
    });
    expect(JSON.stringify(presentation)).not.toContain(
      'IndexedDB diagnostic secret',
    );
  });

  it('keeps footer status from contradicting degraded and fatal health', () => {
    expect(
      automationJobsDialogFooter(
        automationJobsHealth({ ...clear, snapshotStale: true }),
        true,
      ),
    ).toBe(
      'Jobs are degraded. Review the notices above before relying on the current view or runner.',
    );
    expect(
      automationJobsDialogFooter(
        automationJobsHealth({ ...clear, fatalLoadUnavailable: true }),
        true,
      ),
    ).toBe(
      'Job status is unavailable. Retry before relying on the current view or runner.',
    );
  });

  it('resolves workspace and launcher focus by source priority rather than DOM order', () => {
    const attention = '[data-automation-jobs-section="attention"] h2';
    const running = '[data-automation-jobs-section="running"] h2';
    const available = new Set([attention, running]);

    expect(automationJobsFocusCandidates(false, true)).toEqual([
      '#automation-jobs-health-heading',
      running,
      '[data-automation-jobs-section="queued"] h2',
      '[data-automation-jobs-section="saved"] h2',
      attention,
      '#automation-jobs-empty-heading',
      '#automation-jobs-history',
    ]);
    expect(
      automationJobsFocusTarget(
        automationJobsFocusCandidates(false, true),
        (candidate) => available.has(candidate),
      ),
    ).toBe(running);
    expect(
      automationJobsFocusTarget(
        automationJobsFocusCandidates(true, true),
        (candidate) => available.has(candidate),
      ),
    ).toBe(attention);
  });

  it('uses the same source priority after a clean recovery, independently of DOM order', () => {
    const attention = '[data-automation-jobs-section="attention"] h2';
    const saved = '[data-automation-jobs-section="saved"] h2';
    // Attention is intentionally listed first to model its earlier DOM position.
    const availableInDomOrder = [attention, saved];
    const isAvailable = (candidate: string) =>
      availableInDomOrder.includes(candidate);

    expect(
      automationJobsFocusTarget(
        automationJobsFocusCandidates(false, false),
        isAvailable,
      ),
    ).toBe(saved);
    expect(
      automationJobsFocusTarget(
        automationJobsFocusCandidates(true, false),
        isAvailable,
      ),
    ).toBe(attention);
  });

  it('falls back to the History heading when it is the only available Jobs focus target', () => {
    expect(
      automationJobsFocusTarget(
        automationJobsFocusCandidates(false, false),
        (candidate) => candidate === '#automation-jobs-history',
      ),
    ).toBe('#automation-jobs-history');
  });

  it('consumes an observational refresh rejection after the store call has run', async () => {
    let healthPublished = false;
    await expect(
      refreshAutomationJobsWithoutUnhandledRejection(async () => {
        healthPublished = true;
        throw new Error('diagnostic detail remains in store only');
      }),
    ).resolves.toBe(false);
    expect(healthPublished).toBe(true);
    await expect(
      refreshAutomationJobsWithoutUnhandledRejection(async () => true),
    ).resolves.toBe(true);
  });

  it('offers fixed refresh labels only for safely recoverable health states', () => {
    expect(
      automationJobsHealthActionLabel(
        automationJobsHealth({
          ...clear,
          fatalLoadUnavailable: true,
          snapshotStale: true,
        }),
      ),
    ).toBe('Retry Loading Jobs');
    expect(
      automationJobsHealthActionLabel(
        automationJobsHealth({ ...clear, snapshotStale: true }),
      ),
    ).toBe(AUTOMATION_JOBS_REFRESH_LABEL);
    expect(
      automationJobsHealthActionLabel(
        automationJobsHealth({ ...clear, mutationUnconfirmed: true }),
      ),
    ).toBe(AUTOMATION_JOBS_REFRESH_LABEL);
    expect(
      automationJobsHealthActionLabel(
        automationJobsHealth({
          ...clear,
          mutationUnconfirmed: true,
          snapshotStale: true,
        }),
      ),
    ).toBe(AUTOMATION_JOBS_REFRESH_LABEL);
    expect(
      automationJobsHealthActionLabel(
        automationJobsHealth({ ...clear, runnerUnavailable: true }),
      ),
    ).toBeNull();
    expect(AUTOMATION_JOBS_EMPTY_COPY).toBe(
      'Open a project → Automate Project → run and review a canary → approve and queue.',
    );
  });

  it('makes refresh feedback depend on both settlement and the current store health', () => {
    expect(
      automationJobsRefreshFeedback(1, true, {
        error: null,
        refreshError: null,
      }),
    ).toEqual({ id: 1, kind: 'status', text: 'Job list refreshed.' });
    expect(
      automationJobsRefreshFeedback(2, false, {
        error: null,
        refreshError: 'hidden diagnostic',
      }),
    ).toEqual({
      id: 2,
      kind: 'failure',
      text: 'Jobs could not refresh. The last saved local snapshot remains shown.',
    });
    expect(
      automationJobsRefreshFeedback(3, true, {
        error: null,
        refreshError: 'post-settlement snapshot stale',
      }),
    ).toEqual({
      id: 3,
      kind: 'failure',
      text: 'Jobs could not refresh. The last saved local snapshot remains shown.',
    });
    expect(
      automationJobsRefreshFeedback(4, false, {
        error: 'post-settlement load failure',
        refreshError: null,
      }),
    ).toEqual({
      id: 4,
      kind: 'failure',
      text: 'Local job history still could not be loaded.',
    });
    expect(
      automationJobsRefreshFeedback(5, false, {
        error: null,
        refreshError: 'fatal click became stale',
      }),
    ).toEqual({
      id: 5,
      kind: 'failure',
      text: 'Jobs could not refresh. The last saved local snapshot remains shown.',
    });
  });

  it('clears stale status during degraded health and failure after background recovery', () => {
    const success = automationJobsRefreshFeedback(1, true, {
      error: null,
      refreshError: null,
    });
    const failure = automationJobsRefreshFeedback(2, false, {
      error: null,
      refreshError: 'snapshot stale',
    });
    expect(
      automationJobsVisibleRefreshFeedback(
        success,
        { error: null, refreshError: 'batched degradation' },
        true,
      ),
    ).toBeNull();
    expect(
      automationJobsVisibleRefreshFeedback(
        success,
        { error: null, refreshError: null },
        true,
      ),
    ).toBeNull();
    expect(
      automationJobsVisibleRefreshFeedback(
        failure,
        { error: null, refreshError: 'still stale' },
        true,
      ),
    ).toEqual(failure);
    expect(
      automationJobsVisibleRefreshFeedback(
        failure,
        { error: null, refreshError: null },
        false,
      ),
    ).toBeNull();
  });

  it('cancels scheduled recovery focus when health degrades after a clean refresh', () => {
    const success = automationJobsRefreshFeedback(1, true, {
      error: null,
      refreshError: null,
    });
    expect(
      automationJobsMayFocusAfterRefresh(
        success,
        { error: null, refreshError: null },
        false,
      ),
    ).toBe(true);
    expect(
      automationJobsMayFocusAfterRefresh(
        success,
        { error: null, refreshError: 'newer snapshot failure' },
        true,
      ),
    ).toBe(false);
    expect(
      automationJobsMayFocusAfterRefresh(
        success,
        { error: null, refreshError: null },
        true,
      ),
    ).toBe(false);
  });

  it('allows post-refresh focus only after mutation health has fully recovered', () => {
    const success = automationJobsRefreshFeedback(1, true, {
      error: null,
      refreshError: null,
    });
    // A current refresh may clear mutation health; the full health projection
    // still fences focus when any other issue remains.
    expect(
      automationJobsMayFocusAfterRefresh(
        success,
        { error: null, refreshError: null },
        false,
      ),
    ).toBe(true);
    expect(
      automationJobsMayFocusAfterRefresh(
        success,
        { error: null, refreshError: null },
        true,
      ),
    ).toBe(false);
  });
});

describe('CR8 — the Jobs card mounts the pixel-check disclosure without changing its outcome copy', () => {
  const source = readFileSync(
    join(process.cwd(), 'src/ui/automation/jobs/AutomationJobsDialog.tsx'),
    'utf8',
  );

  it('renders the disclosure immediately after the outcome summary and before artifacts', () => {
    const outcome = source.indexOf('{outcomeSummary.text}');
    const disclosure = source.indexOf('<AutomationJobCriticDisclosure');
    const artifacts = source.indexOf('<ArtifactList');
    expect(outcome).toBeGreaterThan(-1);
    expect(disclosure).toBeGreaterThan(outcome);
    expect(artifacts).toBeGreaterThan(disclosure);
  });

  it('leaves the truthful download-request outcome sentence untouched in source', () => {
    // The string itself is pinned by `automationJobsViewModel.test.ts`; what
    // matters here is that mounting the disclosure did not rewrite the card's
    // outcome paragraph around it.
    expect(source).toContain('{outcomeSummary.text}');
    expect(source).not.toMatch(/outcomeSummary\.text\s*\+/u);
  });

  it('feeds the narration gate rather than rewriting the visible status sentence', () => {
    // The aggregate sentence reaches the live region as its own prop; the
    // card never splices it into `liveStatus`, which is also visible copy.
    expect(source).toContain('criticSummary={criticSummary}');
    expect(source).toContain('useAutomationJobTerminalCriticSummary(job, displayName)');
    expect(source).not.toMatch(/message=\{liveStatus\s*\+/u);
  });
});

describe('R74 — the inbox header Close control is reachable while the batch runner churns tabs', () => {
  const source = readFileSync(
    join(process.cwd(), 'src/ui/automation/jobs/AutomationJobsDialog.tsx'),
    'utf8',
  );

  /** The `Dialog.Close` block, from its aria-label to the end of the control. */
  const closeControl = source.slice(
    source.indexOf('aria-label="Close automation jobs"'),
    source.indexOf('</Dialog.Close>'),
  );

  it('keeps the close icon out of hit testing, so the button itself is the event target', () => {
    // Not decoration: `CanvasView`'s tab-transition guard cancels `pointerdown`
    // globally and exempts only `isAutomationWorkspaceTarget`, which requires an
    // `HTMLElement`. An `<svg>`/`<path>` target is refused the exemption and the
    // press never becomes a click.
    expect(closeControl).toContain('aria-label="Close automation jobs"');
    expect(closeControl).toMatch(/<X\b[^>]*className="[^"]*pointer-events-none/u);
  });

  it('states the exemption the icon rule no longer depends on: an SVG target inside the host is exempt, like the button', () => {
    // The production predicate, not a restatement of it. If `keymap` ever
    // accepts an `Element`, this goes red and the class above can be dropped.
    const host = document.createElement('div');
    host.setAttribute('data-automation-workspace-host', 'true');
    const button = document.createElement('button');
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    icon.append(path);
    button.append(icon);
    host.append(button);
    document.body.append(host);

    expect(isAutomationWorkspaceTarget(button)).toBe(true);
    // R74's general repair (`isAutomationWorkspaceTarget` accepts any Element inside the
    // boundary): the icon's own hit-testing opt-out stays right on its merits, but a press
    // that does land on the SVG is exempt too. Reverting the keymap to HTMLElement turns this red.
    expect(isAutomationWorkspaceTarget(path)).toBe(true);

    host.remove();
  });
});
