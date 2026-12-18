// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_COPY as COPY, generalImagePaidHoldSummary } from './generalImageCopy';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { GeneralImageActionBar } from './GeneralImageActionBar';
import type { GeneralImageActionBarProps } from './generalImageWorkspaceTypes';

afterEach(cleanup);

const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'candidate', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'pending', reviewSummary: '', reviewRevision: null, requirementIds: [], metRequirementIds: [] };
const view = (phase: GeneralImageTaskView['phase'], overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: true, canProceed: false, transitionPending: false, phase, pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: 1, deadlineAt: 2, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'repair', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null, ...overrides });

function props(overrides: Partial<GeneralImageActionBarProps> = {}): GeneralImageActionBarProps {
  return { view: view('planning'), selected: null, direction: '', onDirectionChange: vi.fn(), answerDescriptionId: null, startDisabledReason: null, onStart: vi.fn(), onStop: vi.fn(), onHold: vi.fn(), onCancelHold: vi.fn(), onResume: vi.fn(), onSendDirection: vi.fn(), onWithdrawDirection: vi.fn(), onKeep: vi.fn(), onProceed: vi.fn(), onContinue: vi.fn(), onNewTask: vi.fn(), onAnswer: vi.fn(), busy: false, ...overrides };
}

describe('GeneralImageActionBar', () => {
  it('keeps a retained eligible result after Stop', () => {
    const input = props({ view: view('stopped'), selected: candidate });
    render(<GeneralImageActionBar {...input} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(input.onKeep).toHaveBeenCalledExactlyOnceWith('human');
  });

  it('preserves Keep after a provider refusal and leaves the new request action to the refusal notice', () => {
    const input = props({
      view: view('partial', { canProceed: true, notice: { kind: 'image-provider-refused', text: '' } }),
      selected: candidate,
      onRetry: vi.fn(),
      retryDisclosure: 'Earlier disclosure',
    });
    render(<GeneralImageActionBar {...input} onRequestRetry={vi.fn()} />);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.newTask })).toBeNull();
    expect(screen.queryByRole('button', { name: ACTION_COPY.keepGoing })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(input.onKeep).toHaveBeenCalledExactlyOnceWith('human');
  });

  it('scopes already-kept candidates to their task because continuation IDs repeat', () => {
    const previousStep = { taskId: 'earlier-task', candidateId: candidate.id } as GeneralImageTaskView['steps'][number];
    const input = props({ view: view('ready', { steps: [previousStep] }), selected: candidate });
    render(<GeneralImageActionBar {...input} />);
    expect(screen.getByRole('button', { name: COPY.keep })).toHaveProperty('disabled', false);
  });
  it('uses the persistent composer for a kept result refinement without starting an assignment', () => {
    const input = props({ view: view('published', { canContinue: true }), direction: 'Move it left' });
    render(<GeneralImageActionBar {...input} refiningResult />);
    const field = screen.getByRole('textbox', { name: ACTION_COPY.direction });
    expect(screen.queryByRole('textbox', { name: COPY.continuationDirection })).toBeNull();
    fireEvent.submit(field.closest('form')!);
    expect(input.onSendDirection).toHaveBeenCalledOnce();
    expect(input.onContinue).not.toHaveBeenCalled();
    expect(input.onStart).not.toHaveBeenCalled();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    fireEvent.compositionStart(field);
    fireEvent.submit(field.closest('form')!);
    expect(input.onSendDirection).toHaveBeenCalledOnce();
    fireEvent.compositionEnd(field);
    fireEvent.click(screen.getByRole('button', { name: COPY.continueAssignment }));
    expect(input.onContinue).toHaveBeenCalledWith(false);
  });
  it('puts Try Again last after a failure, below the sentence that says what it sends, and only when offered', () => {
    const onRetry = vi.fn();
    const rendered = render(<GeneralImageActionBar {...props({ view: view('failed'), retryDisclosure: 'Start sends your request.', onRetry })} />);
    expect(screen.getByText('Start sends your request.')).toBeTruthy();
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([COPY.newTask, ACTION_COPY.tryAgain]);
    fireEvent.click(screen.getByRole('button', { name: ACTION_COPY.tryAgain }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    rendered.rerender(<GeneralImageActionBar {...props({ view: view('failed'), retryDisclosure: 'Start sends your request.', onRetry, startDisabledReason: COPY.noSource })} />);
    expect((screen.getByRole('button', { name: ACTION_COPY.tryAgain }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(COPY.noSource)).toBeTruthy();
    for (const next of [props({ view: view('failed'), retryDisclosure: null, onRetry }), props({ view: view('stopped'), retryDisclosure: 'x', onRetry })]) {
      rendered.rerender(<GeneralImageActionBar {...next} />);
      expect(screen.queryByRole('button', { name: ACTION_COPY.tryAgain })).toBeNull();
    }
  });

  it('offers Keep for an admitted structural cutout with unchanged composite pixels', () => {
    const onKeep = vi.fn();
    const selected: GeneralImageCandidate = { ...candidate, measurement: { ...candidate.measurement, changedPixels: 0 },
      composition: { kind: 'source-cutout', regionId: 'region-1', name: 'Cutout' }, stagedCompositionId: 'stage-1' };
    render(<GeneralImageActionBar {...props({ selected, onKeep, view: view('ready') })} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(onKeep).toHaveBeenCalledWith('human');
  });

  it('offers Keep for a measured native resize with unchanged working pixels', () => {
    const onKeep = vi.fn();
    const selected: GeneralImageCandidate = { ...candidate, resize: true, measurement: { ...candidate.measurement, changedPixels: 0 } };
    render(<GeneralImageActionBar {...props({ selected, onKeep, view: view('ready') })} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(onKeep).toHaveBeenCalledExactlyOnceWith('human');
  });

  it.each([
    { name: 'ordinary unchanged raster', overrides: {} },
    { name: 'unstaged cutout', overrides: { composition: { kind: 'source-cutout', regionId: 'region-1', name: 'Cutout' } } },
    { name: 'failed cutout checks', overrides: { composition: { kind: 'source-cutout', regionId: 'region-1', name: 'Cutout' }, stagedCompositionId: 'stage-1', hardChecks: 'failed' } },
  ] satisfies readonly { name: string; overrides: Partial<GeneralImageCandidate> }[])('refuses Keep for $name', ({ overrides }) => {
    const selected: GeneralImageCandidate = { ...candidate, measurement: { ...candidate.measurement, changedPixels: 0 }, ...overrides };
    render(<GeneralImageActionBar {...props({ selected, view: view('ready') })} />);
    expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
  });

  it.each(['accepted', 'revise', 'unreviewed'] as const)('does not offer Keep for a released native %s preview', review => {
    const selected: GeneralImageCandidate = { ...candidate, review, reviewRevision: 0,
      composition: { kind: 'masked-adjustment', regionId: 'region-1', adjustment: 'brightness-contrast', values: { brightness: 0.2, contrast: 0 }, name: 'Brighter' } };
    render(<GeneralImageActionBar {...props({ selected, view: view('ready') })} />);
    expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
  });

  it('describes a freeform answer with the question text', () => {
    render(<GeneralImageActionBar {...props({ answerDescriptionId: 'question-text', view: view('needs-input') })} />);
    expect(screen.getByLabelText(COPY.answer).getAttribute('aria-describedby')).toBe('question-text');
  });
  it('shows a queued direction that can be withdrawn without clearing the draft', () => {
    const onWithdrawDirection = vi.fn();
    const onDirectionChange = vi.fn();
    render(<GeneralImageActionBar {...props({ direction: 'Keep the sky blue', onDirectionChange, onWithdrawDirection, view: view('planning', { pendingDirection: { text: 'Keep the sky blue', queuedAt: 1 } }) })} />);
    expect(screen.getByText('Keep the sky blue', { selector: '[title]' })).toBeTruthy();
    expect(screen.getByText(ACTION_COPY.queuedWithFirstDraft)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.withdraw }));
    expect(onWithdrawDirection).toHaveBeenCalledOnce();
    expect(onDirectionChange).not.toHaveBeenCalled();
  });

  it('uses the replacement verb only for queued active directions', () => {
    const onSendDirection = vi.fn();
    const queued = { text: 'Keep the logo', queuedAt: 1 };
    const rendered = render(<GeneralImageActionBar {...props({ direction: 'Correct the sign', onSendDirection, view: view('planning', { pendingDirection: queued }) })} />);
    fireEvent.submit(screen.getByLabelText(ACTION_COPY.direction).closest('form')!);
    expect(onSendDirection).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: ACTION_COPY.replaceQueuedDirection })).toBeTruthy();
    rendered.rerender(<GeneralImageActionBar {...props({ direction: 'Correct the sign', view: view('ready', { pendingDirection: queued }) })} />);
    expect(screen.getByRole('button', { name: COPY.sendDirection })).toBeTruthy();
    expect(screen.queryByRole('button', { name: ACTION_COPY.replaceQueuedDirection })).toBeNull();
  });

  it('shows a prospective send hold with a direction, and retains disclosure for an empty Resume', () => {
    const hold = generalImagePaidHoldSummary(1, 500_000);
    const input = props({ selected: candidate, view: view('ready'), sendHoldSummary: hold });
    const { container, rerender } = render(<GeneralImageActionBar {...input} refiningResult />);
    const disclosure = () => container.querySelector('[data-general-image-paid-hold="send"]');
    expect(disclosure()).toBeNull();
    rerender(<GeneralImageActionBar {...input} refiningResult direction="Clean the edge" />);
    expect(disclosure()?.textContent).toBe(COPY.possibleFollowupHold(hold));
    rerender(<GeneralImageActionBar {...input} refiningResult view={view('held')} />);
    expect(disclosure()?.textContent).toBe(hold);
  });

  it('offers held review controls and resumes with the typed direction', () => {
    const onResume = vi.fn();
    const onKeep = vi.fn();
    render(<GeneralImageActionBar {...props({ direction: 'Make it warmer', onResume, onKeep, selected: candidate, view: view('held', { holdPoint: 'before-critic', candidates: [candidate], selectedCandidateId: candidate.id }) })} />);
    const resume = screen.getByRole('button', { name: COPY.resumeWithDirection });
    expect((resume as HTMLButtonElement).type).toBe('button');
    fireEvent.click(resume);
    expect(onResume).toHaveBeenCalledWith('Make it warmer');
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(onKeep).toHaveBeenCalledWith('human');
    expect(screen.getByRole('button', { name: COPY.stop }).compareDocumentPosition(screen.getByLabelText(ACTION_COPY.direction)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps a held current model acceptance on its model basis', () => {
    const onKeep = vi.fn();
    const accepted = { ...candidate, review: 'accepted' as const, reviewRevision: 0 };
    render(<GeneralImageActionBar {...props({ onKeep, selected: accepted, view: view('held', {
      candidates: [accepted], selectedCandidateId: accepted.id, intentRevision: 0,
    }) })} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(onKeep).toHaveBeenCalledWith(undefined);
    expect(screen.getAllByRole('button', { name: COPY.keep })).toHaveLength(1);
  });

  it('does not resume from a held task while IME composition is active', () => {
    const onResume = vi.fn();
    render(<GeneralImageActionBar {...props({ direction: 'Warm it', onResume, view: view('held', { holdPoint: 'before-planner' }) })} />);
    const input = screen.getByLabelText(ACTION_COPY.direction);
    fireEvent.compositionStart(input);
    expect((screen.getByRole('button', { name: COPY.resumeWithDirection }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: COPY.resumeWithDirection }));
    expect(onResume).not.toHaveBeenCalled();
    fireEvent.submit(input.closest('form')!);
    expect(onResume).not.toHaveBeenCalled();
  });

  it('submits a held direction through Resume With Direction', () => {
    const onResume = vi.fn();
    const onSendDirection = vi.fn();
    render(<GeneralImageActionBar {...props({ direction: 'Warm it', onResume, onSendDirection, view: view('held', { holdPoint: 'before-planner' }) })} />);
    fireEvent.submit(screen.getByLabelText(ACTION_COPY.direction).closest('form')!);
    expect(onResume).toHaveBeenCalledWith('Warm it');
    expect(onSendDirection).not.toHaveBeenCalled();
  });

  it('keeps normal direction actions owned by the form submit path', () => {
    const onSendDirection = vi.fn();
    render(<GeneralImageActionBar {...props({ direction: 'Warm it', onSendDirection })} />);
    const send = screen.getByRole('button', { name: COPY.sendDirection });
    expect((send as HTMLButtonElement).type).toBe('submit');
    fireEvent.click(send);
    expect(onSendDirection).toHaveBeenCalledOnce();
  });

  it('renders one Stop beside the answer field while answering', () => {
    const onStop = vi.fn();
    render(<GeneralImageActionBar {...props({ onStop, view: view('needs-input') })} />);
    const stops = screen.getAllByRole('button', { name: COPY.stop });
    expect(stops).toHaveLength(1);
    expect(stops[0]!.closest('form')).toBe(screen.getByLabelText(COPY.answer).closest('form'));
    expect(stops[0]!.className).toContain('shrink-0');
    fireEvent.click(stops[0]!);
    expect(onStop).toHaveBeenCalledOnce();
  });

  it('keeps model acceptance current to the intent revision and fences actions during settlement', () => {
    const onKeep = vi.fn();
    render(<GeneralImageActionBar {...props({ onKeep, selected: { ...candidate, review: 'accepted', reviewRevision: 1 }, view: view('ready', { intentRevision: 2, candidates: [candidate], selectedCandidateId: candidate.id, transitionPending: true }) })} />);
    const keep = screen.getByRole('button', { name: COPY.keep }) as HTMLButtonElement;
    expect(keep.disabled).toBe(true);
    expect(screen.getByRole('button', { name: COPY.discardResult })).toBeTruthy();
  });

  it('keeps Stop available while a cancellable publication is settling', () => {
    const onStop = vi.fn();
    render(<GeneralImageActionBar {...props({ onStop, view: view('publishing', { transitionPending: true }) })} />);
    const stop = screen.getByRole('button', { name: COPY.stop }) as HTMLButtonElement;
    expect(stop.disabled).toBe(false);
    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText(ACTION_COPY.direction)).toBeNull();
  });

  it('offers New Task from a failed task recovery state', () => {
    const onNewTask = vi.fn();
    render(<GeneralImageActionBar {...props({ onNewTask, view: view('failed') })} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.newTask }));
    expect(onNewTask).toHaveBeenCalledOnce();
  });

  it('puts ready decisions before the stable direction form and describes Keep', () => {
    render(<GeneralImageActionBar {...props({ keepDescriptionId: 'candidate-label', selected: candidate, view: view('ready', {
      candidates: [candidate], selectedCandidateId: candidate.id,
    }) })} />);
    const direction = screen.getByLabelText(ACTION_COPY.direction);
    const keep = screen.getByRole('button', { name: COPY.keep });
    expect(direction.closest('form')?.className).toContain('flex-wrap');
    expect(direction.className).toContain('min-w-36');
    expect(direction.className).toContain('basis-36');
    expect(keep.getAttribute('aria-describedby')).toBe('candidate-label');
    for (const control of [keep, screen.getByRole('button', { name: COPY.discardResult })]) {
      expect(control.compareDocumentPosition(direction) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('preserves the direction input, selection, focus and IME across task decisions', () => {
    const rendered = render(<GeneralImageActionBar {...props({ direction: 'Correct the edge', view: view('planning') })} />);
    const direction = screen.getByLabelText(ACTION_COPY.direction) as HTMLInputElement;
    direction.focus();
    direction.setSelectionRange(1, direction.value.length);
    fireEvent.compositionStart(direction);
    rendered.rerender(<GeneralImageActionBar {...props({ direction: 'Correct the edge', view: view('planning', { pendingDirection: { text: 'Correct the edge', queuedAt: 1 } }) })} />);
    expect(screen.getByLabelText(ACTION_COPY.direction)).toBe(direction);
    rendered.rerender(<GeneralImageActionBar {...props({ direction: 'Correct the edge', view: view('needs-input') })} />);
    const answer = screen.getByLabelText(COPY.answer) as HTMLInputElement;
    expect(answer).toBe(direction);
    expect(document.activeElement).toBe(direction);
    expect(answer.selectionStart).toBe(1);
    expect(answer.selectionEnd).toBe('Correct the edge'.length);
    expect((screen.getByRole('button', { name: COPY.answer }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.compositionEnd(answer);
    const accepted = { ...candidate, review: 'accepted' as const, reviewRevision: 0 };
    rendered.rerender(<GeneralImageActionBar {...props({ direction: 'Correct the edge', selected: accepted, view: view('ready', { candidates: [accepted], selectedCandidateId: accepted.id }) })} />);
    expect(screen.getByLabelText(ACTION_COPY.direction)).toBe(direction);
    rendered.rerender(<GeneralImageActionBar {...props({ direction: 'Correct the edge', selected: accepted, view: view('held', { candidates: [accepted], selectedCandidateId: accepted.id }) })} />);
    expect(screen.getByLabelText(ACTION_COPY.direction)).toBe(direction);
    expect(document.activeElement).toBe(direction);
    expect(direction.selectionStart).toBe(1);
    expect(direction.selectionEnd).toBe('Correct the edge'.length);
  });

  it('recovers a pre-admission failure without a task identifier', () => {
    render(<GeneralImageActionBar {...props({ view: view('failed', { taskId: null, assignmentId: null }) })} />);
    expect((screen.getByRole('button', { name: COPY.newTask }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.resume })).toBeNull();
  });

  it('uses one continuation action for a typed direction', () => {
    const onContinue = vi.fn();
    render(<GeneralImageActionBar {...props({ direction: 'Continue with the lighter sign', onContinue, view: view('stopped') })} />);
    // ENGINEPANEL: with a direction typed, the one button says it continues in that direction.
    expect(screen.getAllByRole('button', { name: /^Continue/u }).map(button => button.textContent)).toEqual([ACTION_COPY.continueWithDirection]);
    fireEvent.submit(screen.getByLabelText(COPY.continuationDirection).closest('form')!);
    expect(onContinue).toHaveBeenCalledWith(false);
  });

  it('keeps empty Resume and Continue submissions available at their safe boundaries', () => {
    const onResume = vi.fn();
    const onContinue = vi.fn();
    const rendered = render(<GeneralImageActionBar {...props({ onResume, view: view('held') })} />);
    fireEvent.submit(screen.getByLabelText(ACTION_COPY.direction).closest('form')!);
    expect(onResume).toHaveBeenCalledWith(null);
    rendered.rerender(<GeneralImageActionBar {...props({ onContinue, view: view('stopped') })} />);
    fireEvent.submit(screen.getByLabelText(COPY.continuationDirection).closest('form')!);
    expect(onContinue).toHaveBeenCalledWith(false);
  });

  it('offers same-task Keep Going only from controller-derived eligibility', () => {
    const onProceed = vi.fn();
    const accepted = { ...candidate, review: 'accepted' as const, reviewRevision: 0, metRequirementIds: ['requirement-1'] };
    render(<GeneralImageActionBar {...props({ onProceed, selected: accepted, view: view('partial', {
      canProceed: true, candidates: [accepted], selectedCandidateId: accepted.id, incumbentCandidateId: accepted.id,
      requirements: [{ id: 'requirement-1', text: 'Keep the logo', status: 'met', step: null, basis: 'model' }, { id: 'requirement-2', text: 'Correct the sign', status: 'open', step: null, basis: null }],
    }) })} />);
    fireEvent.click(screen.getByRole('button', { name: ACTION_COPY.keepGoing }));
    expect(onProceed).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: COPY.continueAssignment })).toBeNull();
  });

  it('does not invent same-task continuation when the controller fences it', () => {
    const accepted = { ...candidate, review: 'accepted' as const, reviewRevision: 0 };
    render(<GeneralImageActionBar {...props({ selected: accepted, view: view('ready', {
      canProceed: false, candidates: [accepted], selectedCandidateId: accepted.id, incumbentCandidateId: accepted.id,
    }) })} />);
    expect(screen.queryByRole('button', { name: ACTION_COPY.keepGoing })).toBeNull();
    expect(screen.getByRole('button', { name: COPY.keep })).toBeTruthy();
  });

  it('keeps an unreviewed result explicitly human-reviewed', () => {
    const onKeep = vi.fn();
    render(<GeneralImageActionBar {...props({ onKeep, selected: candidate, view: view('ready', {
      candidates: [candidate], selectedCandidateId: candidate.id,
    }) })} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(onKeep).toHaveBeenCalledWith('human');
  });

  it('bounds the queued-direction row to two lines while keeping the full direction in its title', () => {
    const longDirection = 'refine '.repeat(600);
    const { container } = render(<GeneralImageActionBar {...props({ view: view('planning', { pendingDirection: { text: longDirection, queuedAt: 1 } }) })} />);
    const rowText = container.querySelector('[data-general-image-queued-direction] [title]');
    expect(rowText?.getAttribute('title')).toBe(longDirection);
    expect(rowText?.className).toContain('line-clamp-2');
    expect(container.querySelector('[data-general-image-queued-direction]')?.className).toContain('bg-panel-raised');
    expect(container.querySelector('[data-general-image-action-bar="true"]')).toBeTruthy();
  });

  it('does not submit a direction while IME composition is active', () => {
    const onSendDirection = vi.fn();
    render(<GeneralImageActionBar {...props({ direction: 'Correct the edge', onSendDirection })} />);
    const input = screen.getByLabelText(ACTION_COPY.direction);
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSendDirection).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);
    fireEvent.submit(input.closest('form')!);
    expect(onSendDirection).toHaveBeenCalledOnce();
  });
});

 it('leaves one Keep on the photo and Stop in progress while preserving the composer', () => {
  const ready = props({ selected: candidate, view: view('ready', { candidates: [candidate], selectedCandidateId: candidate.id }) });
  const rendered = render(<GeneralImageActionBar {...ready} resultOnPhoto />);
  expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.discardResult })).toBeNull();
  expect(screen.getByLabelText(ACTION_COPY.direction)).toBeTruthy();
  rendered.rerender(<GeneralImageActionBar {...ready} resultOnPhoto={false} />);
  expect(screen.getByRole('button', { name: COPY.keep })).toBeTruthy();
  rendered.rerender(<GeneralImageActionBar {...props({ view: view('planning') })} stopInProgress />);
  expect(screen.queryByRole('button', { name: COPY.stop })).toBeNull();
  rendered.rerender(<GeneralImageActionBar {...props({ view: view('planning') })} />);
  expect(screen.getByRole('button', { name: COPY.stop })).toBeTruthy();
});

it('offers one human Keep during model review without a separate pause action', () => {
  const onKeep = vi.fn();
  render(<GeneralImageActionBar {...props({ onKeep, selected: candidate, view: view('reviewing', { candidates: [candidate], selectedCandidateId: candidate.id }) })} />);
  const keep = screen.getByRole('button', { name: COPY.keep });
  expect(keep).toHaveProperty('disabled', false);
  expect(screen.queryByRole('button', { name: COPY.holdAtNextStep })).toBeNull();
  fireEvent.click(keep);
  expect(onKeep).toHaveBeenCalledExactlyOnceWith('human');
});

it.each([
  ['paid image result', { imageCostMicros: 40_000 }],
  ['paid model result', { modelCostMicros: 1 }],
  ['long-running result', { startedAt: Date.now() - 60_000 }],
] as const)('one Esc on a settled %s that offers Bring back calls onDiscard once with no second-Esc prompt', (_, overrides) => {
  const onDiscard = vi.fn();
  render(
    <div data-ask-experience="true" data-automation-workspace-host="true">
      <button type="button">Panel control</button>
      <GeneralImageActionBar
        {...props({ selected: candidate, view: view('ready', overrides) })}
        onDiscard={onDiscard} discardBringsBack
      />
    </div>,
  );
  fireEvent.keyDown(screen.getByRole('button', { name: 'Panel control' }), { key: 'Escape' });
  expect(onDiscard).toHaveBeenCalledOnce();
  expect(document.querySelector('[data-general-image-discard-confirm]')).toBeNull();
});
