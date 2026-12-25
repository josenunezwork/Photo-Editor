// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { APP_NAME } from '@/lib/brand';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { CreativeStudioRoot, buildStudioBrandPolicy } from './CreativeStudioRoot';
import { studioExitCopy, studioStageCopy } from './creativeStudioCopy';
import type { CreativeStudioReviewPresentationV1 } from '@/automationRuntime/creativeStudioArtifactController';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useAgentCanvasGateway, type AgentCanvasGatewayCommands } from '@/ui/canvas/hooks/useAgentCanvasGateway';
import type { CreativeStudioCanvasPublicationResultV1 } from '@/ui/canvas/creativeStudio/creativeStudioCanvasPublication';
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

/** Installs stub Studio actions into the registry; without them `useCanvasActions()` stays null. */
function InstallActions({ actions }: { actions: StudioActions | null }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    if (actions) setActions(actions as CanvasActions);
  }, [actions, setActions]);
  return null;
}

function Harness({ actions = null, children }: { actions?: StudioActions | null; children: ReactNode }) {
  return (
    <CanvasActionsProvider>
      <InstallActions actions={actions} />
      <TooltipProvider>{children}</TooltipProvider>
    </CanvasActionsProvider>
  );
}

function GatewayStudioHarness({ actions }: { actions: StudioActions }) {
  const { setActions, publishActionsView } = useCanvasActionsRegistry();
  const [generation, setGeneration] = useState(1); const [busy, setBusy] = useState(false);
  useAgentCanvasGateway({
    activeDocumentTabId: 'tab-source', commands: actions as unknown as AgentCanvasGatewayCommands,
    creativeStudioRendererGeneration: generation, documentTabs: emptyDocumentTabs, documentTabsBusy: busy,
    register: setActions, publishView: publishActionsView, renderPrecision: 'uint8',
  });
  return <><button onClick={() => setBusy(value => !value)} type="button">Toggle Gateway Busy</button><button onClick={() => setGeneration(value => value + 1)} type="button">Restore Canvas Generation</button><CreativeStudioRoot active focusRequest={generation} onClose={vi.fn()} /></>;
}

/**
 * `studio/evidence.ts` hands the UI prototype-less dense arrays (a
 * prototype-pollution defence). A plain-array fixture hid a crash that took the
 * whole editor to its error boundary, so the fixture matches production exactly.
 */
function dense<T>(values: readonly T[]): readonly T[] {
  const copy = values.slice();
  Object.setPrototypeOf(copy, null);
  return Object.freeze(copy);
}

const candidateDigests = ['digest-editorial', 'digest-cinematic', 'digest-graphic'] as const;
const emptyDocumentTabs = Object.freeze([]);

function makeReview(): CreativeStudioReviewPresentationV1 {
  return {
    handle: {},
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

function makeStudioActions(review = makeReview(), creativeStudioRendererGeneration = 1) {
  const selectedIntent = Object.freeze(Object.create(null));
  return {
    creativeStudioRendererGeneration,
    createCreativeStudioReview: vi.fn(async () => ({ code: 'review-ready', review })),
    markCreativeStudioPreviewPresented: vi.fn(async () => true),
    markCreativeStudioEvidencePresented: vi.fn(async () => true),
    approveCreativeStudioReview: vi.fn(async () => ({ code: 'selected', session: {}, decision: {}, intent: selectedIntent })),
    publishCreativeStudioSelection: vi.fn(async () => ({ code: 'published', tabId: 'studio-tab', receipt: {}, session: {}, persistence: 'not-attempted', intentRetained: false })),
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
    expect(field.value).toBe(value);
  }
}

async function reachApprovedDelivery(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await fillBrief(user);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Generate Three Local Previews' }));
  const preview = await screen.findByRole('img', { name: 'Local candidate preview: Editorial Clarity' });
  fireEvent.load(preview);
  await user.click(screen.getByRole('radio', { name: /Editorial Clarity/ }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Show Verification Details' }));
  await user.click(screen.getByRole('button', { name: 'Approve Exact Direction' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Exact Direction Approved' })).toBeTruthy());
  await user.click(screen.getByRole('button', { name: 'Continue' }));
}

function stubReferenceImageDecoding(): void {
  vi.stubGlobal('Image', class {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 640;
    naturalHeight = 480;
    set src(value: string) {
      queueMicrotask(() => (value.includes('decode') ? this.onerror?.() : this.onload?.()));
    }
  });
}

/** Distinct trailing bytes keep each reference's digest unique; identical bytes are rejected as duplicates. */
const webpFile = (name: string, tail = name.charCodeAt(0)) =>
  new File([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80, tail])], name, { type: 'image/webp' });

function referenceInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('Expected reference file input');
  return input;
}

describe('CreativeStudioRoot', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('keeps the local draft when hidden and reopened', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const view = render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    const brief = screen.getByPlaceholderText('Describe the audience, feeling, and non-negotiables') as HTMLTextAreaElement;
    brief.focus();
    await user.paste('quiet confidence');
    expect(brief.value).toBe('quiet confidence');
    view.rerender(<Harness><CreativeStudioRoot active={false} focusRequest={1} onClose={vi.fn()} /></Harness>);
    view.rerender(<Harness><CreativeStudioRoot active focusRequest={2} onClose={vi.fn()} /></Harness>);
    expect(screen.getByDisplayValue('quiet confidence')).toBeTruthy();
  });

  it('tells the operator that only a new canvas generation can recover uncertain preview cleanup', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    actions.createCreativeStudioReview = vi.fn(async () => ({ code: 'studio-render-recovery-required' })) as never;
    const view = render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await fillBrief(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Generate Three Local Previews' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(`Creative Studio could not verify temporary preview cleanup. No document changes were made. Wait for a new canvas generation or reload ${APP_NAME} before generating previews again.`));
    const blocked = screen.getByRole('button', { name: 'Generate Three Local Previews' });
    expect(blocked.hasAttribute('disabled')).toBe(true);
    await user.click(blocked);
    expect(actions.createCreativeStudioReview).toHaveBeenCalledOnce();

    const unrelatedActions = makeStudioActions(makeReview(), 1);
    view.rerender(<Harness actions={unrelatedActions}><CreativeStudioRoot active focusRequest={2} onClose={vi.fn()} /></Harness>);
    expect(screen.getByRole('button', { name: 'Generate Three Local Previews' }).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Generate Three Local Previews' }));
    expect(unrelatedActions.createCreativeStudioReview).not.toHaveBeenCalled();

    const freshActions = makeStudioActions(makeReview(), 2);
    view.rerender(<Harness actions={freshActions}><CreativeStudioRoot active focusRequest={3} onClose={vi.fn()} /></Harness>);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Generate Three Local Previews' }).hasAttribute('disabled')).toBe(false));
    expect(screen.getByRole('button', { name: 'Generate Three Local Previews' }).hasAttribute('disabled')).toBe(false);
  });

  it('keeps recovery blocked across real gateway busy republishing and unlocks only its renderer generation', async () => {
    const user = userEvent.setup({ applyAccept: false }); const actions = makeStudioActions();
    actions.createCreativeStudioReview = vi.fn(async () => ({ code: 'studio-render-recovery-required' })) as never;
    render(<CanvasActionsProvider><TooltipProvider><GatewayStudioHarness actions={actions} /></TooltipProvider></CanvasActionsProvider>);
    await fillBrief(user); await user.click(screen.getByRole('button', { name: 'Continue' })); await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Generate Three Local Previews' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Generate Three Local Previews' }).hasAttribute('disabled')).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Toggle Gateway Busy' }));
    expect(screen.getByRole('button', { name: 'Generate Three Local Previews' }).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Restore Canvas Generation' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Generate Three Local Previews' }).hasAttribute('disabled')).toBe(false));
  });

  it('does not block a restored generation when an older generation reports recovery-required after its await', async () => {
    const user = userEvent.setup({ applyAccept: false }); const actions = makeStudioActions();
    let finish: ((result: { code: 'studio-render-recovery-required' }) => void) | null = null;
    actions.createCreativeStudioReview = vi.fn(() => new Promise((resolve) => { finish = resolve; })) as never;
    render(<CanvasActionsProvider><TooltipProvider><GatewayStudioHarness actions={actions} /></TooltipProvider></CanvasActionsProvider>);
    await fillBrief(user); await user.click(screen.getByRole('button', { name: 'Continue' })); await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Generate Three Local Previews' }));
    await waitFor(() => expect(actions.createCreativeStudioReview).toHaveBeenCalledOnce());
    await user.click(screen.getByRole('button', { name: 'Restore Canvas Generation' }));
    if (!finish) throw new Error('Expected the old-generation request to be pending');
    await act(async () => { finish?.({ code: 'studio-render-recovery-required' }); await Promise.resolve(); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Generate Three Local Previews' }).hasAttribute('disabled')).toBe(false));
  });

  it('exposes required Brief fields and moves focus to each newly selected stage', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    for (const placeholder of [
      'Describe the audience, feeling, and non-negotiables',
      'Who should this reach?',
      'What should be created?',
      'Exact supporting copy for the design',
    ]) {
      const field = screen.getByPlaceholderText(placeholder);
      expect(field.getAttribute('aria-required')).toBe('true');
      expect(field.hasAttribute('required')).toBe(true);
    }
    expect(screen.getByRole('button', { name: 'Continue' }).getAttribute('aria-describedby')).toBe('creative-studio-brief-requirements');
    for (const button of screen.getAllByRole('button', { name: 'Directions' })) expect(button.hasAttribute('disabled')).toBe(true);

    await fillBrief(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    const heading = screen.getByRole('heading', { name: 'References' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    for (const button of screen.getAllByRole('button', { name: 'Directions' })) expect(button.hasAttribute('disabled')).toBe(false);
  });

  it('names the brand draft, not the four complete fields, when the brand draft is what blocks Continue', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await fillBrief(user);
    expect(screen.getByRole('button', { name: 'Continue' }).hasAttribute('disabled')).toBe(false);
    expect(screen.getByRole('button', { name: 'Continue' }).hasAttribute('aria-describedby')).toBe(false);

    const brandColors = screen.getByPlaceholderText('#1a2b3c, #f0f0f2');
    brandColors.focus();
    await user.paste('#1a2b3c');

    const blocked = screen.getByRole('button', { name: 'Continue' });
    expect(blocked.hasAttribute('disabled')).toBe(true);
    expect(blocked.getAttribute('aria-describedby')).toBe('creative-studio-brand-error');
    const reason = document.getElementById('creative-studio-brand-error');
    expect(reason?.textContent).toBe(buildStudioBrandPolicy('#1a2b3c', '').error);
    for (const button of screen.getAllByRole('button', { name: 'Directions' })) {
      expect(button.hasAttribute('disabled')).toBe(true);
      expect(button.getAttribute('aria-describedby')).toBe('creative-studio-brand-error');
    }
    // The state hue belongs on the frame, never on the sentence.
    expect(reason?.className).toContain('border-warn-border');
    expect(reason?.className).not.toContain('text-danger');
  });

  it('keeps the four-field requirement as the reason while the required fields are what is missing', async () => {
    render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);

    expect(screen.getByRole('button', { name: 'Continue' }).getAttribute('aria-describedby')).toBe('creative-studio-brief-requirements');
    for (const button of screen.getAllByRole('button', { name: 'Directions' })) {
      expect(button.hasAttribute('disabled')).toBe(true);
      expect(button.getAttribute('aria-describedby')).toBe('creative-studio-brief-requirements');
    }
    expect(document.getElementById('creative-studio-brand-error')).toBeNull();
  });

  /*
   * R6-H item 9. `briefBlockerDescriptionId` used to return undefined the
   * moment the user left Brief, because both blocker paragraphs were rendered
   * by the Brief body. One click on the always-enabled References rail button
   * therefore left three greyed rail items — Directions, Review & Approve,
   * Delivery — describing nothing at all. The paragraphs are now hoisted into
   * the always-rendered shell, so the id resolves from every stage.
   *
   * Resolution is asserted through `document.getElementById`, never on the
   * attribute string alone: naming an id that is not in the document is the
   * defect, not the fix.
   */
  it('describes the later-stage rail refusals from the References stage too', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await user.click(screen.getAllByRole('button', { name: 'References' })[0] as HTMLElement);
    expect(screen.getByRole('heading', { name: 'References' })).toBeTruthy();

    for (const label of ['Directions', 'Review & Approve', 'Delivery']) {
      for (const button of screen.getAllByRole('button', { name: label })) {
        expect(button.hasAttribute('disabled'), label).toBe(true);
        const id = button.getAttribute('aria-describedby');
        expect(id, `${label} refused with no reason`).not.toBeNull();
        expect(document.getElementById(id!)?.textContent).toBe(
          studioStageCopy.completeBrief,
        );
      }
    }
  });

  it('names the brand draft from the References stage when that is what blocks the rail', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await fillBrief(user);
    const brandColors = screen.getByPlaceholderText('#1a2b3c, #f0f0f2');
    brandColors.focus();
    await user.paste('#1a2b3c');
    // References stays enabled by design; it is deliberately not a later stage.
    await user.click(screen.getAllByRole('button', { name: 'References' })[0] as HTMLElement);
    expect(screen.getByRole('heading', { name: 'References' })).toBeTruthy();

    for (const button of screen.getAllByRole('button', { name: 'Directions' })) {
      const id = button.getAttribute('aria-describedby');
      expect(id).toBe('creative-studio-brand-error');
      expect(document.getElementById(id!)?.textContent).toBe(
        buildStudioBrandPolicy('#1a2b3c', '').error,
      );
    }
  });

  /*
   * R6-H item 8. `canContinue` gated the References stage on
   * `!referenceAdmissionPending` alone, never on `briefReady`, while the
   * References rail button is deliberately always enabled. From a cold Studio
   * the user could therefore click References, press Continue, and land on
   * Directions — the stage the rail simultaneously rendered disabled, whose
   * Generate button is disabled by `!briefReady` with nothing to read. The
   * contradiction is resolved by tightening Continue, never by enabling
   * Directions.
   */
  it('refuses Continue on References for the same reason the rail refuses, and names it', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await user.click(screen.getAllByRole('button', { name: 'References' })[0] as HTMLElement);

    const blocked = screen.getByRole('button', { name: 'Continue' });
    expect(blocked.hasAttribute('disabled')).toBe(true);
    const id = blocked.getAttribute('aria-describedby');
    expect(document.getElementById(id!)?.textContent).toBe(
      studioStageCopy.completeBrief,
    );

    // Back to Brief to supply what was missing, then forward again.
    await user.click(screen.getAllByRole('button', { name: 'Brief' })[0] as HTMLElement);
    await fillBrief(user);
    await user.click(screen.getAllByRole('button', { name: 'References' })[0] as HTMLElement);
    const ready = screen.getByRole('button', { name: 'Continue' });
    expect(ready.hasAttribute('disabled')).toBe(false);
    expect(ready.hasAttribute('aria-describedby')).toBe(false);
    await user.click(ready);
    expect(screen.getByRole('heading', { name: 'Directions' })).toBeTruthy();
  });

  it('carries a brief through generated previews to one explicitly approved exact direction', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    const onPublished = vi.fn();
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} onPublished={onPublished} /></Harness>);
    await fillBrief(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('heading', { name: 'References' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await user.click(screen.getByRole('button', { name: 'Generate Three Local Previews' }));
    const preview = await screen.findByRole('img', { name: 'Local candidate preview: Cinematic Atmosphere' });
    expect(actions.createCreativeStudioReview).toHaveBeenCalledOnce();

    fireEvent.load(preview);
    await waitFor(() => expect(actions.markCreativeStudioPreviewPresented).toHaveBeenCalled());
    await user.click(screen.getByRole('radio', { name: /Cinematic Atmosphere/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByRole('heading', { name: 'Review & Approve' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show Verification Details' }));
    await waitFor(() => expect(actions.markCreativeStudioEvidencePresented).toHaveBeenCalled());
    expect(screen.getByRole('region', { name: 'Verification Details' }).textContent).toContain('revision-7');
    expect(screen.getByRole('region', { name: 'Verification Details' }).textContent).toContain('Safe AreaWarning');
    await user.click(screen.getByRole('button', { name: 'Hide Verification Details' }));
    expect(screen.queryByRole('region', { name: 'Verification Details' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show Verification Details' }));
    expect(actions.markCreativeStudioEvidencePresented).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Approve Exact Direction' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Exact Direction Approved' })).toBeTruthy());
    expect(actions.approveCreativeStudioReview).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText(/one new local, unsaved editable tab/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Draft This Direction as an Agent Run Goal' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Create Editable Document' }));
    await waitFor(() => expect(actions.publishCreativeStudioSelection).toHaveBeenCalledOnce());
    expect(onPublished).toHaveBeenCalledOnce();
    expect(actions.showToast).toHaveBeenCalledWith('Opened as a new photo. It is not saved yet.', 'success');
  });

  it('keeps publication unavailable before approval', async () => {
    const user = userEvent.setup();
    render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await fillBrief(user);
    for (const button of screen.getAllByRole('button', { name: 'Delivery' })) {
      expect(button.hasAttribute('disabled')).toBe(true);
      expect(document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
        studioStageCopy.generatePreviews,
      );
    }
    expect(screen.queryByRole('button', { name: 'Draft This Direction as an Agent Run Goal' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create Editable Document' })).toBeNull();
  });

  it('admits one Create gesture while publication is pending and keeps a focused Cancel action', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    let finish: ((value: CreativeStudioCanvasPublicationResultV1) => void) | null = null;
    actions.publishCreativeStudioSelection = vi.fn(() => new Promise<CreativeStudioCanvasPublicationResultV1>((resolve) => { finish = resolve; })) as never;
    const onClose = vi.fn();
    const onPublished = vi.fn();
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={onClose} onPublished={onPublished} /></Harness>);
    await reachApprovedDelivery(user);

    const create = screen.getByRole('button', { name: 'Create Editable Document' });
    fireEvent.click(create);
    fireEvent.click(create);
    await waitFor(() => expect(actions.publishCreativeStudioSelection).toHaveBeenCalledOnce());
    expect(screen.getByRole('button', { name: 'Creating Editable Document…' }).hasAttribute('disabled')).toBe(true);
    const cancel = screen.getByRole('button', { name: 'Cancel Waiting' });
    expect(cancel.hasAttribute('disabled')).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    /*
      R6-H item 10 extended these names with what pressing them would spend, so
      the query matches the stable prefix rather than the whole string. The
      guard is unchanged in substance: both close controls must still be
      present and both must still be disabled while a publication is in
      flight.
    */
    const closeControls = screen.getAllByRole('button', { name: /^Close Creative Studio/ });
    expect(closeControls).toHaveLength(2);
    for (const close of closeControls) expect(close.hasAttribute('disabled')).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    if (!finish) throw new Error('Expected pending publication');
    act(() => finish?.({ code: 'published', tabId: 'studio-tab', receipt: {}, session: {}, persistence: 'not-attempted', intentRetained: false } as never));
    await waitFor(() => expect(onPublished).toHaveBeenCalledOnce());
  });

  it('preserves approval only for a pre-consumption capacity failure', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    const onPause = vi.fn();
    actions.publishCreativeStudioSelection = vi.fn(async () => ({ code: 'tab-capacity-exceeded', intentRetained: true })) as never;
    const onClose = vi.fn();
    const view = render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={onClose} onPause={onPause} /></Harness>);
    await reachApprovedDelivery(user);

    await user.click(screen.getByRole('button', { name: 'Create Editable Document' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Close an inactive document tab without switching'));
    const retryCreate = screen.getByRole('button', { name: 'Create Editable Document' });
    expect(retryCreate.hasAttribute('disabled')).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(retryCreate));
    expect(screen.getByText(/This exact local direction is approved/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back to Canvas, Keep Approval' }));
    expect(onPause).toHaveBeenCalledOnce();
    view.rerender(<Harness actions={actions}><CreativeStudioRoot active={false} focusRequest={1} onClose={onClose} onPause={onPause} /></Harness>);
    view.rerender(<Harness actions={actions}><CreativeStudioRoot active focusRequest={2} onClose={onClose} onPause={onPause} /></Harness>);
    expect(screen.getByRole('button', { name: 'Create Editable Document' }).hasAttribute('disabled')).toBe(false);
    expect(actions.releaseCreativeStudioReview).not.toHaveBeenCalled();
  });

  it('cancels a queued publication without consuming the exact approval', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    actions.publishCreativeStudioSelection = vi.fn((_intent, options) => new Promise<CreativeStudioCanvasPublicationResultV1>((resolve) => {
      options?.signal?.addEventListener('abort', () => resolve({ code: 'cancelled', intentRetained: true }), { once: true });
    })) as never;
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await reachApprovedDelivery(user);

    await user.click(screen.getByRole('button', { name: 'Create Editable Document' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel Waiting' }));

    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('canceled before it started'));
    const retryCreate = screen.getByRole('button', { name: 'Create Editable Document' });
    expect(retryCreate.hasAttribute('disabled')).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(retryCreate));
    expect(screen.getByRole('button', { name: 'Back to Canvas, Keep Approval' })).toBeTruthy();
    expect(actions.releaseCreativeStudioReview).not.toHaveBeenCalled();
  });

  it('retires a consumed approval after source drift and requires fresh previews', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    actions.publishCreativeStudioSelection = vi.fn(async () => ({ code: 'source-stale', intentRetained: false })) as never;
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await reachApprovedDelivery(user);

    await user.click(screen.getByRole('button', { name: 'Create Editable Document' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Generate and approve fresh'));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('status')));
    expect(screen.getByRole('button', { name: 'Create Editable Document' }).hasAttribute('disabled')).toBe(true);
    expect(actions.releaseCreativeStudioReview).toHaveBeenCalledOnce();
  });

  it('retires an approved review once the brief changes underneath it', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await fillBrief(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Generate Three Local Previews' }));
    await screen.findByRole('img', { name: 'Local candidate preview: Editorial Clarity' });

    await user.click(screen.getAllByRole('button', { name: 'Brief' })[0]);
    const deliverable = screen.getByPlaceholderText('What should be created?') as HTMLInputElement;
    deliverable.focus();
    await user.paste(' revised');
    expect(deliverable.value).toBe('Launch poster revised');
    for (const button of screen.getAllByRole('button', { name: 'Review & Approve' })) {
      expect(button.hasAttribute('disabled')).toBe(true);
      expect(document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
        studioStageCopy.generatePreviews,
      );
    }
    await waitFor(() => expect(actions.releaseCreativeStudioReview).toHaveBeenCalled());
    for (const navigation of screen.getAllByRole('navigation', { name: 'Creative Studio stages' })) {
      expect(navigation.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
    }
  });

  it('retires an approved Brand A review when the Brief changes to Brand B', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await fillBrief(user);
    const brandColors = screen.getByPlaceholderText('#1a2b3c, #f0f0f2');
    await user.type(brandColors, '#1a2b3c, #f0f0f2');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Generate Three Local Previews' }));
    const preview = await screen.findByRole('img', { name: 'Local candidate preview: Editorial Clarity' });
    fireEvent.load(preview);
    await user.click(screen.getByRole('radio', { name: /Editorial Clarity/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Show Verification Details' }));
    await user.click(screen.getByRole('button', { name: 'Approve Exact Direction' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Exact Direction Approved' })).toBeTruthy());
    await user.click(screen.getAllByRole('button', { name: 'Brief' })[0]);
    const replacement = screen.getByPlaceholderText('#1a2b3c, #f0f0f2');
    await user.clear(replacement);
    await user.type(replacement, '#334455, #f5f5f5');
    await waitFor(() => expect(actions.releaseCreativeStudioReview).toHaveBeenCalledOnce());
    for (const button of screen.getAllByRole('button', { name: 'Delivery' })) expect(button.hasAttribute('disabled')).toBe(true);
  });

  it('shows a local image preview in the reference list and review dialog', async () => {
    const createObjectURL = vi.fn(() => 'blob:reference-preview');
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    stubReferenceImageDecoding();
    const user = userEvent.setup();
    render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await user.click(screen.getAllByRole('button', { name: 'References' })[0]);
    await user.upload(referenceInput(), webpFile('mood.webp'));
    expect((await screen.findByRole('img', { name: 'Reference preview: mood.webp' })).getAttribute('src')).toBe('blob:reference-preview');
    await user.click(screen.getByRole('button', { name: 'Review mood.webp' }));
    expect(await screen.findByRole('dialog', { name: 'Review Reference' })).toBeTruthy();
    expect(createObjectURL).toHaveBeenCalledOnce();
  });

  it('focuses Done and restores the exact Review opener after one Escape or Done', async () => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:focus-reference') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    stubReferenceImageDecoding();
    const user = userEvent.setup();
    render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await user.click(screen.getAllByRole('button', { name: 'References' })[0]);
    await user.upload(referenceInput(), webpFile('focus.webp'));
    const review = await screen.findByRole('button', { name: 'Review focus.webp' });
    await user.click(review);
    const done = await screen.findByRole('button', { name: 'Done' });
    await waitFor(() => expect(document.activeElement).toBe(done));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(review));
    expect(screen.queryByRole('dialog', { name: 'Review Reference' })).toBeNull();
    expect(screen.getByLabelText('Creative Studio')).toBeTruthy();
    await user.click(review);
    await user.click(await screen.findByRole('button', { name: 'Done' }));
    await waitFor(() => expect(document.activeElement).toBe(review));
  });

  it.each([{ mobile: false, name: 'desktop' }, { mobile: true, name: 'narrow' }])('contains forward and backward Tab traversal in the $name Studio layout', ({ mobile }) => {
    const nativeGetClientRects = HTMLElement.prototype.getClientRects;
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function getClientRects(this: HTMLElement): DOMRectList {
      const classes = typeof this.className === 'string' ? this.className : '';
      const hidden = mobile ? classes.includes('sm:flex') : classes.includes('sm:hidden');
      return hidden ? [] as unknown as DOMRectList : [{ width: 1, height: 1 }] as unknown as DOMRectList;
    });
    const { container } = render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    const root = container.querySelector<HTMLElement>('[data-creative-studio-root]');
    if (!root) throw new Error('Expected Studio root');
    const visible = Array.from(root.querySelectorAll<HTMLElement>('button, textarea, input')).filter((element) => element.getClientRects().length > 0 && !element.hasAttribute('disabled'));
    const first = visible[0]; const last = visible[visible.length - 1];
    if (!first || !last) throw new Error('Expected visible Studio controls');
    last.focus(); fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    first.focus(); fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
    expect(root.contains(document.activeElement)).toBe(true);
    HTMLElement.prototype.getClientRects = nativeGetClientRects;
  });

  it('keeps spoofed, unsupported, and decode-failed files out of the local reference board', async () => {
    const createObjectURL = vi.fn((file: File) => `blob:${file.name}`);
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    stubReferenceImageDecoding();
    const user = userEvent.setup({ applyAccept: false });
    render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await user.click(screen.getAllByRole('button', { name: 'References' })[0]);
    await user.upload(referenceInput(), [
      new File([new Uint8Array([255, 216, 255])], 'spoofed.png', { type: 'image/png' }),
      new File([new Uint8Array([71, 73, 70])], 'unsupported.gif', { type: 'image/gif' }),
      new File([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80])], 'decode.webp', { type: 'image/webp' }),
    ]);
    await screen.findByText(/“spoofed.png” was not added because its file signature/);
    expect(screen.getByText(/“unsupported.gif” was not added because only PNG/)).toBeTruthy();
    expect(screen.getByText(/“decode.webp” was not added because the browser could not decode/)).toBeTruthy();
    expect(screen.queryByRole('img', { name: /spoofed|unsupported|decode/ })).toBeNull();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:decode.webp');
  });

  it('rejects a byte-identical reference by digest and revokes its unused URL', async () => {
    const createObjectURL = vi.fn((file: File) => `blob:${file.name}`);
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    stubReferenceImageDecoding();
    const user = userEvent.setup();
    render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await user.click(screen.getAllByRole('button', { name: 'References' })[0]);
    await user.upload(referenceInput(), [webpFile('original.webp', 7), webpFile('copy.webp', 7)]);
    await screen.findByText(/“copy.webp” was not added because the same local image is already referenced/);
    expect(screen.getByRole('img', { name: 'Reference preview: original.webp' })).toBeTruthy();
    expect(screen.queryByRole('img', { name: 'Reference preview: copy.webp' })).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:copy.webp');
    expect(revokeObjectURL).not.toHaveBeenCalledWith('blob:original.webp');
  });

  it('serializes overlapping reference admissions before applying count, digest, and byte limits', async () => {
    const createObjectURL = vi.fn((file: File) => `blob:${file.name}`);
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    stubReferenceImageDecoding();
    const user = userEvent.setup({ applyAccept: false });
    render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await fillBrief(user);
    await user.click(screen.getAllByRole('button', { name: 'References' })[0]);
    const input = referenceInput();
    const bytes = new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80, 1]);
    const slow = new File([bytes], 'first.webp', { type: 'image/webp' });
    let resolveRead: ((value: ArrayBuffer) => void) | null = null;
    Object.defineProperty(slow, 'arrayBuffer', { configurable: true, value: () => new Promise<ArrayBuffer>((resolve) => { resolveRead = resolve; }) });
    act(() => {
      Object.defineProperty(input, 'files', { configurable: true, value: [slow] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
      Object.defineProperty(input, 'files', { configurable: true, value: [webpFile('second.webp', 2)] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' }).hasAttribute('disabled')).toBe(true));
    expect(screen.getByText('Wait for local reference verification to finish before continuing.')).toBeTruthy();
    for (const button of screen.getAllByRole('button', { name: 'Directions' })) expect(button.hasAttribute('disabled')).toBe(true);
    if (!resolveRead) throw new Error('Expected the slow reference read to begin');
    await act(async () => { resolveRead?.(bytes.slice().buffer as ArrayBuffer); await Promise.resolve(); });
    expect(await screen.findByRole('img', { name: 'Reference preview: first.webp' })).toBeTruthy();
    expect(screen.queryByRole('img', { name: 'Reference preview: second.webp' })).toBeNull();
    expect(screen.getByText(/“second.webp” was not checked because another local reference selection/)).toBeTruthy();
    expect(createObjectURL).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' }).hasAttribute('disabled')).toBe(false));
    for (const button of screen.getAllByRole('button', { name: 'Directions' })) expect(button.hasAttribute('disabled')).toBe(false);
  });

  /*
   * R6-H item 9, the sharper half. The admission status paragraph lives inside
   * the References child, which unmounts the moment the user presses Back —
   * and Back is enabled during admission. Continue and both rail loops pointed
   * at `creative-studio-reference-admission-status` with no stage guard, so
   * pressing Back left three controls naming an id that was no longer in the
   * document. A dangling reference is worse than the silence it replaced: it
   * also suppressed the Brief's own four-field sentence.
   */
  it('leaves no control naming the admission status once that paragraph is gone', async () => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn((file: File) => `blob:${file.name}`) });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    stubReferenceImageDecoding();
    const user = userEvent.setup({ applyAccept: false });
    render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await user.click(screen.getAllByRole('button', { name: 'References' })[0] as HTMLElement);

    const input = referenceInput();
    const bytes = new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80, 1]);
    const slow = new File([bytes], 'slow.webp', { type: 'image/webp' });
    let resolveRead: ((value: ArrayBuffer) => void) | null = null;
    Object.defineProperty(slow, 'arrayBuffer', { configurable: true, value: () => new Promise<ArrayBuffer>((resolve) => { resolveRead = resolve; }) });
    act(() => {
      Object.defineProperty(input, 'files', { configurable: true, value: [slow] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitFor(() => expect(document.getElementById('creative-studio-reference-admission-status')).not.toBeNull());

    // Back is enabled during admission, and it takes the paragraph with it.
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Brief' })).toBeTruthy();
    expect(document.getElementById('creative-studio-reference-admission-status')).toBeNull();

    const referencing = [...document.querySelectorAll('[aria-describedby]')];
    expect(referencing.length).toBeGreaterThan(0);
    for (const node of referencing) {
      for (const id of (node.getAttribute('aria-describedby') ?? '').split(' ')) {
        expect(document.getElementById(id), `dangling aria-describedby: ${id}`).not.toBeNull();
      }
    }
    if (!resolveRead) throw new Error('Expected the slow reference read to begin');
    await act(async () => { resolveRead?.(bytes.slice().buffer as ArrayBuffer); await Promise.resolve(); });
  });

  it('keeps preview work until an explicit discard decision, then releases its handle exactly once', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const actions = makeStudioActions();
    const onClose = vi.fn();
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={onClose} /></Harness>);
    await fillBrief(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Generate Three Local Previews' }));
    await screen.findByRole('img', { name: 'Local candidate preview: Editorial Clarity' });
    await user.click(screen.getAllByRole('button', { name: 'Close Creative Studio' })[0]);
    expect(await screen.findByRole('dialog', { name: studioExitCopy.title })).toBeTruthy();
    expect(actions.releaseCreativeStudioReview).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: studioExitCopy.keepReviewing }));
    expect(screen.queryByRole('dialog', { name: studioExitCopy.title })).toBeNull();
    expect(screen.getByRole('img', { name: 'Local candidate preview: Editorial Clarity' })).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: 'Close Creative Studio' })[0]);
    await user.click(screen.getByRole('button', { name: studioExitCopy.discardPreviews }));
    expect(onClose).toHaveBeenCalledOnce();
    await waitFor(() => expect(actions.releaseCreativeStudioReview).toHaveBeenCalledOnce());
  });

  it('closes a brief-only Studio immediately and retains the local brief on reopen', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const onClose = vi.fn();
    const view = render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={onClose} /></Harness>);
    const brief = screen.getByPlaceholderText('Describe the audience, feeling, and non-negotiables');
    await user.type(brief, 'quiet confidence');
    await user.click(screen.getAllByRole('button', { name: 'Close Creative Studio' })[0]);
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog', { name: studioExitCopy.title })).toBeNull();
    view.rerender(<Harness><CreativeStudioRoot active={false} focusRequest={1} onClose={onClose} /></Harness>);
    view.rerender(<Harness><CreativeStudioRoot active focusRequest={2} onClose={onClose} /></Harness>);
    expect(screen.getByDisplayValue('quiet confidence')).toBeTruthy();
  });

  it('revokes removed URLs immediately and surviving URLs only when the workspace unmounts', async () => {
    const createObjectURL = vi.fn((file: File) => `blob:${file.name}`);
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    stubReferenceImageDecoding();
    const user = userEvent.setup();
    const view = render(<Harness><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await user.click(screen.getAllByRole('button', { name: 'References' })[0]);
    await user.upload(referenceInput(), [webpFile('first.webp'), webpFile('second.webp')]);
    await screen.findByRole('img', { name: 'Reference preview: first.webp' });
    await user.click(screen.getByRole('button', { name: 'Remove first.webp' }));
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:first.webp'));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Review second.webp' })));
    expect(revokeObjectURL).not.toHaveBeenCalledWith('blob:second.webp');
    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:second.webp');
  });

  it('changes a reference role through the kit Select and passes the chosen role to preview generation', async () => {
    const createObjectURL = vi.fn((file: File) => `blob:${file.name}`);
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    stubReferenceImageDecoding();
    const actions = makeStudioActions();
    const user = userEvent.setup();
    render(<Harness actions={actions}><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></Harness>);
    await fillBrief(user);
    await user.click(screen.getAllByRole('button', { name: 'References' })[0]);
    await user.upload(referenceInput(), [webpFile('first.webp')]);
    await screen.findByRole('img', { name: 'Reference preview: first.webp' });
    const roleSelect = screen.getByRole('combobox', { name: 'Role for first.webp' });
    expect(roleSelect.textContent).toContain('Mood');
    chooseSelectOption(roleSelect, 'Palette');
    expect(roleSelect.textContent).toContain('Palette');
    await user.click(screen.getAllByRole('button', { name: 'Directions' })[0]);
    await user.click(screen.getByRole('button', { name: 'Generate Three Local Previews' }));
    await waitFor(() => expect(actions.createCreativeStudioReview).toHaveBeenCalledOnce());
    const call = (actions.createCreativeStudioReview as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(call?.references?.references?.[0]?.role).toBe('palette');
  });
});

/**
 * The Brief's brand fields.
 *
 * `brandPolicy` was hard-coded `null` here, so no operator could express a brand
 * and every candidate resolved through the shipped system fallback. These tests
 * hold the two rules that make the new fields refuse rather than repair, and
 * one that matters more than either: whatever this builds must be something the
 * shipped parser actually admits.
 */
describe('Brief brand policy', () => {
  it('is absent when the operator asked for nothing', () => {
    expect(buildStudioBrandPolicy('', '')).toEqual({ policy: null, error: null });
    expect(buildStudioBrandPolicy('   ', '  ')).toEqual({ policy: null, error: null });
  });

  it('builds a policy the shipped parser admits', async () => {
    const { policy, error } = buildStudioBrandPolicy('#1A2B3C, #F0F0F2', 'Sofia Pro, sans-serif');
    expect(error).toBeNull();
    // Hex is normalised to the lowercase the grammar requires.
    expect(policy?.allowedColors).toEqual(['#1a2b3c', '#f0f0f2']);
    expect(policy?.allowedFontFamilies).toEqual(['Sofia Pro, sans-serif']);
    // The real gate: the controller parses this, so an unparseable draft would
    // fail at generation time instead of here.
    const { parseBrandPolicyV1 } = await import('@/lib/automation/studio/contracts');
    expect(parseBrandPolicyV1(policy)).not.toBeNull();
  });

  it('reports a malformed color instead of dropping it', () => {
    const { policy, error } = buildStudioBrandPolicy('#1a2b3c, #12345, rebeccapurple', '');
    expect(policy).toBeNull();
    // Named, so the operator can see which one it means.
    expect(error).toContain('#12345');
    expect(error).toContain('rebeccapurple');
  });

  it('refuses a brand the layouts could not resolve', () => {
    // The V1 grammar reads brand-primary and brand-secondary positionally, so a
    // one-color brand leaves the second slot unresolvable and preparation dies.
    expect(buildStudioBrandPolicy('#1a2b3c', '').error).toContain('at least two colors');
    // A font on its own has the same problem.
    expect(buildStudioBrandPolicy('', 'Sofia Pro').error).toContain('at least two colors');
  });

  it('refuses more colors than the grammar carries', () => {
    const nine = Array.from({ length: 9 }, (_value, index) => `#0000${index}${index}`).join(', ');
    expect(buildStudioBrandPolicy(nine, '').error).toContain('at most eight');
  });

  it('allows colors with no font, because the font check is optional', async () => {
    const { policy, error } = buildStudioBrandPolicy('#1a2b3c, #f0f0f2', '');
    expect(error).toBeNull();
    expect(policy?.allowedFontFamilies).toEqual([]);
    const { parseBrandPolicyV1 } = await import('@/lib/automation/studio/contracts');
    expect(parseBrandPolicyV1(policy)).not.toBeNull();
  });
});
