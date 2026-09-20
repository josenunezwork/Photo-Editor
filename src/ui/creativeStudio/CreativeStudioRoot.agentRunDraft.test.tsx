// @vitest-environment jsdom
/*
 * The Delivery stage's Agent Run gesture, from the button inwards.
 *
 * The end-to-end proof that the offer drafts and starts nothing lives in
 * `src/automationRuntime/creativeStudioAgentRunHandoffWiring.test.ts`, against real Studio
 * evidence. These cases prove the other half: that the shipped button reaches
 * that function at all, that its copy is honest about each outcome, and that
 * no branch touches the publication path. The handoff module is mocked here so
 * every result code can be exercised; one case in
 * `CreativeStudioRoot.test.tsx` clicks the same button with the module NOT
 * mocked, so a broken import cannot hide behind these doubles.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CreativeStudioRoot } from './CreativeStudioRoot';
import type { CreativeStudioReviewPresentationV1 } from '@/automationRuntime/creativeStudioArtifactController';
import { offerCreativeStudioSelectionToAgentRunV1 } from '@/automationRuntime/creativeStudioAgentRunHandoff';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

vi.mock('@/automationRuntime/creativeStudioAgentRunHandoff', () => ({
  offerCreativeStudioSelectionToAgentRunV1: vi.fn(async () => ({ code: 'draft-published', text: 'Objective: ...' })),
}));

const offer = vi.mocked(offerCreativeStudioSelectionToAgentRunV1);

type StudioActions = Pick<
  CanvasActions,
  | 'createCreativeStudioReview'
  | 'markCreativeStudioPreviewPresented'
  | 'markCreativeStudioEvidencePresented'
  | 'approveCreativeStudioReview'
  | 'publishCreativeStudioSelection'
  | 'releaseCreativeStudioReview'
  | 'showToast'
>;

function InstallActions({ actions }: { actions: StudioActions }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions as CanvasActions); }, [actions, setActions]);
  return null;
}

function Harness({ actions, children }: { actions: StudioActions; children: ReactNode }) {
  return (
    <CanvasActionsProvider>
      <InstallActions actions={actions} />
      <TooltipProvider>{children}</TooltipProvider>
    </CanvasActionsProvider>
  );
}

/** Matches production exactly: `studio/evidence.ts` hands the UI prototype-less dense arrays. */
function dense<T>(values: readonly T[]): readonly T[] {
  const copy = values.slice();
  Object.setPrototypeOf(copy, null);
  return Object.freeze(copy);
}

const selectedIntent = Object.freeze(Object.create(null));

function makeStudioActions() {
  const review = {
    handle: {},
    session: {},
    synthesis: {},
    candidates: ['digest-a', 'digest-b', 'digest-c'].map((digest, index) => ({
      candidateDigest: digest,
      label: ['Editorial Clarity', 'Cinematic Atmosphere', 'Graphic Impact'][index],
      direction: digest,
      rationale: `Rationale ${index + 1}`,
      artifact: {},
      evidence: {
        digest: `evidence-${digest}`,
        sourceRevision: 'revision-7',
        images: dense([{ role: 'current', width: 512, height: 512, byteLength: 4096 }]),
        qa: { classes: dense([{ id: 'contrast', status: 'pass' }]) },
      },
      preview: { objectUrl: `blob:candidate-${digest}` },
    })),
  } as unknown as CreativeStudioReviewPresentationV1;
  return {
    createCreativeStudioReview: vi.fn(async () => ({ code: 'review-ready', review })),
    markCreativeStudioPreviewPresented: vi.fn(async () => true),
    markCreativeStudioEvidencePresented: vi.fn(async () => true),
    approveCreativeStudioReview: vi.fn(async () => ({ code: 'selected', session: {}, decision: {}, intent: selectedIntent })),
    publishCreativeStudioSelection: vi.fn(async () => ({ code: 'published', tabId: 't', receipt: {}, session: {}, persistence: 'not-attempted', intentRetained: false })),
    releaseCreativeStudioReview: vi.fn(async () => true),
    showToast: vi.fn(),
  } as unknown as StudioActions;
}

async function reachApprovedDelivery(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const fields = [
    ['Describe the audience, feeling, and non-negotiables', 'A clear campaign image'],
    ['Who should this reach?', 'Returning customers'],
    ['What should be created?', 'Launch poster'],
    ['Exact supporting copy for the design', 'Now shipping'],
  ] as const;
  for (const [placeholder, value] of fields) {
    const field = screen.getByPlaceholderText(placeholder) as HTMLInputElement | HTMLTextAreaElement;
    field.focus();
    await user.paste(value);
    expect(field.value).toBe(value);
  }
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Generate Three Local Previews' }));
  fireEvent.load(await screen.findByRole('img', { name: 'Local candidate preview: Editorial Clarity' }));
  await user.click(screen.getByRole('radio', { name: /Editorial Clarity/ }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Show Verification Details' }));
  await user.click(screen.getByRole('button', { name: 'Approve Exact Direction' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Exact Direction Approved' })).toBeTruthy());
  await user.click(screen.getByRole('button', { name: 'Continue' }));
}

const draftButton = () => screen.getByRole('button', { name: 'Draft This Direction as an Agent Run Goal' });

describe('CreativeStudioRoot Agent Run goal draft', () => {
  afterEach(() => { cleanup(); offer.mockReset(); offer.mockResolvedValue({ code: 'draft-published', text: 'Objective: ...' }); });

  it('hands the approved intent to the draft offer and yields the shell so the goal is readable', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    const onPause = vi.fn();
    const onClose = vi.fn();
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={onClose} onPause={onPause} /></Harness>);
    await reachApprovedDelivery(user);

    await user.click(draftButton());

    expect(offer).toHaveBeenCalledExactlyOnceWith(selectedIntent);
    // Creative Studio covers the shell and inerts the Agent Run column, so a
    // successful draft must hand the screen back — the same path as
    // "Back to Canvas, Keep Approval".
    await waitFor(() => expect(onPause).toHaveBeenCalledOnce());
    expect(onClose).not.toHaveBeenCalled();
    // Nothing published, and the approval was not thrown away.
    expect(actions.publishCreativeStudioSelection).not.toHaveBeenCalled();
    expect(actions.releaseCreativeStudioReview).not.toHaveBeenCalled();
  });

  it('keeps the workspace open and says so when the draft lands but Agent Run will not open', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    const onPause = vi.fn();
    offer.mockResolvedValue({ code: 'draft-published-open-failed', text: 'Objective: ...' });
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} onPause={onPause} /></Harness>);
    await reachApprovedDelivery(user);

    await user.click(draftButton());

    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('waiting in the Agent Run goal box'));
    expect(screen.getByRole('status').textContent).toContain('Nothing has started');
    expect(onPause).not.toHaveBeenCalled();
    expect(actions.publishCreativeStudioSelection).not.toHaveBeenCalled();
  });

  it('says a queued brief is waiting at its position, starts nothing, and keeps the Studio open', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    const onPause = vi.fn();
    offer.mockResolvedValue({ code: 'brief-queued', text: 'Objective: ...', position: 2 });
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} onPause={onPause} /></Harness>);
    await reachApprovedDelivery(user);

    await user.click(draftButton());

    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('waiting in its brief inbox as position 2'));
    expect(screen.getByRole('status').textContent).toContain('It starts nothing');
    // A queued brief does not dismiss the Studio: nothing is readable in the
    // workspace yet, so the person keeps their place here.
    expect(onPause).not.toHaveBeenCalled();
    expect(actions.publishCreativeStudioSelection).not.toHaveBeenCalled();
    // The approval survives, so Create Editable Document stays live.
    expect(screen.getByRole('button', { name: 'Create Editable Document' }).hasAttribute('disabled')).toBe(false);
  });

  it.each([
    ['resume-required', 'Agent Run already holds an unsent goal or a live run'],
    ['source-stale', 'Generate and approve fresh local previews'],
    ['evidence-missing', 'could no longer be verified'],
    ['invalid-input', 'will not forward this brief as a goal'],
  ] as const)('reports %s honestly and never publishes', async (code, copy) => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    offer.mockResolvedValue({ code });
    const onPause = vi.fn();
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} onPause={onPause} /></Harness>);
    await reachApprovedDelivery(user);

    await user.click(draftButton());

    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(copy));
    expect(onPause).not.toHaveBeenCalled();
    expect(actions.publishCreativeStudioSelection).not.toHaveBeenCalled();
    // The approval survives a refusal, so Create Editable Document stays live.
    expect(screen.getByRole('button', { name: 'Create Editable Document' }).hasAttribute('disabled')).toBe(false);
  });

  it('admits one draft gesture at a time and never a second concurrent offer', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    const pending: { finish: ((value: { code: 'resume-required' }) => void) | null } = { finish: null };
    offer.mockImplementation(() => new Promise((resolve) => { pending.finish = resolve as (value: { code: 'resume-required' }) => void; }));
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} onPause={vi.fn()} /></Harness>);
    await reachApprovedDelivery(user);

    const button = draftButton();
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Drafting Agent Run Goal…' }).hasAttribute('disabled')).toBe(true));
    expect(offer).toHaveBeenCalledOnce();
    const create = screen.getByRole('button', { name: 'Create Editable Document' });
    expect(create.hasAttribute('disabled')).toBe(true);
    fireEvent.click(create);
    expect(actions.publishCreativeStudioSelection).not.toHaveBeenCalled();

    pending.finish?.({ code: 'resume-required' });
    await waitFor(() => expect(draftButton().hasAttribute('disabled')).toBe(false));
    expect(offer).toHaveBeenCalledOnce();
  });

  it('blocks Keep Approval exit while a retained approval has a pending draft offer', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    actions.publishCreativeStudioSelection = vi.fn(async () => ({ code: 'tab-capacity-exceeded', intentRetained: true })) as never;
    const onPause = vi.fn();
    const pending: { resolve?: (value: { code: 'resume-required' }) => void } = {};
    offer.mockImplementation(() => new Promise((resolve) => { pending.resolve = resolve as (value: { code: 'resume-required' }) => void; }));
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} onPause={onPause} /></Harness>);
    await reachApprovedDelivery(user);
    await user.click(screen.getByRole('button', { name: 'Create Editable Document' }));
    await screen.findByRole('button', { name: 'Back to Canvas, Keep Approval' });
    await user.click(draftButton());
    const keep = screen.getByRole('button', { name: 'Back to Canvas, Keep Approval' });
    expect(keep.hasAttribute('disabled')).toBe(true);
    fireEvent.click(keep);
    expect(onPause).not.toHaveBeenCalled();
    if (!pending.resolve) throw new Error('Expected the draft offer to be pending');
    pending.resolve({ code: 'resume-required' });
    await waitFor(() => expect(keep.hasAttribute('disabled')).toBe(false));
  });

  it('does not hand off a late draft result after Studio closes externally', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    const onPause = vi.fn();
    const pending: { resolve?: (value: { code: 'draft-published'; text: string }) => void } = {};
    offer.mockImplementation(() => new Promise((resolve) => { pending.resolve = resolve as (value: { code: 'draft-published'; text: string }) => void; }));
    const view = render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} onPause={onPause} /></Harness>);
    await reachApprovedDelivery(user);
    await user.click(draftButton());
    for (const close of screen.getAllByRole('button', { name: 'Close Creative Studio' })) expect(close.hasAttribute('disabled')).toBe(true);
    view.rerender(<Harness actions={actions}><CreativeStudioRoot active={false} focusRequest={2} onClose={vi.fn()} onPause={onPause} /></Harness>);
    if (!pending.resolve) throw new Error('Expected the draft offer to be pending');
    pending.resolve({ code: 'draft-published', text: 'Objective: ...' });
    await Promise.resolve();
    expect(onPause).not.toHaveBeenCalled();
  });
});

/*
 * R59: an Agent-disabled build (`GIMPSHOP_AGENT_RUNS=0`) ships no Agent Run
 * workspace, so the Delivery stage must not offer a goal that nothing can read.
 * CP3 §12 keeps the rest of the Studio: "Agent-disabled configurations retain
 * independently available Studio/project workflows", so Create Editable Document
 * and its paragraph stay exactly as they are.
 *
 * `__AGENT_RUNS__` is a Vite `define` pinned to `true` under Vitest
 * (`vitest.config.ts:13`), so the flag reaches the component as a defaulted prop
 * and the source assertion pins that default to the define.
 */
describe('CreativeStudioRoot delivery in an Agent-disabled build', () => {
  afterEach(() => { cleanup(); offer.mockReset(); offer.mockResolvedValue({ code: 'draft-published', text: 'Objective: ...' }); });

  it('offers the Agent Run goal draft when the build ships Agent Runs', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<Harness actions={makeStudioActions()}><CreativeStudioRoot active agentRunsEnabled focusRequest={1} onClose={vi.fn()} onPause={vi.fn()} /></Harness>);
    await reachApprovedDelivery(user);

    expect(draftButton()).toBeTruthy();
    expect(screen.getByText(/Writes this direction into the Agent Run goal box/)).toBeTruthy();
  });

  it('drops the goal-draft button and its explanation when the build has no Agent Run', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    render(<Harness actions={actions}><CreativeStudioRoot active agentRunsEnabled={false} focusRequest={1} onClose={vi.fn()} onPause={vi.fn()} /></Harness>);
    await reachApprovedDelivery(user);

    expect(screen.queryByRole('button', { name: 'Draft This Direction as an Agent Run Goal' })).toBeNull();
    expect(screen.queryByText(/Writes this direction into the Agent Run goal box/)).toBeNull();
    expect(offer).not.toHaveBeenCalled();

    // The rest of Delivery is untouched: the Studio workflow itself is not
    // deleted behind the Agent gate.
    expect(screen.getByRole('button', { name: 'Create Editable Document' }).hasAttribute('disabled')).toBe(false);
    expect(screen.getByText(/Creates exactly one new local, unsaved editable tab/)).toBeTruthy();
  });

  it('takes the build flag as the shipped default', () => {
    const source = readFileSync(resolve(import.meta.dirname, 'CreativeStudioRoot.tsx'), 'utf8');
    expect(source).toContain('agentRunsEnabled = __AGENT_RUNS__');
    expect(source).toContain('{agentRunsEnabled ? <><button');
  });
});
