// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CreativeStudioRoot } from './CreativeStudioRoot';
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

type ApproveResult = Awaited<ReturnType<CanvasActions['approveCreativeStudioReview']>>;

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

function dense<T>(values: readonly T[]): readonly T[] {
  const copy = values.slice();
  Object.setPrototypeOf(copy, null);
  return Object.freeze(copy);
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
      evidence: {
        digest: `evidence-${digest}`,
        sourceRevision: 'revision-7',
        images: dense([
          { role: 'current', width: 512, height: 512, byteLength: 4096 },
          { role: 'diff', width: 512, height: 512, byteLength: 2048 },
        ]),
        qa: { classes: dense([{ id: 'contrast', status: 'pass' }, { id: 'safe-area', status: 'warn' }]) },
      },
      preview: { objectUrl: `blob:candidate-${digest}` },
    })),
  } as unknown as CreativeStudioReviewPresentationV1;
}

function makeStudioActions(approve: () => Promise<ApproveResult>, review = makeReview()) {
  return {
    creativeStudioRendererGeneration: 1,
    createCreativeStudioReview: vi.fn(async () => ({ code: 'review-ready', review })),
    markCreativeStudioPreviewPresented: vi.fn(async () => true),
    markCreativeStudioEvidencePresented: vi.fn(async () => true),
    approveCreativeStudioReview: vi.fn(approve),
    publishCreativeStudioSelection: vi.fn(async () => ({
      code: 'published', tabId: 'studio-tab', receipt: {}, session: {}, persistence: 'not-attempted', intentRetained: false,
    })),
    releaseCreativeStudioReview: vi.fn(async () => true),
    showToast: vi.fn(),
  } as unknown as StudioActions;
}

async function fillBrief(user: ReturnType<typeof userEvent.setup>): Promise<void> {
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
  }
}

async function startApprovalForEditorial(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await fillBrief(user);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Generate Three Local Previews' }));
  const previewA = await screen.findByRole('img', { name: 'Local candidate preview: Editorial Clarity' });
  fireEvent.load(previewA);
  const previewB = screen.getByRole('img', { name: 'Local candidate preview: Cinematic Atmosphere' });
  fireEvent.load(previewB);
  await user.click(screen.getByRole('radio', { name: /Editorial Clarity/ }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Show Verification Details' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Approve Exact Direction' }).hasAttribute('disabled')).toBe(false));
  await user.click(screen.getByRole('button', { name: 'Approve Exact Direction' }));
}

describe('CreativeStudioRoot approval selection lock', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('disables direction radios while approval is in flight and lands on the approved direction with Delivery reachable', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const intent = Object.freeze(Object.create(null));
    let resolveApproval = null as ((result: ApproveResult) => void) | null;
    const actions = makeStudioActions(() => new Promise<ApproveResult>((resolve) => { resolveApproval = resolve; }));

    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await startApprovalForEditorial(user);
    expect(actions.approveCreativeStudioReview).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Approving Exact Direction…' }).hasAttribute('disabled')).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Directions' })).toBeTruthy();

    const radioA = screen.getByRole('radio', { name: /Editorial Clarity/ }) as HTMLInputElement;
    const radioB = screen.getByRole('radio', { name: /Cinematic Atmosphere/ }) as HTMLInputElement;
    expect(radioB.disabled).toBe(true);
    expect(radioA.disabled).toBe(true);
    expect(radioA.checked).toBe(true);

    // Attempting to pick B while approving has no effect.
    await user.click(radioB);
    expect(radioA.checked).toBe(true);
    expect(radioB.checked).toBe(false);

    if (!resolveApproval) throw new Error('Expected pending approval promise');
    await act(async () => {
      resolveApproval?.({ code: 'selected', session: {}, decision: {}, intent } as unknown as ApproveResult);
      await Promise.resolve();
    });

    expect((screen.getByRole('radio', { name: /Editorial Clarity/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('radio', { name: /Cinematic Atmosphere/ }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('status').textContent).toBe(
      'This exact local preview and its verification record are approved. Creating an editable document remains a separate action.',
    );

    const deliveryButtons = screen.getAllByRole('button', { name: 'Delivery' });
    expect(deliveryButtons.length).toBeGreaterThan(0);
    for (const button of deliveryButtons) expect(button.hasAttribute('disabled')).toBe(false);

    await user.click(deliveryButtons[0] as HTMLElement);
    expect(screen.getByRole('heading', { name: 'Delivery' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create Editable Document' }).hasAttribute('disabled')).toBe(false);
  });

  it('reconciles selection back to the approved digest if selection drifted before approval landed', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const intent = Object.freeze(Object.create(null));
    let resolveApproval = null as ((result: ApproveResult) => void) | null;
    const actions = makeStudioActions(() => new Promise<ApproveResult>((resolve) => { resolveApproval = resolve; }));

    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await startApprovalForEditorial(user);
    await user.click(screen.getByRole('button', { name: 'Back' }));

    const radioB = screen.getByRole('radio', { name: /Cinematic Atmosphere/ }) as HTMLInputElement;
    expect(radioB.disabled).toBe(true);
    // Simulate a change event that bypassed disabled (e.g. before disabled committed).
    radioB.disabled = false;
    fireEvent.click(radioB);
    expect((screen.getByRole('radio', { name: /Cinematic Atmosphere/ }) as HTMLInputElement).checked).toBe(true);

    if (!resolveApproval) throw new Error('Expected pending approval promise');
    await act(async () => {
      resolveApproval?.({ code: 'selected', session: {}, decision: {}, intent } as unknown as ApproveResult);
      await Promise.resolve();
    });

    expect((screen.getByRole('radio', { name: /Editorial Clarity/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('radio', { name: /Cinematic Atmosphere/ }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('status').textContent).toBe(
      'This exact local preview and its verification record are approved. Creating an editable document remains a separate action.',
    );
    for (const button of screen.getAllByRole('button', { name: 'Delivery' })) {
      expect(button.hasAttribute('disabled')).toBe(false);
    }
  });
});
