// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience } from './AskExperience';
import { ASK_COPY, ASK_CROP_FOLLOW_UPS } from './askCopy';
import { ASK_CROP_DRAFT_COPY } from './askCropDraftCopy';
import type { AskBeforeImage, AskExperienceProps, AskMessage, AskPhotoPorts } from './askPresentationTypes';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskOpenSurfaces(), preloadEngineDoorBody()]));

let workspace: HTMLDivElement;

function beforeImage(current = true): AskBeforeImage {
  return {
    image: { close: vi.fn() } as unknown as ImageBitmap,
    width: 1200,
    height: 1800,
    placement: { left: 20, top: 30, width: 600, height: 900 },
    isCurrent: () => current,
  };
}

function ports(overrides: Partial<AskPhotoPorts> = {}): AskPhotoPorts {
  return {
    audition: vi.fn(),
    endAudition: vi.fn(),
    auditioning: false,
    captureBefore: vi.fn(async () => beforeImage()),
    ...overrides,
  };
}

function props(view: CreativeAssignmentViewV1, overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  const messages: readonly AskMessage[] = [{ id: 'm1', role: 'user', text: 'crop it for Instagram', requestOrdinal: 1 }];
  return {
    view,
    draft: { text: '', context: null },
    onDraftChange: vi.fn(),
    onInput: vi.fn(),
    onKeep: vi.fn(),
    presentation: 'column',
    activeBody: 'conversation',
    onBodyChange: vi.fn(),
    onShowEditorPanels: vi.fn(),
    onRequestReview: vi.fn(),
    messages,
    photo: ports(),
    ...overrides,
  };
}

beforeEach(() => {
  // jsdom has no 2D canvas; AskBeforeLayer reads a null context and draws nothing, which is what these tests assume.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  act(() =>
    useEditorStore.setState({
      document: createBlankDocument(1200, 1800, 'Portrait'),
      viewport: { zoom: 0.5, panX: 20, panY: 30 },
      canvasSize: { width: 1000, height: 1000, dpr: 1 },
    }),
  );
});

afterEach(() => {
  cleanup();
  workspace.remove();
  vi.restoreAllMocks();
  act(() => useEditorStore.setState({ document: null }));
});

async function cropDraftView(): Promise<CreativeAssignmentViewV1> {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const source = { ...checked.source!, width: 1200, height: 1800 };
  const graph = {
    ...checked.currentDraft!.graph,
    operations: [
      {
        instanceId: 'crop-1',
        scope: { kind: 'whole-photo' as const },
        kind: 'crop' as const,
        leftPixels: 0,
        topPixels: 150,
        rightPixels: 0,
        bottomPixels: 150,
        aspectWidth: 4,
        aspectHeight: 5,
      },
    ],
  };
  return {
    ...checked,
    source,
    strength: null,
    reply: { kind: 'draft', text: '4:5 crop', parts: [{ quality: 'crop', direction: 'more' }] },
    currentDraft: { ...checked.currentDraft!, graph },
  };
}

describe('AskCropDraftOverlay and straighten draft controls', () => {
  it('offers Fit Whole Product beside a checked clipping crop and sends a preview request', async () => {
    const original = useEditorStore.getState().document;
    const history = useEditorStore.getState().history;
    const onInput = vi.fn(() => ({ code: 'accepted' as const }));
    render(<AskExperience {...props(await cropDraftView(), {
      onInput, photo: ports({ peekSquareCropChoice: () => 'fit-whole-product' }),
    })} />);
    expect(screen.getByText(ASK_CROP_DRAFT_COPY.clipsProduct)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ASK_CROP_DRAFT_COPY['fit-whole-product'] }));
    expect(onInput).toHaveBeenCalledWith(expect.objectContaining({ text: ASK_CROP_DRAFT_COPY['fit-whole-product'] }));
    expect(useEditorStore.getState().document).toBe(original);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('draws the dimmed outside shield and interactive crop frame over the photo,repositions on drag and Arrow keys, and hides while holding Before', async () => {
    const view = await cropDraftView();
    const onRepositionCrop = vi.fn(() => true);
    const onInput = vi.fn(() => ({ code: 'accepted' as const }));
    render(<AskExperience {...props(view, { onInput, photo: ports({ onRepositionCrop }) })} />);

    const overlay = workspace.querySelector<HTMLElement>('[data-ask-crop-overlay="true"]');
    expect(overlay).not.toBeNull();
    const shield = overlay!.querySelector('[data-ask-crop-shield="true"]');
    expect(shield?.getAttribute('fill-rule')).toBe('evenodd');

    const frame = overlay!.querySelector<HTMLButtonElement>('[data-ask-crop-frame="true"]')!;
    expect(frame.dataset.askCropX).toBe('0');
    expect(frame.dataset.askCropY).toBe('150');
    expect(frame.dataset.askCropW).toBe('1200');
    expect(frame.dataset.askCropH).toBe('1500');
    // Screen rect at zoom 0.5, pan (20, 30): left = 20 + 0, top = 30 + 75 = 105, width = 600, height = 750.
    expect(frame.style.left).toBe('20px');
    expect(frame.style.top).toBe('105px');
    expect(frame.style.width).toBe('600px');
    expect(frame.style.height).toBe('750px');

    // Drag down by 40 screen px -> +80 document px (y = 230, clamped inside [0, 300]).
    fireEvent(frame, new MouseEvent('pointerdown', { button: 0, clientX: 200, clientY: 200, bubbles: true }));
    fireEvent(frame, new MouseEvent('pointermove', { button: 0, clientX: 200, clientY: 240, bubbles: true }));
    expect(frame.dataset.askCropY).toBe('230');
    fireEvent(frame, new MouseEvent('pointerup', { button: 0, clientX: 200, clientY: 240, bubbles: true }));
    expect(onRepositionCrop).toHaveBeenCalledWith({ x: 0, y: 230 });
    // Document dimensions are untouched before Keep.
    expect(useEditorStore.getState().document?.height).toBe(1800);

    // Keyboard Shift+ArrowUp nudges by -50 px -> y = 180.
    fireEvent.keyDown(frame, { key: 'ArrowUp', shiftKey: true });
    expect(onRepositionCrop).toHaveBeenLastCalledWith({ x: 0, y: 180 });

    // Crop follow-ups offer A bit tighter, Wider, Make it landscape; Discard takes the draft back, so no Undo that.
    const followUps = document.querySelector('[data-ask-follow-ups="true"]')!;
    expect(within(followUps as HTMLElement).getAllByRole('button').map(b => b.textContent)).toEqual(
      ASK_CROP_FOLLOW_UPS.filter(c => c.id !== 'undo').map(c => c.label),
    );
    fireEvent.click(within(followUps as HTMLElement).getByRole('button', { name: 'A bit tighter' }));
    expect(onInput).toHaveBeenCalledWith(expect.objectContaining({ text: 'A bit tighter' }));

    // Showing Before hides the crop overlay so the uncropped photo is visible cleanly; the next click on Before ends it.
    const bar = workspace.querySelector<HTMLElement>('[data-ask-draft-bar="true"]')!;
    const hold = within(bar).getByRole('button', { name: ASK_COPY.before }) as HTMLButtonElement;
    await waitFor(() => expect(hold.getAttribute('aria-disabled')).toBeNull());
    fireEvent.pointerDown(hold, { button: 0, pointerId: 2 });
    expect(workspace.querySelector('[data-ask-crop-overlay="true"]')).toBeNull();
    fireEvent.pointerUp(hold, { button: 0, pointerId: 2 });
    fireEvent.pointerDown(hold, { button: 0, pointerId: 3 });
    fireEvent.pointerUp(hold, { button: 0, pointerId: 3 });
    expect(workspace.querySelector('[data-ask-crop-overlay="true"]')).not.toBeNull();
  });

  it('renders 0.25° straighten Less/More controls in the draft bar seat', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const view: CreativeAssignmentViewV1 = {
      ...checked,
      strength: null,
      reply: { kind: 'draft', text: 'Straightened, −1.75°', parts: [{ quality: 'straighten', direction: 'more' }] },
      currentDraft: {
        ...checked.currentDraft!,
        graph: {
          ...checked.currentDraft!.graph,
          operations: [
            {
              instanceId: 'straighten-1',
              scope: { kind: 'whole-photo' },
              kind: 'straighten',
              angleMillidegrees: -1750,
            },
          ],
        },
      },
    };
    const onInput = vi.fn(() => ({ code: 'accepted' as const }));
    render(<AskExperience {...props(view, { onInput })} />);

    const bar = workspace.querySelector<HTMLElement>('[data-ask-draft-bar="true"]')!;
    const nudge = within(bar).getByRole('group', { name: ASK_COPY.straightenAngle });
    expect(nudge.querySelector('[data-ask-straighten-value="true"]')?.textContent).toBe('−1.75°');

    fireEvent.click(within(nudge).getByRole('button', { name: ASK_COPY.straightenMore }));
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'More' }));

    fireEvent.click(within(nudge).getByRole('button', { name: ASK_COPY.straightenLess }));
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'Less' }));
  });

  it('shows the honest straighten refusal alongside the Straighten tool without auto-opening an engine', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const straightenCmd: PaletteCommand = {
      id: 'tool-options:crop:straighten',
      title: 'Straighten',
      group: 'Tools',
      enabled: true,
      run: vi.fn(),
    };
    const view: CreativeAssignmentViewV1 = {
      ...checked,
      currentDraft: null,
      displayedFrame: null,
      publicationReview: null,
      presentation: 'live-document',
      refusal: 'unsupported',
      reply: { kind: 'hint', reason: 'not-understood', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.noStraightenLine },
      brief: {
        version: 'creative-assignment-v1',
        assignmentId: checked.assignmentId,
        originalText: 'straighten it',
        intentRevision: 1,
        involvement: 'collaborate',
        context: null,
        clauses: [{ ...checked.brief!.clauses[0]!, wording: 'straighten it', support: 'guided', assessment: 'unserved' }],
      },
    };
    const onOpenEngine = vi.fn();
    render(
      <AskExperience
        {...props(view, {
          messages: [{ id: 'm1', role: 'user', text: 'straighten it', requestOrdinal: 1 }],
          editorCommands: [straightenCmd],
          getEditorCommands: () => [straightenCmd],
          onOpenEngine,
        })}
      />,
    );

    expect(screen.getAllByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.noStraightenLine).length).toBeGreaterThan(0);
    const toolButton = document.querySelector<HTMLButtonElement>('[data-ask-editor-command="tool-options:crop:straighten"]');
    expect(toolButton).not.toBeNull();
    expect(onOpenEngine).not.toHaveBeenCalled();
    fireEvent.click(toolButton!);
    expect(straightenCmd.run).toHaveBeenCalledOnce();
  });
});
