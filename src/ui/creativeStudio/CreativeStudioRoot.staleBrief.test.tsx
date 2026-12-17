// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CreativeStudioRoot } from './CreativeStudioRoot';
import { studioExitCopy } from './creativeStudioCopy';
import type { CreativeStudioReviewPresentationV1 } from '@/automationRuntime/creativeStudioArtifactController';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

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
  return <CanvasActionsProvider><InstallActions actions={actions} /><TooltipProvider>{children}</TooltipProvider></CanvasActionsProvider>;
}

const candidateDigests = ['digest-editorial', 'digest-cinematic', 'digest-graphic'] as const;

function makeReview(): CreativeStudioReviewPresentationV1 {
  return {
    handle: { id: 'review-handle' },
    session: {},
    synthesis: {},
    candidates: candidateDigests.map((digest, index) => ({
      candidateDigest: digest,
      label: ['Editorial Clarity', 'Cinematic Atmosphere', 'Graphic Impact'][index],
      direction: digest,
      rationale: `Rationale ${index + 1}`,
      artifact: {},
      evidence: { digest: `evidence-${digest}`, sourceRevision: 'revision-7', images: [], qa: { classes: [] } },
      preview: { objectUrl: `blob:candidate-${digest}` },
    })),
  } as unknown as CreativeStudioReviewPresentationV1;
}

type ReviewResult = Awaited<ReturnType<CanvasActions['createCreativeStudioReview']>>;

function makeStudioActions(create: () => Promise<ReviewResult>) {
  return {
    creativeStudioRendererGeneration: 1,
    createCreativeStudioReview: vi.fn(create),
    markCreativeStudioPreviewPresented: vi.fn(async () => true),
    markCreativeStudioEvidencePresented: vi.fn(async () => true),
    approveCreativeStudioReview: vi.fn(),
    publishCreativeStudioSelection: vi.fn(),
    releaseCreativeStudioReview: vi.fn(async () => true),
    showToast: vi.fn(),
  } as unknown as StudioActions;
}

const supportingCopyPlaceholder = 'Exact supporting copy for the design';

async function fillBrief(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const fields = [
    ['Describe the audience, feeling, and non-negotiables', 'A clear campaign image'],
    ['Who should this reach?', 'Returning customers'],
    ['What should be created?', 'Launch poster'],
    [supportingCopyPlaceholder, 'Now shipping'],
  ] as const;
  for (const [placeholder, value] of fields) {
    const field = screen.getByPlaceholderText(placeholder) as HTMLInputElement | HTMLTextAreaElement;
    field.focus();
    await user.paste(value);
  }
}

async function generate(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await fillBrief(user);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Generate Three Local Previews' }));
}

describe('CreativeStudioRoot stale brief and Escape', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('retires previews when the brief changes while they generate', async () => {
    const user = userEvent.setup();
    const review = makeReview();
    let resolve: (result: ReviewResult) => void = () => undefined;
    const actions = makeStudioActions(() => new Promise<ReviewResult>((settle) => { resolve = settle; }));
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await generate(user);
    expect(actions.createCreativeStudioReview).toHaveBeenCalledOnce();

    await user.click(screen.getAllByRole('button', { name: 'Brief' })[0] as HTMLElement);
    const copy = screen.getByPlaceholderText(supportingCopyPlaceholder) as HTMLTextAreaElement;
    copy.focus();
    await user.paste(' today');
    expect(copy.value).toBe('Now shipping today');

    await act(async () => { resolve({ code: 'review-ready', review } as ReviewResult); });
    await user.click(screen.getAllByRole('button', { name: 'Directions' })[0] as HTMLElement);

    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('img', { name: /Local candidate preview/ })).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('The brief or reference details changed');
    expect(actions.releaseCreativeStudioReview).toHaveBeenCalledWith(review.handle);
    expect(screen.getByRole('button', { name: 'Generate Three Local Previews' })).toBeTruthy();
  });

  it('closes on Escape when idle, confirms when a review exists, and lets the confirmation own Escape', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const review = makeReview();
    const actions = makeStudioActions(async () => ({ code: 'review-ready', review }) as ReviewResult);
    const view = render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={onClose} /></Harness>);

    const referencesStage = screen.getAllByRole('button', { name: 'References' })[0] as HTMLElement;
    referencesStage.focus();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();

    view.unmount();
    onClose.mockClear();
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={2} onClose={onClose} /></Harness>);
    await generate(user);
    fireEvent.load(await screen.findByRole('img', { name: 'Local candidate preview: Editorial Clarity' }));

    const directionsStage = screen.getAllByRole('button', { name: 'Directions' })[0] as HTMLElement;
    directionsStage.focus();
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('dialog', { name: studioExitCopy.title })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: studioExitCopy.title })).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
  });
});
