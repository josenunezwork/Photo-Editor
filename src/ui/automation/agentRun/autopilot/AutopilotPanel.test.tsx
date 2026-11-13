// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AutopilotPanel,
  type AutopilotPanelProps,
  type AutopilotRunStateV1,
  type AutopilotTerminalOutcomeV1,
} from './AutopilotPanel';
import {
  AUTOPILOT_COPY,
  AUTOPILOT_BLOCKER_DESCRIPTION_ID,
  AUTOPILOT_OPERATION_COPY,
  AUTOPILOT_OUTPUT_DESCRIPTION_ID,
  AUTOPILOT_PREREQUISITE_ACTION_COPY,
  AUTOPILOT_PROVIDER_ROUTE_LABEL,
  AUTOPILOT_STAGE_COPY,
  agentIntakeBlockerV1,
  agentIntakeOutputLineV1,
  autopilotProviderLabel,
} from './autopilotCopy';

const available = { providerLabel: 'Configured model', sourceDocumentName: 'Portrait', unavailableReason: null };
const taskOutputLine = agentIntakeOutputLineV1({ entry: 'autopilot-task', pace: 'dont-stop', proofRule: 'task' }, 'Portrait');

/*
 * OAS M4 (ADR 0088, decisions 7 and 16). This panel is no longer an intake:
 * its textarea, its character cap, its Make It and its submission latch are
 * gone, because the one prompt is the reviewed goal field and the one seat is
 * in the intake region beside it. What is left — and what these cases cover —
 * is everything that DESCRIBES and SETTLES a run: the status line, the bounded
 * disclosure, Stop while work is factual, the terminal block, and "What this
 * authorizes".
 */
function panel(overrides: Partial<AutopilotPanelProps> = {}) {
  const props: AutopilotPanelProps = {
    admissionFailed: false,
    availability: available,
    onStartAnother: vi.fn(),
    onStop: vi.fn(),
    outputLine: taskOutputLine,
    run: { kind: 'idle' },
    submitting: false,
    ...overrides,
  };
  return <AutopilotPanel {...props} />;
}

afterEach(cleanup);

describe('AutopilotPanel', () => {
  it('exposes the bounded disclosure without owning a prompt of its own', async () => {
    const user = userEvent.setup();
    const { container } = render(panel());
    expect(container.querySelector('textarea')).toBeNull();
    expect(screen.queryByRole('button', { name: AUTOPILOT_COPY.makeIt })).toBeNull();
    expect(container.querySelector('[data-agent-run-primary-action]')).toBeNull();
    await user.click(screen.getByText(AUTOPILOT_COPY.details));
    expect(screen.getAllByText(AUTOPILOT_COPY.providerLimits).length).toBeGreaterThan(0);
    expect(screen.getAllByText(taskOutputLine).length).toBeGreaterThan(0);
  });

  it('follows the rung in its Output line rather than always promising a copy', () => {
    // Decision 9: `each-mutation` is the reviewed run on the OPEN document,
    // and saying "a new editable copy" there would be a false promise.
    render(panel({ outputLine: agentIntakeOutputLineV1({ entry: 'reviewed-run', pace: 'review', proofRule: 'each-mutation' }, 'Portrait') }));
    expect(screen.getAllByText(/Portrait/u).length).toBeGreaterThan(0);
    expect(screen.queryByText(AUTOPILOT_COPY.outputFromDocument('Portrait'))).toBeNull();
  });

  /*
   * OAS M6 (root's decision 18) — the Output line follows the position and
   * the route: one sentence per way the press can go, each naming the
   * document it touches and the tempo it keeps.
   */
  it('says which of the four things will happen, before the press', () => {
    const task = agentIntakeOutputLineV1({ entry: 'autopilot-task', pace: 'dont-stop', proofRule: 'task' }, 'Portrait');
    const instant = agentIntakeOutputLineV1({ entry: 'instant-run', pace: 'dont-stop', proofRule: 'task' }, 'Portrait');
    const plan = agentIntakeOutputLineV1({ entry: 'reviewed-run', pace: 'plan', proofRule: 'each-mutation' }, 'Portrait');
    const review = agentIntakeOutputLineV1({ entry: 'reviewed-run', pace: 'review', proofRule: 'each-mutation' }, 'Portrait');
    expect(task).toBe(AUTOPILOT_COPY.outputFromDocument('Portrait'));
    expect(instant).toMatch(/Up to 4 supported local edits .* “Portrait” itself .* restore point/u);
    expect(plan).toMatch(/approve an ordered plan once; .* “Portrait” itself/u);
    expect(review).toMatch(/Each edit is applied to “Portrait” itself, after you approve an exact preview/u);
    // Four positions, four sentences: none of them stands in for another.
    expect(new Set([task, instant, plan, review]).size).toBe(4);
    // The document named is the one that changes: the reviewed and Instant
    // positions never promise a copy, the task position never touches the open document.
    for (const line of [instant, plan, review]) expect(line).not.toContain('copy');
    expect(task).not.toContain('itself');
  });

  it('does not describe an absent document as open or require one for a new task canvas', () => {
    expect(agentIntakeOutputLineV1({ entry: 'instant-run', pace: 'dont-stop', proofRule: 'task' }, null)).toBe(AUTOPILOT_COPY.localOutputNeedsDocument);
    expect(agentIntakeOutputLineV1({ entry: 'reviewed-run', pace: 'review', proofRule: 'each-mutation' }, null)).toBe(AUTOPILOT_COPY.reviewedOutputNeedsDocument);
    expect(agentIntakeOutputLineV1({ entry: 'autopilot-task', pace: 'dont-stop', proofRule: 'task' }, null)).toBe(AUTOPILOT_COPY.outputNewCanvas);
  });

  it('shows the host admission latch and provides a reachable Stop while work is factual', async () => {
    const user = userEvent.setup();
    const stop = vi.fn();
    const { rerender } = render(panel({ onStop: stop, submitting: true }));
    expect(screen.getByRole('status').textContent).toContain(AUTOPILOT_COPY.preparing);
    rerender(panel({ onStop: stop, run: { kind: 'working', operation: 'verify-output', stage: 'checking-output' } }));
    expect(screen.getByRole('status').textContent).toContain(`${AUTOPILOT_STAGE_COPY['checking-output']}: ${AUTOPILOT_OPERATION_COPY['verify-output']}`);
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.stop }));
    expect(stop).toHaveBeenCalledOnce();
  });

  it('hands focus to the terminal status once when Stop removes its control', async () => {
    const user = userEvent.setup();
    const { rerender } = render(panel({
      run: { kind: 'working', operation: 'verify-output', stage: 'checking-output' },
    }));
    const stop = screen.getByRole('button', { name: AUTOPILOT_COPY.stop });
    stop.focus();
    await user.click(stop);
    rerender(panel({
      run: { kind: 'terminal', outcome: 'stopped', outputAvailable: false },
    }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('status')));

    // A later terminal render is not another Stop-originated handoff.
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    elsewhere.focus();
    rerender(panel({
      run: { kind: 'terminal', outcome: 'failed', outputAvailable: false },
    }));
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it('reports a rejected admission beside the disclosure without starting anything', () => {
    render(panel({ admissionFailed: true }));
    expect(screen.getByRole('status').textContent).toContain(AUTOPILOT_COPY.admissionFailed);
    expect(screen.queryByRole('button', { name: AUTOPILOT_COPY.stop })).toBeNull();
  });

  it('keeps unavailable model setup truthful before the task starts', async () => {
    const user = userEvent.setup();
    const configureModel = vi.fn();
    render(panel({
      availability: { ...available, providerLabel: null, unavailableReason: AUTOPILOT_COPY.providerUnavailable },
      onConfigureModel: configureModel,
    }));
    expect(screen.getByRole('status').textContent).toContain(AUTOPILOT_COPY.providerUnavailable);
    expect(screen.getByText((_, element) => element?.textContent === `${AUTOPILOT_COPY.localProcessingPrefix} ${AUTOPILOT_COPY.localProcessing}`)).toBeTruthy();
    expect(document.getElementById(AUTOPILOT_BLOCKER_DESCRIPTION_ID)?.textContent).toContain(AUTOPILOT_COPY.providerUnavailable);
    expect(screen.getByText(AUTOPILOT_COPY.configureModelBeforeStarting)).toBeTruthy();
    expect(screen.queryByText(AUTOPILOT_COPY.providerLimits)).toBeNull();
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.configureModel }));
    expect(configureModel).toHaveBeenCalledOnce();
  });

  it.each(['document', 'project'] as const)(
    'offers the %s prerequisite route only as an idle navigation action',
    async (kind) => {
      const user = userEvent.setup();
      const open = vi.fn();
      const stop = vi.fn();
      const unavailable = {
        ...available,
        unavailableReason: 'A local prerequisite is missing.',
      };
      const { rerender } = render(panel({
        availability: unavailable,
        onStop: stop,
        prerequisiteAction: { kind, onOpen: open },
      }));

      const action = screen.getByRole('button', {
        name: AUTOPILOT_PREREQUISITE_ACTION_COPY[kind],
      });
      expect(action.className).toContain('min-h-11');
      await user.click(action);
      expect(open).toHaveBeenCalledOnce();
      expect(stop).not.toHaveBeenCalled();

      rerender(panel({
        availability: unavailable,
        prerequisiteAction: { kind, onOpen: open },
        submitting: true,
      }));
      expect(screen.queryByRole('button', {
        name: AUTOPILOT_PREREQUISITE_ACTION_COPY[kind],
      })).toBeNull();

      rerender(panel({
        availability: unavailable,
        prerequisiteAction: { kind, onOpen: open },
        run: { kind: 'working', operation: 'verify-output', stage: 'checking-output' },
      }));
      expect(screen.queryByRole('button', {
        name: AUTOPILOT_PREREQUISITE_ACTION_COPY[kind],
      })).toBeNull();

      rerender(panel({
        availability: unavailable,
        prerequisiteAction: { kind, onOpen: open },
        run: { kind: 'terminal', outcome: 'failed', outputAvailable: false },
      }));
      expect(screen.queryByRole('button', {
        name: AUTOPILOT_PREREQUISITE_ACTION_COPY[kind],
      })).toBeNull();
    },
  );

  it('can leave a prerequisite blocker to the action seat without hiding its disclosure', () => {
    render(panel({ availability: { ...available, unavailableReason: 'A local prerequisite is missing.' }, prerequisiteAction: { kind: 'project', onOpen: vi.fn() }, showAvailabilityBlocker: false }));
    expect(document.getElementById(AUTOPILOT_BLOCKER_DESCRIPTION_ID)).toBeNull();
    expect(screen.queryByRole('button', { name: AUTOPILOT_PREREQUISITE_ACTION_COPY.project })).toBeNull();
    expect(screen.getByText(taskOutputLine)).toBeTruthy();
  });

  it('asks one ordered question at a time about what is in the way', () => {
    /*
      Decision 7's "the five flat strings become ONE ordered blocker line".
      The order is the message: a person whose model is unconfigured AND whose
      previous task is still finishing must be told about the task, because
      that is the one that clears on its own.
    */
    const ready = {
      entry: 'autopilot-task' as const,
      checkedLocalAdmissionBlocker: false,
      executionReady: true,
      finishingPrevious: false,
      operationPolicyReady: true,
      outputServiceReady: true,
      providerConfigured: true,
      restorePointBlocker: null,
    };
    expect(agentIntakeBlockerV1({ ...ready, finishingPrevious: true, providerConfigured: false })).toBe(AUTOPILOT_COPY.finishingPrevious);
    expect(agentIntakeBlockerV1({ ...ready, executionReady: false, providerConfigured: false })).toBe(AUTOPILOT_COPY.executionUnavailable);
    expect(agentIntakeBlockerV1({ ...ready, operationPolicyReady: false, providerConfigured: false })).toBe(AUTOPILOT_COPY.policyUnavailable);
    expect(agentIntakeBlockerV1({ ...ready, outputServiceReady: false, providerConfigured: false })).toBe(AUTOPILOT_COPY.outputUnavailable);
    expect(agentIntakeBlockerV1({ ...ready, providerConfigured: false })).toBe(AUTOPILOT_COPY.providerUnavailable);
    expect(agentIntakeBlockerV1({ ...ready, checkedLocalAdmissionBlocker: true })).toBe(AUTOPILOT_COPY.legacyStepsRequireV3);
    expect(agentIntakeBlockerV1(ready)).toBeNull();
    // The words name the gesture, not a place.
    expect(AUTOPILOT_COPY.providerUnavailable).not.toContain('Autopilot');
    expect(AUTOPILOT_COPY.providerUnavailable).toContain('Make It');
  });

  /*
   * OAS M6 (root's decision 18) — the line follows the position and the
   * route. After the three clauses that are true of every entry, the reviewed
   * seat gets no line here (Prepare Exact Preview states its own reason), and
   * the Instant seat's only question is the restore point.
   */
  it('follows the entry: nothing for the reviewed seat, the restore point for Instant', () => {
    const blocked = {
      entry: 'reviewed-run' as const,
      checkedLocalAdmissionBlocker: false,
      executionReady: true,
      finishingPrevious: false,
      operationPolicyReady: true,
      outputServiceReady: false,
      providerConfigured: false,
      restorePointBlocker: 'no restore point',
    };
    expect(agentIntakeBlockerV1(blocked)).toBeNull();
    expect(agentIntakeBlockerV1({ ...blocked, finishingPrevious: true })).toBe(AUTOPILOT_COPY.finishingPrevious);
    expect(agentIntakeBlockerV1({ ...blocked, entry: 'instant-run' })).toBe('no restore point');
    expect(agentIntakeBlockerV1({ ...blocked, entry: 'instant-run', restorePointBlocker: null })).toBeNull();
    expect(agentIntakeBlockerV1({ ...blocked, entry: 'autopilot-task' })).toBe(AUTOPILOT_COPY.outputUnavailable);
  });

  it('places a settled result before any new task action and never offers an uncertain retry', async () => {
    const { rerender } = render(panel({ run: { kind: 'terminal', outcome: 'failed', outputAvailable: true } }));
    expect(screen.getByRole('status').textContent).toContain(AUTOPILOT_COPY.failedWithOutput);
    expect(screen.getByRole('region', { name: AUTOPILOT_COPY.disclosureLabel }).dataset['autopilotStage']).toBe('terminal');
    expect(screen.getByRole('region', { name: AUTOPILOT_COPY.disclosureLabel }).dataset['autopilotOutcome']).toBe('failed');
    expect(document.querySelector('[data-autopilot-result-card="true"]')?.className).toContain('border-danger');
    expect(screen.getByRole('button', { name: AUTOPILOT_COPY.editRequest })).toBeTruthy();
    rerender(panel({ run: { kind: 'working', operation: null, stage: 'interpreting-task' } }));
    rerender(panel({ run: { kind: 'terminal', outcome: 'uncertain', outputAvailable: true } }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(AUTOPILOT_COPY.uncertain));
    expect(screen.queryByRole('button', { name: AUTOPILOT_COPY.makeAnother })).toBeNull();
  });

  it('tells the host whether to keep the request when a settled result is dismissed', async () => {
    const user = userEvent.setup();
    const startAnother = vi.fn();
    const { rerender } = render(panel({ onStartAnother: startAnother, run: { kind: 'terminal', outcome: 'failed', outputAvailable: false } }));
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.editRequest }));
    // An unfinished run keeps the words: the host does not clear the prompt.
    expect(startAnother).toHaveBeenLastCalledWith(false);
    rerender(panel({ onStartAnother: startAnother, run: { kind: 'terminal', outcome: 'created', outputAvailable: true } }));
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.makeAnother }));
    // A finished one starts from an empty prompt.
    expect(startAnother).toHaveBeenLastCalledWith(true);
  });

  it('offers View Output only when the parent supplies an output route, including uncertain results', async () => {
    const user = userEvent.setup();
    const viewOutput = vi.fn();
    render(panel({ onViewOutput: viewOutput, run: { kind: 'terminal', outcome: 'uncertain', outputAvailable: true } }));
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.viewOutput }));
    expect(viewOutput).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: AUTOPILOT_COPY.editRequest })).toBeNull();
  });

  it('keeps the terminal status and next action in one factual result card', () => {
    render(panel({ onViewOutput: vi.fn(), run: { kind: 'terminal', outcome: 'created', outputAvailable: true } }));
    const card = document.querySelector<HTMLElement>('[data-autopilot-result-card="true"]');
    expect(card?.className).toContain('border-success-border');
    expect(card?.querySelector('[role="status"]')?.textContent).toContain(AUTOPILOT_COPY.created);
    expect(card?.textContent).not.toContain(taskOutputLine);
    expect(card?.querySelector('svg')?.className.baseVal).toContain('text-success');
    expect(card?.querySelectorAll('button')).toHaveLength(2);
  });

  it('keeps a terminal request disclosure in authorizations, without claiming a protected source for reviewed work', async () => {
    const user = userEvent.setup();
    const reviewedOutputLine = agentIntakeOutputLineV1({ entry: 'reviewed-run', pace: 'review', proofRule: 'each-mutation' }, 'Portrait');
    render(panel({ outputLine: reviewedOutputLine, run: { kind: 'terminal', outcome: 'partial', outputAvailable: true } }));
    expect(document.querySelector('[data-autopilot-result-card="true"]')?.textContent).not.toContain(reviewedOutputLine);
    await user.click(screen.getByText(AUTOPILOT_COPY.details));
    expect(screen.getByText(AUTOPILOT_COPY.requestedOutputPrefix)).toBeTruthy();
    expect(document.getElementById(AUTOPILOT_OUTPUT_DESCRIPTION_ID)?.textContent).toBe(reviewedOutputLine);
    expect(screen.queryByText(/protected source/u)).toBeNull();
  });

  it('keeps the idle output sentence visible once, outside the authorizations details', async () => {
    const user = userEvent.setup();
    render(panel());
    expect(screen.getAllByText(taskOutputLine)).toHaveLength(1);
    await user.click(screen.getByText(AUTOPILOT_COPY.details));
    expect(screen.getAllByText(taskOutputLine)).toHaveLength(1);
    expect(document.getElementById(AUTOPILOT_OUTPUT_DESCRIPTION_ID)?.textContent).toContain(taskOutputLine);
  });

  it('offers Edit Request when an uncertain run left no output to view', async () => {
    const user = userEvent.setup();
    const reset = vi.fn();
    render(panel({ onStartAnother: reset, run: { kind: 'terminal', outcome: 'uncertain', outputAvailable: false } }));
    expect(screen.queryByRole('button', { name: AUTOPILOT_COPY.viewOutput })).toBeNull();
    await user.click(screen.getByRole('button', { name: AUTOPILOT_COPY.editRequest }));
    expect(reset).toHaveBeenCalledOnce();
  });

  /*
    R6-H item 7 (cf-r5-autopilot) — no terminal outcome may leave the operator
    with nothing enabled to do. Driven off the shipped union rather than a
    hand-written list: a new terminal outcome fails to compile here until
    someone decides what it leaves the operator.

    WHAT IT FOUND (2026-09-14, unchanged by M4). `recoveryAction` is null for
    `uncertain` with an output, so for `{ outcome: 'uncertain', outputAvailable:
    true }` in a host that binds no View Output handler the terminal action row
    renders EMPTY and the only remaining focusable control is the "What this
    authorizes" disclosure summary. The invariant therefore holds only through
    a disclosure, which is a way to read about the feature, not a way out of a
    finished task. That is recorded rather than weakened.
  */
  const TERMINAL_OUTCOMES: Readonly<Record<AutopilotTerminalOutcomeV1, true>> = {
    created: true,
    partial: true,
    unsupported: true,
    stopped: true,
    budget: true,
    failed: true,
    uncertain: true,
  };

  function terminalState(
    outcome: AutopilotTerminalOutcomeV1,
    outputAvailable: boolean,
  ): AutopilotRunStateV1 {
    // The union pins created/partial to outputAvailable: true.
    return outcome === 'created' || outcome === 'partial'
      ? { kind: 'terminal', outcome, outputAvailable: true }
      : { kind: 'terminal', outcome, outputAvailable };
  }

  const FOCUSABLE =
    'button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

  function reachableControls(container: HTMLElement): HTMLElement[] {
    return [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (node) =>
        !node.hasAttribute('disabled') &&
        !node.hasAttribute('hidden') &&
        node.getAttribute('aria-hidden') !== 'true',
    );
  }

  it('leaves at least one enabled control in every terminal outcome', () => {
    const outcomes = Object.keys(TERMINAL_OUTCOMES) as AutopilotTerminalOutcomeV1[];
    // Names the combinations whose ONLY reachable control is the disclosure,
    // so the day one of them grows a real exit this list shrinks visibly.
    const disclosureOnly: string[] = [];
    for (const outcome of outcomes) {
      for (const outputAvailable of [true, false]) {
        for (const withViewOutput of [true, false]) {
          const run = terminalState(outcome, outputAvailable);
          const { container } = render(
            panel({ run, ...(withViewOutput ? { onViewOutput: vi.fn() } : {}) }),
          );
          const renderedOutput = run.kind === 'terminal' && run.outputAvailable;
          const label = `${outcome}/output:${String(renderedOutput)}/viewOutput:${String(withViewOutput)}`;
          const controls = reachableControls(container);
          expect(controls.length, `no way out of ${label}`).toBeGreaterThan(0);
          if (controls.every((node) => node.tagName === 'SUMMARY')) {
            disclosureOnly.push(label);
          }
          cleanup();
        }
      }
    }
    expect(disclosureOnly).toEqual([
      'uncertain/output:true/viewOutput:false',
    ]);
  });

  it('labels only its closed provider routes while retaining the exact selected model', () => {
    const geminiModel = 'gemini-2.5-pro';
    const companionModel = 'qwen-local';
    expect(autopilotProviderLabel('gemini-browser', geminiModel)).toBe(`${AUTOPILOT_PROVIDER_ROUTE_LABEL['gemini-browser']}: ${geminiModel}`);
    expect(autopilotProviderLabel('companion', companionModel)).toBe(`${AUTOPILOT_PROVIDER_ROUTE_LABEL.companion}: ${companionModel}`);
    expect(autopilotProviderLabel('unavailable', 'ignored')).toBe(AUTOPILOT_PROVIDER_ROUTE_LABEL.unavailable);
  });
});
