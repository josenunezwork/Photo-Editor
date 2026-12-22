// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { Doubt, LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GeneralImageActionBar } from './GeneralImageActionBar';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { GENERAL_IMAGE_FAILURE_CARD_COPY as FAILURE_COPY } from './generalImageFailureCardCopy';
import { GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT as CHECK_LIMIT } from './generalImagePlainNotes';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));

const methodStore = vi.hoisted(() => ({ listProjectMethods: vi.fn(), saveProjectMethod: vi.fn(), deleteProjectMethod: vi.fn() }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => methodStore);

afterEach(() => { cleanup(); vi.unstubAllGlobals(); generalImageSessionSetup.clear(); localStorage.clear(); usePaidImageGenerationPreference.setState({ choice: null }); });


const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null };
const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: source, summary: 'Candidate result', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'pending', reviewSummary: '', reviewRevision: null, requirementIds: [], metRequirementIds: [] };

function controller(snapshot = idle): GeneralImageTaskController {
  return { getSnapshot: () => snapshot, subscribe: () => () => {}, start: vi.fn(async () => {}), answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => false), resume: vi.fn(async () => {}), setPace: vi.fn(), selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'cancelled' as const })), proceed: vi.fn(async () => {}), continueAssignment: vi.fn(async () => {}), stop: vi.fn(), dispose: vi.fn() };
}

async function show(view: GeneralImageTaskView): Promise<GeneralImageTaskController> {
  const task = controller(view);
  const pairWorker = vi.fn(async () => ({ controller: task, status: worker }));
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal={view.goal} onClose={vi.fn()} pairWorker={pairWorker}
    readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
  fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
  await waitFor(() => expect(document.querySelector(`[data-general-image-phase="${view.phase}"]`)).not.toBeNull());
  return task;
}

const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
const part = (name: 'changed' | 'check' | 'actions') => document.querySelector<HTMLElement>(`[data-general-image-result-part="${name}"]`);
const one = (selector: string) => { const element = document.querySelector<HTMLElement>(selector); if (!element) throw new Error(`Missing ${selector}`); return element; };

const reviewed: GeneralImageCandidate = { ...candidate, review: 'accepted', reviewRevision: 0, reviewSummary: 'Removed the sticker from the door.',
  deliveryGateNotes: ['The door handle looks slightly softer.', 'The floor shadow is lighter.', 'The wall colour shifted a little.'],
  verificationNotes: ['Look at the lower edge of the door.'] };

describe('the result panel reads what changed, then what to check, then the actions', () => {
  it('orders a finished result: one sentence, at most two checks, then actions', async () => {
    await show({ ...idle, taskId: 'task', source, phase: 'ready', goal: 'Remove the sticker.', candidates: [reviewed], selectedCandidateId: reviewed.id });
    const changed = part('changed')!, check = part('check')!;
    expect(changed && check).toBeTruthy();
    // A plain finished result has no recovery or follow-up in the body, so that part leaves no element behind.
    expect(part('actions')).toBeNull();
    const headline = one('[data-general-image-result-headline]');
    // The answer arrives once, by the shared entrance whose tokens collapse under reduced motion.
    expect(headline.className.split(' ')).toContain('mo-reveal');
    expect(changed.contains(headline)).toBe(true);
    expect(changed.querySelectorAll('[data-general-image-result-headline]')).toHaveLength(1);
    expect(headline.textContent).toBe(reviewed.reviewSummary);
    const checks = check.querySelectorAll('[data-general-image-check-line="true"]');
    expect(checks.length).toBeGreaterThan(0);
    expect(checks.length).toBeLessThanOrEqual(CHECK_LIMIT);
    expect(before(changed, check)).toBe(true);
    for (const line of checks) expect(before(headline, line)).toBe(true);
    // Nothing a person can press sits above the sentence or between it and the checks.
    const body = one('[data-general-image-body="true"]');
    const firstButton = [...body.querySelectorAll('button')].find(button => before(headline, button))!;
    for (const line of checks) expect(before(line, firstButton)).toBe(true);
    // Keep is the last decision the person reads, and the accent only on a settled draft.
    const bar = one('[data-general-image-action-bar="true"]');
    expect(before(check, bar)).toBe(true);
    const keep = within(bar).getByRole('button', { name: COPY.keep });
    expect(keep.getAttribute('data-keep-emphasis')).toBe('primary');
    for (const label of [COPY.discardResult, RESULT_COPY.fixSomething]) expect(before(within(bar).getByRole('button', { name: label }), keep)).toBe(true);
  });

  it('counts the attention sentence as one of the two checks and puts recovery actions after every check', async () => {
    await show({ ...idle, taskId: 'task', source, phase: 'partial', goal: 'Remove the sticker.', candidates: [reviewed], selectedCandidateId: reviewed.id });
    const changed = part('changed')!, check = part('check')!, actions = part('actions')!;
    expect(before(check, actions)).toBe(true);
    const attention = one('[data-general-image-attention="true"]');
    expect(changed.contains(one('[data-general-image-result-headline]'))).toBe(true);
    expect(check.contains(attention)).toBe(true);
    const checks = check.querySelectorAll('[data-general-image-check-line="true"]');
    expect(checks).toHaveLength(CHECK_LIMIT);
    expect(checks[0]!.contains(attention)).toBe(true);
    const recovery = screen.getByRole('region', { name: FAILURE_COPY.title });
    expect(actions.contains(recovery)).toBe(true);
    expect(recovery.contains(attention)).toBe(false);
    for (const line of checks) expect(before(line, recovery)).toBe(true);
  });

  it('opens a failed request with what happened, ends with the recovery action, and keeps the diagnostic behind For support', async () => {
    await show({ ...idle, taskId: 'task', source, phase: 'failed', goal: 'Remove the sticker.', error: 'boom', terminalReason: 'provider-unavailable' });
    const changed = part('changed')!, actions = part('actions')!;
    const attention = one('[data-general-image-attention="true"]');
    expect(changed.contains(attention)).toBe(true);
    expect(part('check')?.querySelector('[data-general-image-check-line="true"]') ?? null).toBeNull();
    expect(before(changed, actions)).toBe(true);
    const recovery = screen.getByRole('region', { name: FAILURE_COPY.title });
    const summary = one('[data-general-image-terminal-summary="true"]');
    expect(actions.contains(summary) && actions.contains(recovery)).toBe(true);
    expect(before(summary, recovery)).toBe(true);
    const disclosure = one('[data-general-image-diagnostic-disclosure="true"]') as HTMLDetailsElement;
    expect(disclosure.open).toBe(false);
    expect(within(disclosure).getByRole('button', { name: FAILURE_COPY.download })).toBeTruthy();
    expect(within(actions).getAllByRole('button', { name: FAILURE_COPY.download })).toHaveLength(1);
    // The disclosure trails every recovery button.
    for (const button of actions.querySelectorAll('button')) if (!disclosure.contains(button)) expect(before(button, disclosure)).toBe(true);
  });
});

describe('the layer plan spends the same two-item budget as the notes', () => {
  const program: LayerProgram = { programId: 'prog-order', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [{ id: 'i-1', say: 'Remove the sticker.', layerId: 'l-1' }], queries: [],
    pre: [{ id: 'l-1', kind: 'patch', where: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }], reframe: null, post: [], attempts: [] };
  const doubts: Doubt[] = [1, 2, 3].map(n => ({ layerId: 'l-1', primitive: 'seam', about: 'what', box: null, from: 'review', gating: false, note: `Finding ${String(n)}.` }));
  const outside = () => [...document.querySelectorAll('[data-general-image-doubt-item]')].filter(item => !item.closest('[data-general-image-more-checks]'));

  it('shows a finding only in the room the notes leave, and the rest behind More', async () => {
    const bare: GeneralImageCandidate = { ...reviewed, deliveryGateNotes: ['The door handle looks slightly softer.'], verificationNotes: [] };
    await show({ ...idle, taskId: 'task', source, phase: 'ready', goal: 'Remove the sticker.', candidates: [bare], selectedCandidateId: bare.id, layerProgram: program, layerProgramVerdict: { state: 'look', doubts } });
    const notes = part('check')!.querySelectorAll('[data-general-image-check-line="true"]').length;
    expect(notes).toBeGreaterThan(0);
    expect(notes + outside().length).toBe(CHECK_LIMIT);
    const more = one('[data-general-image-more-checks="true"]') as HTMLDetailsElement;
    expect(more.open).toBe(false);
    expect(more.querySelectorAll('[data-general-image-doubt-item]')).toHaveLength(doubts.length - outside().length);
    expect(before(part('check')!, more)).toBe(true);
  });

  it('leaves every finding behind More when two notes are already shown', async () => {
    await show({ ...idle, taskId: 'task', source, phase: 'ready', goal: 'Remove the sticker.', candidates: [reviewed], selectedCandidateId: reviewed.id, layerProgram: program, layerProgramVerdict: { state: 'look', doubts } });
    expect(part('check')!.querySelectorAll('[data-general-image-check-line="true"]')).toHaveLength(CHECK_LIMIT);
    expect(outside()).toHaveLength(0);
    expect(one('[data-general-image-more-checks="true"]').querySelectorAll('[data-general-image-doubt-item]')).toHaveLength(doubts.length);
  });
});

describe('the action row ends with its primary action', () => {
  const noop = vi.fn();
  const bar = (view: GeneralImageTaskView, selected: GeneralImageCandidate, extra: Record<string, unknown> = {}) => render(<GeneralImageActionBar view={view} selected={selected} direction="" busy={false}
    onDirectionChange={noop} startDisabledReason={null} onStart={noop} onStop={noop} onHold={noop} onCancelHold={noop} onResume={noop} onSendDirection={noop}
    onWithdrawDirection={noop} onKeep={noop} onProceed={noop} onContinue={noop} onNewTask={noop} onAnswer={noop} onDiscard={noop} onRequestRetry={noop}
    keepDescriptionId={null} answerDescriptionId={null} {...extra} />);
  const ready: GeneralImageTaskView = { ...idle, taskId: 'task', source, phase: 'ready', goal: 'Edit', candidates: [reviewed], selectedCandidateId: reviewed.id };

  it('puts Keep after Discard and Try Again, accented only when the rule allows', () => {
    const { unmount } = bar(ready, reviewed);
    const row = screen.getByRole('button', { name: COPY.keep }).parentElement!;
    expect([...row.querySelectorAll('button')].at(-1)!.textContent).toBe(COPY.keep);
    expect(screen.getByRole('button', { name: COPY.keep }).getAttribute('data-keep-emphasis')).toBe('primary');
    unmount();
    bar(ready, reviewed, { keepPrimary: false });
    const plain = screen.getByRole('button', { name: COPY.keep });
    expect(plain.getAttribute('data-keep-emphasis')).toBe('plain');
    expect([...plain.parentElement!.querySelectorAll('button')].at(-1)).toBe(plain);
  });

  it('says the critic warning before the buttons and ends with the checked draft when one is offered', () => {
    const onShow = vi.fn();
    bar(ready, reviewed, { keepPrimary: false, criticWarning: 'The engine is not satisfied.', checkedAlternative: { label: 'Show Draft 1', note: 'Draft 1 passed.', onShow } });
    const warning = one('[data-general-image-critic-warning="true"]');
    const keep = screen.getByRole('button', { name: COPY.keep });
    const alternative = one('[data-general-image-checked-alternative="true"]');
    for (const button of keep.parentElement!.querySelectorAll('button')) expect(before(warning, button)).toBe(true);
    expect(before(keep, alternative)).toBe(true);
    expect(keep.getAttribute('data-keep-emphasis')).toBe('plain');
  });
});
