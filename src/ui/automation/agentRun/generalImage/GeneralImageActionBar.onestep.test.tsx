// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageRequirement, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_COPY as COPY, generalImagePaidHoldSummary } from './generalImageCopy';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { GeneralImageActionBar } from './GeneralImageActionBar';
import { generalImagePartialProgressLine } from './generalImagePartialProgress';
import type { GeneralImageActionBarProps } from './generalImageWorkspaceTypes';

// ENGINEPANEL: each engine state offers one obvious next step, as the rest of Ask does.
afterEach(cleanup);

const ACCENT = ASK_PRIMARY_CLASS.split(/\s+/u).find(token => token.startsWith('bg-ask-action'))!;
const accentButtons = () => [...document.querySelectorAll<HTMLButtonElement>('button')].filter(button => button.className.includes(ACCENT));
const HOLD = generalImagePaidHoldSummary(1, 1_500_000);

const candidate: GeneralImageCandidate = { id: 'c1', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'draft', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'unreviewed', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [] };
const requirement = (id: string, text: string, status: GeneralImageRequirement['status']): GeneralImageRequirement => ({ id, text, status, step: null, basis: null });
const view = (phase: GeneralImageTaskView['phase'], overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: true, canProceed: false, transitionPending: false, phase, pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: 1, deadlineAt: 2, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'repair', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null, ...overrides });
function props(overrides: Partial<GeneralImageActionBarProps> = {}): GeneralImageActionBarProps {
  return { view: view('planning'), selected: null, direction: '', onDirectionChange: vi.fn(), answerDescriptionId: null, startDisabledReason: null, continueHoldSummary: HOLD, sendHoldSummary: HOLD, answerHoldSummary: HOLD, onStart: vi.fn(), onStop: vi.fn(), onHold: vi.fn(), onCancelHold: vi.fn(), onResume: vi.fn(), onSendDirection: vi.fn(), onWithdrawDirection: vi.fn(), onKeep: vi.fn(), onProceed: vi.fn(), onContinue: vi.fn(), onNewTask: vi.fn(), onAnswer: vi.fn(), busy: false, ...overrides };
}

describe('engine action bar: one next step per state', () => {
  it('after Stop with a result: Keep is the one primary, the box continues the request, and its cost shows once', () => {
    render(<GeneralImageActionBar {...props({ view: view('stopped', { requirements: [requirement('r1', 'Glass', 'open'), requirement('r2', 'Edges', 'open')] }), selected: candidate })} />);
    expect(accentButtons().map(button => button.textContent)).toEqual([COPY.keep]);
    const send = screen.getByRole('button', { name: COPY.continueAssignment });
    expect(send.className).not.toContain(ACCENT);
    // Nothing is met yet, so "remaining" would be the whole request: no second way to continue.
    expect(screen.queryByRole('button', { name: COPY.continueRemaining })).toBeNull();
    expect(document.querySelectorAll('[data-general-image-paid-hold]')).toHaveLength(1);
    // The cost sits directly above the box whose button it prices.
    expect(document.querySelector('[data-general-image-paid-hold="continue"]')!.nextElementSibling?.tagName).toBe('FORM');
  });

  it('after Stop without a keepable result, the box button is the primary', () => {
    render(<GeneralImageActionBar {...props({ view: view('stopped') })} />);
    expect(accentButtons().map(button => button.textContent)).toEqual([COPY.continueAssignment]);
  });

  it('labels the box button by what it does once a direction is typed', () => {
    render(<GeneralImageActionBar {...props({ view: view('stopped'), direction: 'Warmer' })} />);
    expect(screen.getByRole('button', { name: ACTION_COPY.continueWithDirection })).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.continueAssignment })).toBeNull();
  });

  it('offers Continue With Remaining Requirements only when part is done and part remains', () => {
    render(<GeneralImageActionBar {...props({ view: view('stopped', { requirements: [requirement('r1', 'Glass', 'met'), requirement('r2', 'Edges', 'open')] }) })} />);
    expect(screen.getByRole('button', { name: COPY.continueRemaining }).className).not.toContain(ACCENT);
  });

  it('while planning, a disabled Send carries no accent fill', () => {
    render(<GeneralImageActionBar {...props({ view: view('planning') })} />);
    const send = screen.getByRole('button', { name: COPY.sendDirection }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(send.className).not.toContain(ACCENT);
  });

  it('a question: Answer is primary only when the box has text', () => {
    const question = view('needs-input', { question: { text: 'Which window?', options: [] } });
    const rendered = render(<GeneralImageActionBar {...props({ view: question })} />);
    expect(screen.getByRole('button', { name: COPY.answer }).className).not.toContain(ACCENT);
    rendered.rerender(<GeneralImageActionBar {...props({ view: question, direction: 'The left one' })} />);
    expect(screen.getByRole('button', { name: COPY.answer }).className).toContain(ACCENT);
  });
});

describe('partial result progress line', () => {
  it('counts what is done and names what is left', () => {
    const partial = view('partial', { requirements: [requirement('r1', 'Glass shows the scene', 'open'), requirement('r2', 'Nothing outside changes', 'open'), requirement('r3', 'Sky matches', 'met')] });
    expect(generalImagePartialProgressLine(partial, { ...candidate, metRequirementIds: ['r2'] })).toBe('2 of 3 done · left: Glass shows the scene');
  });

  it('falls back to the unmet findings when there are no requirements, and says nothing when nothing is left', () => {
    expect(generalImagePartialProgressLine(view('partial', { unmet: ['A faint lamp reflection.'] }), candidate)).toBe('Left: A faint lamp reflection.');
    expect(generalImagePartialProgressLine(view('partial'), candidate)).toBeNull();
    expect(generalImagePartialProgressLine(view('ready', { unmet: ['x'] }), candidate)).toBeNull();
  });
});
