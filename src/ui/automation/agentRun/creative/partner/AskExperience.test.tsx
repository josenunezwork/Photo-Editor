import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { addLayer, createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { describeImageEngineFallback } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { ASK_SET_REVIEW_COPY } from './askSetCopy';
import { PROJECT_METHODS_LAUNCH } from '@/ui/projects/projectMethodsRequest';
import { GENERAL_IMAGE_CANDIDATE_COPY } from '@/ui/automation/agentRun/generalImage/generalImageCandidateCopy';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { creativeAssignmentRefusalExamplesV1 } from '@/lib/automation/agent/creativePartner/workingExamples';
import { SUBJECT_BACKGROUND_REFUSAL_COPY } from '@/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy';
// @vitest-environment jsdom
import { useCallback, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { AskCanvasStatus, askCanvasStatusNeedsPersonV1 } from './AskCanvasStatus';
import type { AskBodyView, AskDraft, AskMessage } from './askPresentationTypes';
import { isOpenEndedStarter, ASK_ANNOUNCEMENT_COPY, ASK_COPY, ASK_FOLLOW_UPS, ASK_ENGINE_STARTERS, ASK_IMAGE_STARTERS, ASK_REFUSAL_COPY, ASK_THREAD_COPY, ASK_SET_STARTERS, ASK_SET_TILE_STARTER_COUNT, ASK_SHOP_SET_STARTERS, ASK_STARTERS, ASK_SUBJECT_STARTERS } from './askCopy';
import { ASK_STEP_COPY } from './askStepCopy';
import { formatAskReplySentence } from './askTurnSummary';
import { ASK_STARTING_POINTS_COPY } from './askStartingPointsCopy';
import { AskOptionAction } from './askOptionsClose';
import { cancelAskAreaPendingRequest, getAskAreaRawState, resetAskAreaState, setAskMarkedArea } from './area/askAreaState';

const canvasExtension = vi.hoisted(() => ({ extendAskCanvas: vi.fn((): 'extended' | 'unavailable' => 'extended') }));
vi.mock('./askCanvasExtension', () => canvasExtension);

afterEach(() => {
  cleanup();
  resetAskAreaState();
});

function props(overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view: creativeAssignmentViewFixtureV1(), draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(),
    presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), ...overrides };
}

function noSource(): CreativeAssignmentViewV1 {
  const view = creativeAssignmentViewFixtureV1({ source: null, sourceStatus: 'unavailable', inputContext: null, brief: null });
  return { ...view, actions: { ...view.actions, submit: { enabled: false, reason: 'needs-source' }, steer: { enabled: false, reason: 'needs-source' } } };
}

// The grid opens on one fix, one mood and one finish, then catalogue order fills the six tiles.
const FIRST_SIX_TILES = ['enhance', 'golden-hour', 'vignette', 'brighter', 'warmer', 'contrast'].map(id => ASK_STARTERS.find(starter => starter.id === id)!);

describe('Ask controlled continuity and admission', () => {
  it.each([1, 0])('returns focus after starter and follow-up activation with click detail %i', async detail => {
    const onInput = vi.fn();
    const empty = creativeAssignmentViewFixtureV1({ brief: null });
    const input = props({ view: empty, onInput });
    const mounted = render(<AskExperience {...input} />);
    const starter = screen.getByRole('button', { name: ASK_STARTERS[0]!.label });
    starter.focus();
    fireEvent.click(starter, { detail });
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'submit', text: ASK_STARTERS[0]!.text }));
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    mounted.rerender(<AskExperience {...input} view={{ ...checked, strength: { percent: 100 } }} />);
    // "Undo that" is not offered beside an open draft: Discard takes it back.
    expect(screen.queryByRole('button', { name: 'Undo that' })).toBeNull();
    for (const chip of ASK_FOLLOW_UPS.filter(followUp => followUp.id !== 'undo')) {
      const button = screen.getByRole('button', { name: chip.label });
      button.focus();
      fireEvent.click(button, { detail });
      expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ text: chip.text }));
      expect(document.activeElement).toBe(screen.getByRole('textbox'));
    }
    mounted.rerender(<AskExperience {...input} view={{ ...checked, actions: { ...checked.actions,
      steer: { enabled: false, reason: 'busy' }, submit: { enabled: false, reason: 'busy' } } }} />);
    onInput.mockClear();
    fireEvent.click(screen.getByRole('button', { name: ASK_FOLLOW_UPS[0]!.label }));
    expect(onInput).not.toHaveBeenCalled();
  });

  it('recalls sent starters, typed requests and follow-ups from the same session in order', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    function Harness() {
      const [view, setView] = useState(creativeAssignmentViewFixtureV1({ brief: null }));
      const [draft, setDraft] = useState<AskDraft>({ text: '', context: null });
      const [messages, setMessages] = useState<readonly AskMessage[]>([]);
      return <AskExperience {...props({ view, draft, messages, onDraftChange: setDraft, onInput: input => {
        if (input.type === 'submit' || input.type === 'steer') {
          setMessages(current => [...current, { id: String(current.length), role: 'user', text: input.text },
            { id: `reply-${current.length}`, role: 'assistant', text: 'Reply' }]);
          setDraft({ text: '', context: null });
          setView(checked);
        }
      } })} />;
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: ASK_STARTERS[0]!.label }));
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'warmer still' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: ASK_FOLLOW_UPS[0]!.label }));
    for (const expected of [ASK_FOLLOW_UPS[0]!.text, 'warmer still', ASK_STARTERS[0]!.text]) {
      fireEvent.keyDown(field, { key: 'ArrowUp' });
      expect(field.value).toBe(expected);
    }
    for (const expected of ['warmer still', ASK_FOLLOW_UPS[0]!.text, '']) {
      fireEvent.keyDown(field, { key: 'ArrowDown' });
      expect(field.value).toBe(expected);
    }
  });

  it('announces each request reply once, without the generic completion or strength ticks', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const reply = { kind: 'draft' as const, text: ASK_STARTERS[0]!.label, parts: [] };
    const first: AskMessage[] = [{ id: 'request-1', role: 'user', text: ASK_STARTERS[0]!.text }];
    const input = props({ view: { ...checked, reply: null, announcement: null }, messages: first });
    const mounted = render(<AskExperience {...input} />);
    const status = screen.getByRole('status');
    const observer = new MutationObserver(() => {});
    observer.observe(status, { childList: true, characterData: true, subtree: true });
    const sequence: (string | null)[] = [];
    const show = (view: CreativeAssignmentViewV1, messages = first) => {
      mounted.rerender(<AskExperience {...input} view={view} messages={messages} />);
      if (observer.takeRecords().length) sequence.push(status.textContent);
    };
    const working: CreativeAssignmentViewV1 = { ...checked, reply: null, announcement: { id: 'working-1', code: 'working' } };
    const ready: CreativeAssignmentViewV1 = { ...checked, reply, announcement: { id: 'ready-1', code: 'draft-ready' } };
    show(working);
    show(ready);
    const spoken = status.firstElementChild;
    show({ ...ready, viewRevision: ready.viewRevision + 1, announcement: { id: 'ready-new-revision', code: 'draft-ready' } });
    show({ ...ready, reply: { ...reply, text: ASK_FOLLOW_UPS[0]!.label }, strength: { percent: 110 } });
    expect(status.firstElementChild).toBe(spoken);
    const second = [...first, { id: 'request-2', role: 'user' as const, text: ASK_FOLLOW_UPS[0]!.text }];
    show({ ...working, announcement: { id: 'working-2', code: 'working' } }, second);
    show({ ...ready, announcement: { id: 'ready-2', code: 'draft-ready' } }, second);
    show({ ...ready, refusal: 'unsupported' }, second);
    show({ ...ready, refusal: 'unsupported', viewRevision: ready.viewRevision + 1 }, second);
    expect(sequence).toEqual([ASK_ANNOUNCEMENT_COPY.working, `${reply.text}.`, ASK_ANNOUNCEMENT_COPY.working,
      `${reply.text}.`, ASK_COPY.requestNotApplied(ASK_THREAD_COPY.cannot)]);
    expect(sequence).not.toContain(ASK_ANNOUNCEMENT_COPY['draft-ready']);
    for (const code of ['clause-withdrawn', 'paused', 'stopped', 'source-changed', 'recovery-required', 'committed'] as const) {
      show({ ...ready, announcement: { id: code, code } }, second);
      expect(status.textContent).toBe(ASK_ANNOUNCEMENT_COPY[code]);
    }
    observer.disconnect();
  });

  it('offers a sample beside Open Photo when there is no photo, and not once there is one', () => {
    const onTrySample = vi.fn();
    const onOpenPhoto = vi.fn();
    const view = render(<AskExperience {...props({ view: noSource(), onOpenPhoto, onTrySample, slots: { engineStatus: <p>Engine setup</p> } })} />);
    expect(screen.queryByText('Engine setup')).toBeNull();
    expect(document.querySelector('[data-ask-starters]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.openPhoto }));
    expect(onOpenPhoto).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.trySample }));
    expect(onTrySample).toHaveBeenCalledTimes(1);
    view.rerender(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ brief: null }), onOpenPhoto: vi.fn(), onTrySample })} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.trySample })).toBeNull();
  });

  it('keeps the older workspace, the switcher and involvement inside More Options after a request exists too', () => {
    render(<AskExperience {...props({ slots: { legacySwitch: <section aria-label="Older workspace">Agent Run offer</section> } })} />);
    const advanced = screen.getByText(ASK_COPY.moreOptions).closest('details')!;
    expect(advanced.open).toBe(false);
    // UX10 A1: after a request the switcher and involvement stay in the disclosure; the header does not repeat them.
    expect(within(advanced).getByRole('navigation', { name: ASK_COPY.bodyNavigation })).toBeTruthy();
    expect(within(advanced).getByRole('combobox')).toBeTruthy();
    expect(screen.getAllByRole('navigation', { name: ASK_COPY.bodyNavigation })).toHaveLength(1);
    // E1-4: the disclosure is a popover under its icon in the header row, so it holds the one switcher.
    expect(advanced.closest('[data-ask-header="true"]')).not.toBeNull();
    expect(within(advanced).getByRole('region', { name: 'Older workspace' })).toBeTruthy();
    expect(screen.getAllByText('Agent Run offer')).toHaveLength(1);
  });

  it('shows the photo before a first request only where Ask covers the canvas', () => {
    const empty = creativeAssignmentViewFixtureV1({ brief: null });
    const preview = { sourceLabel: 'Portrait', photoPreviewUrl: 'data:image/png;base64,AAAA' };
    const view = render(<AskExperience {...props({ view: empty, presentation: 'sheet-review', ...preview })} />);
    expect(screen.getByAltText(ASK_COPY.photoPreviewAlt('Portrait')).getAttribute('src')).toBe('data:image/png;base64,AAAA');
    // Beside the column the canvas already shows the photo.
    view.rerender(<AskExperience {...props({ view: empty, presentation: 'column', ...preview })} />);
    expect(screen.queryByAltText(ASK_COPY.photoPreviewAlt('Portrait'))).toBeNull();
    view.rerender(<AskExperience {...props({ presentation: 'sheet-review', ...preview })} />);
    expect(screen.queryByAltText(ASK_COPY.photoPreviewAlt('Portrait'))).toBeNull();
  });

  it('answers a request the quick edits cannot serve with what they can do, as choices', () => {
    const onDraftChange = vi.fn();
    const refused = creativeAssignmentViewFixtureV1({ brief: null, refusal: 'unsupported' });
    render(<AskExperience {...props({ view: refused, draft: { text: 'Remove the background', context: refused.inputContext }, onDraftChange })} />);
    const help = screen.getByRole('region', { name: ASK_COPY.help });
    expect(within(help).getByText(ASK_COPY.quickEditsCan)).toBeTruthy();
    fireEvent.click(within(help).getByRole('button', { name: ASK_STARTERS[0]!.label }));
    expect(onDraftChange).toHaveBeenCalledWith({ text: ASK_STARTERS[0]!.text, context: refused.inputContext });
    // No engine is connected, so it is not offered.
    expect(screen.queryByRole('button', { name: ASK_COPY.sendToEngine })).toBeNull();
  });

  it('offers the image engine for the refused words when it is connected, and its own starters', () => {
    const onSendToEngine = vi.fn();
    const refused = creativeAssignmentViewFixtureV1({ brief: null, refusal: 'unsupported' });
    const view = render(<AskExperience {...props({ view: refused, draft: { text: 'Remove the background', context: refused.inputContext }, onSendToEngine })} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.sendToEngine }));
    expect(onSendToEngine).toHaveBeenCalledExactlyOnceWith('Remove the background');
    view.rerender(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ brief: null }), onSendToEngine, onOpenEngineStarter: vi.fn(), imageRouteAvailable: true })} />);
    const starters = screen.getByRole('group', { name: ASK_COPY.starters });
    // MAGIC1 addition A: quick edits stay on the device, so their starting points stay first beside the engine's.
    expect(Array.from(starters.querySelectorAll('[data-ask-starter]')).map(button => button.textContent?.replace(/Paid$/u, ''))).toEqual([...FIRST_SIX_TILES, ...ASK_ENGINE_STARTERS, ...ASK_IMAGE_STARTERS].map(starter => starter.label));
  });

  it('shows image starting points without enabling an image service or requiring a connection', () => {
    const onDraftChange = vi.fn();
    const onOpenEngineStarter = vi.fn();
    const empty = creativeAssignmentViewFixtureV1({ brief: null });
    const labels = () => Array.from(screen.getByRole('group', { name: ASK_COPY.starters }).querySelectorAll('[data-ask-starter]')).map(button => button.textContent?.replace(/Paid$/u, ''));
    const view = render(<AskExperience {...props({ view: empty, onSendToEngine: vi.fn(), onOpenEngineStarter, onDraftChange, imageRouteAvailable: true })} />);
    expect(labels()).toEqual([...FIRST_SIX_TILES, ...ASK_ENGINE_STARTERS, ...ASK_IMAGE_STARTERS].map(starter => starter.label));
    fireEvent.click(screen.getByRole('button', { name: ASK_IMAGE_STARTERS[0]!.label }));
    // An open-ended starter writes into the box; it never opens the engine or sends.
    expect(onOpenEngineStarter).not.toHaveBeenCalled();
    expect(onDraftChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: ASK_IMAGE_STARTERS[0]!.text }));
    expect(document.querySelector('[data-ask-starter-paid]')).not.toBeNull();
    onDraftChange.mockClear();
    view.rerender(<AskExperience {...props({ view: empty, onSendToEngine: vi.fn(), onOpenEngineStarter: vi.fn(), onDraftChange, imageRouteAvailable: true })} />);
    expect(labels()).toEqual([...FIRST_SIX_TILES, ...ASK_ENGINE_STARTERS, ...ASK_IMAGE_STARTERS].map(starter => starter.label));
    // Without the engine's word that the image route is available, Remove… is a dead end: hidden.
    view.rerender(<AskExperience {...props({ view: empty, onSendToEngine: vi.fn(), onOpenEngineStarter: vi.fn(), onDraftChange })} />);
    expect(labels()).toEqual([...FIRST_SIX_TILES, ...ASK_ENGINE_STARTERS].map(starter => starter.label));
    view.rerender(<AskExperience {...props({ view: empty, onSendToEngine: vi.fn(), onOpenEngineStarter: vi.fn(), onDraftChange, imageRouteAvailable: false })} />);
    expect(screen.queryByRole('button', { name: ASK_IMAGE_STARTERS[0]!.label })).toBeNull();
    // Without an engine handoff, this surface offers only on-device starting points.
    view.rerender(<AskExperience {...props({ view: empty, onDraftChange })} />);
    expect(labels()).toEqual(FIRST_SIX_TILES.map(starter => starter.label));
  });

  it('consults admission without a panel-side layer refusal or destructive conversion', () => {
    const onInput = vi.fn();
    const unbound = noSource();
    render(<AskExperience {...props({ view: unbound, onInput, canAdmitCurrentPhoto: true,
      draft: { text: ASK_STARTERS[0]!.text, context: null } })} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    expect(onInput).toHaveBeenCalledExactlyOnceWith({ type: 'submit', text: ASK_STARTERS[0]!.text, context: null });
    expect(document.querySelector('[data-ask-help="layers"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /Flatten/ })).toBeNull();
  });

  it('keeps starters after an entirely satisfied no-draft reply, but not after an unmet clause or a draft', async () => {
    const base = creativeAssignmentViewFixtureV1();
    const satisfied = { ...base.brief!, clauses: base.brief!.clauses.map(clause => ({ ...clause, support: 'already-satisfied' as const })) };
    const view = { ...base, brief: satisfied, reply: { kind: 'hint' as const, reason: 'already-there' as const, text: 'Balanced.' } };
    const mounted = render(<AskExperience {...props({ view })} />);
    expect(screen.getByRole('button', { name: ASK_STARTERS[0]!.label })).toBeTruthy();
    expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(view.reply.text);
    mounted.rerender(<AskExperience {...props({ view: { ...view, brief: base.brief } })} />);
    expect(screen.queryByRole('group', { name: ASK_COPY.starters })).toBeNull();
    mounted.rerender(<AskExperience {...props({ view: { ...await creativeAssignmentCheckedViewFixtureV1(), brief: satisfied } })} />);
    expect(screen.queryByRole('group', { name: ASK_COPY.starters })).toBeNull();
    mounted.rerender(<AskExperience {...props({ view: { ...view, brief: { ...satisfied, clauses: [] } } })} />);
    expect(screen.queryByRole('group', { name: ASK_COPY.starters })).toBeNull();
  });

  it('shows only regional starters for an editor selection or an accepted region', () => {
    const empty = creativeAssignmentViewFixtureV1({ brief: null });
    const selectedArea = { getView: () => ({ status: 'needs-draft' as const, clipsDraft: false, regionId: null, target: null }), accept: vi.fn() };
    const mounted = render(<AskExperience {...props({ view: empty, selectedArea })} />);
    const checkArea = () => {
      expect(screen.getByText(ASK_STARTING_POINTS_COPY.areaIntro)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Enhance' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Vignette' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Brighter' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Grain' })).toBeTruthy();
    };
    checkArea();
    mounted.rerender(<AskExperience {...props({ view: { ...empty, scope: { kind: 'region', regionId: 'area' } } })} />);
    checkArea();
    mounted.rerender(<AskExperience {...props({ view: empty, selectedArea: { ...selectedArea, getView: () => ({ ...selectedArea.getView(), status: 'covers-everything' }) } })} />);
    expect(screen.queryByText(ASK_STARTING_POINTS_COPY.areaIntro)).toBeNull();
    expect(screen.getByRole('button', { name: 'Enhance' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Vignette' })).toBeTruthy();
  });

  it('drops the Try line: the follow-up chips under Ask’s line are the next words (E1-3)', async () => {
    const base = await creativeAssignmentCheckedViewFixtureV1();
    const first = { ...base, reply: { kind: 'draft' as const, text: 'Warmer', parts: [] } };
    const mounted = render(<AskExperience {...props({ view: first })} />);
    expect(screen.queryByText(ASK_COPY.followUpHint)).toBeNull();
    expect(document.querySelector('[data-ask-follow-ups="true"]')).not.toBeNull();
    mounted.rerender(<AskExperience {...props({ view: { ...first, sessionId: 'new-session' } })} />);
    expect(screen.queryByText(ASK_COPY.followUpHint)).toBeNull();
  });

  it('follows a draft, a Keep and a Discard with next steps that send through the box', async () => {
    const base = await creativeAssignmentCheckedViewFixtureV1();
    const messages = [{ id: 'turn-1', role: 'user' as const, text: 'make it warmer', unkept: true, replyDrafted: true }];
    const onInput = vi.fn(), onDraftChange = vi.fn();
    const mounted = render(<AskExperience {...props({ view: base, messages, onInput, onDraftChange })} />);
    // Beside "A bit more / less" one step fits; neither repeats a kind the draft already has.
    expect(document.querySelector('[data-ask-next-words="draft"]')?.textContent).toBe('More Contrast');
    mounted.rerender(<AskExperience {...props({ view: { ...base, publication: 'committed' }, messages, onInput, onDraftChange })} />);
    expect(screen.getByText(ASK_COPY.keptReceipt)).toBeTruthy();
    expect(document.querySelector('[data-ask-next-words="kept"]')?.textContent).toBe('NextMore ContrastMore VibrantVignette');
    fireEvent.click(screen.getByRole('button', { name: 'More Vibrant' }));
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'Make it more vibrant', context: base.inputContext }));
    const discarded = { ...base, currentDraft: null, presentation: 'live-document' as const };
    mounted.rerender(<AskExperience {...props({ view: discarded, messages: [{ ...messages[0], discarded: true }], onInput, onDraftChange })} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.tryAgain }));
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'make it warmer', context: base.inputContext }));
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.editWords }));
    expect(onDraftChange).toHaveBeenLastCalledWith({ text: 'make it warmer', context: base.inputContext });
  });

  it.each(ASK_STARTERS.filter(starter => starter.id === 'warmer' || starter.id === 'enhance'))('auditions $id immediately on focus and hover without duplicate previews', async starter => {
    const photo = { audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn(async () => null) };
    const empty = creativeAssignmentViewFixtureV1({ brief: null });
    const onInput = vi.fn();
    const mounted = render(<AskExperience {...props({ view: empty, photo, onInput })} />);
    const chip = screen.getByRole('button', { name: starter.label });
    fireEvent.focus(chip);
    expect(photo.audition).toHaveBeenCalledExactlyOnceWith(starter.text);
    fireEvent.pointerEnter(chip);
    expect(photo.audition).toHaveBeenCalledTimes(1);
    expect(onInput).not.toHaveBeenCalled();
    fireEvent.pointerLeave(chip);
    await waitFor(() => expect(photo.endAudition).toHaveBeenCalledOnce());
    photo.audition.mockClear();
    mounted.rerender(<AskExperience {...props({ view: await creativeAssignmentCheckedViewFixtureV1(), photo, onInput })} />);
    fireEvent.pointerEnter(chip);
    expect(photo.audition).not.toHaveBeenCalled();
    mounted.rerender(<AskExperience {...props({ view: empty, photo, onInput })} />);
    fireEvent.pointerEnter(screen.getByRole('button', { name: starter.label }));
    expect(photo.audition).toHaveBeenCalledExactlyOnceWith(starter.text);
  });

  it('replaces adjacent tile previews without clearing between them', async () => {
    const photo = { audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn(async () => null) };
    render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ brief: null }), photo })} />);
    const first = screen.getByRole('button', { name: ASK_STARTERS[0]!.label });
    const next = screen.getByRole('button', { name: ASK_STARTERS[1]!.label });
    fireEvent.pointerEnter(first);
    fireEvent.pointerLeave(first);
    fireEvent.pointerEnter(next);
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    expect(photo.audition.mock.calls.map(call => call[0])).toEqual([ASK_STARTERS[0]!.text, ASK_STARTERS[1]!.text]);
    expect(photo.endAudition).not.toHaveBeenCalled();
    fireEvent.pointerLeave(next);
    await waitFor(() => expect(photo.endAudition).toHaveBeenCalledOnce());
  });

  it('restores a local audition when crossing onto a non-previewing engine choice', async () => {
    const photo = { audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn(async () => null) };
    render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ brief: null }), photo, onOpenEngineStarter: vi.fn() })} />);
    const local = screen.getByRole('button', { name: ASK_STARTERS[0]!.label });
    const engine = screen.getByRole('button', { name: ASK_ENGINE_STARTERS[0]!.label });
    fireEvent.pointerEnter(local);
    fireEvent.pointerLeave(local);
    fireEvent.pointerEnter(engine);
    await waitFor(() => expect(photo.endAudition).toHaveBeenCalledOnce());
  });

  it('dims the starters, rather than withdrawing them, once the composer holds words', () => {
    const view = creativeAssignmentViewFixtureV1({ brief: null });
    render(<AskExperience {...props({ view, draft: { text: 'Warmer', context: view.inputContext } })} />);
    expect(screen.getByRole('group', { name: ASK_COPY.starters }).closest<HTMLElement>('[data-ask-stage]')?.dataset.askStage).toBe('typing');
  });

  it('keeps the first screen to the header, starters, the box and its send, with everything else in one disclosure below', () => {
    const view = creativeAssignmentViewFixtureV1({ brief: null });
    const onDraftChange = vi.fn();
    const onInput = vi.fn();
    const onShowEditorPanels = vi.fn();
    render(<AskExperience {...props({ view, sourceLabel: 'Portrait', onDraftChange, onInput, onShowEditorPanels, 
      photoPreviewUrl: 'data:image/png;base64,AAAA', slots: { legacySwitch: <section aria-label="Older workspace">Agent Run offer</section>,
        workspaceSwitch: <section aria-label="Engine entry"><button type="button">Set Up</button></section>, advanced: <p>Advanced Ask</p> } })} />);
    // A supplied name identifies the current photo when multiple documents are open.
    expect(screen.getByText('Portrait').className).not.toContain('sr-only');
    expect(screen.queryByAltText(ASK_COPY.photoPreviewAlt('Portrait'))).toBeNull();
    // Exactly one disclosure, below the box, holding the switcher, involvement and the older workspace.
    const options = screen.getByText(ASK_COPY.moreOptions).closest('details')!;
    // The Keys list is a disclosure inside More Options; the starting points extend with a button, not a disclosure.
    expect([...document.querySelectorAll('details')].filter(details => details === options || !options.contains(details))).toHaveLength(1);
    expect(options.querySelector('summary')?.textContent).toBe(ASK_COPY.moreOptions);
    expect(options.open).toBe(false);
    // E1-4: it is an icon in the header row (a popover under it), before the box, and nothing of it is in the composer band.
    expect(options.closest('[data-ask-header="true"]')).not.toBeNull();
    expect(options.closest('[data-ask-composer-band="true"]')).toBeNull();
    expect(screen.getByRole('textbox').compareDocumentPosition(options) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(within(options).getByRole('navigation', { name: ASK_COPY.bodyNavigation })).toBeTruthy();
    expect(within(options).getByRole('region', { name: 'Older workspace' })).toBeTruthy();
    expect(within(options).getByText('Advanced Ask')).toBeTruthy();
    expect(screen.getAllByText('Agent Run offer')).toHaveLength(1);
    expect(screen.queryByText('Choose How Ask Helps')).toBeNull();
    // The way back to the editor is an icon in the header, never behind a disclosure.
    const escape = screen.getByRole('button', { name: ASK_COPY.showEditorPanels });
    expect(escape.closest('details')).toBeNull();
    expect(escape.closest('[data-ask-header="true"]')).not.toBeNull();
    fireEvent.click(escape);
    expect(onShowEditorPanels).toHaveBeenCalledOnce();
    // No blocker precedes a request: the layer notice and the engine entry wait for a send.
    expect(screen.queryByRole('button', { name: /Flatten/ })).toBeNull();
    expect(screen.getByRole('region', { hidden: true, name: 'Engine entry' }).closest('[hidden]')).not.toBeNull();
    // An empty box offers nothing to clear.
    expect(screen.queryByRole('button', { name: ASK_COPY.clearUnsentWords })).toBeNull();
    // MAGIC1 A1: a starting point acts — one click sends its words through Show Me's own submit; the box stays empty.
    const starters = screen.getByRole('group', { name: ASK_COPY.starters });
    expect(Array.from(starters.querySelectorAll('[data-ask-starter]')).map(button => button.textContent?.replace(/Paid$/u, ''))).toEqual(FIRST_SIX_TILES.map(starter => starter.label));
    fireEvent.click(within(starters).getByRole('button', { name: ASK_STARTERS[0]!.label }));
    expect(onInput).toHaveBeenCalledExactlyOnceWith({ type: 'submit', text: ASK_STARTERS[0]!.text, context: view.inputContext });
    expect(onDraftChange).not.toHaveBeenCalled();
    expect(screen.getByText(ASK_COPY.readyNext).className).toContain('sr-only');
  });

  it('shows the engine entry once More Options is open or a request the quick edits cannot serve was sent, without remounting it', () => {
    const view = creativeAssignmentViewFixtureV1({ brief: null });
    const refused = creativeAssignmentViewFixtureV1({ brief: null, refusal: 'unsupported' });
    const entry = <section aria-label="Engine entry"><button type="button">Set Up</button></section>;
    const rendered = render(<AskExperience {...props({ view, slots: { workspaceSwitch: entry } })} />);
    const section = screen.getByRole('region', { hidden: true, name: 'Engine entry' });
    expect(section.closest('[hidden]')).not.toBeNull();
    const options = screen.getByText(ASK_COPY.moreOptions).closest('details')!;
    options.open = true;
    fireEvent(options, new Event('toggle'));
    expect(section.closest('[hidden]')).toBeNull();
    options.open = false;
    fireEvent(options, new Event('toggle'));
    expect(section.closest('[hidden]')).not.toBeNull();
    rendered.rerender(<AskExperience {...props({ view, slots: { workspaceSwitch: entry }, draft: { text: 'Put it on white', context: view.inputContext } })} />);
    fireEvent.click(document.querySelector<HTMLButtonElement>('button[type="submit"]')!);
    // UX10: a request the quick edits serve is not answered with the engine.
    expect(section.closest('[hidden]')).not.toBeNull();
    rendered.rerender(<AskExperience {...props({ view: refused, slots: { workspaceSwitch: entry }, draft: { text: 'Put it on white', context: view.inputContext } })} />);
    expect(screen.getByRole('region', { name: 'Engine entry' })).toBe(section);
    expect(section.closest('[hidden]')).toBeNull();
  });

  it('lets an active task own the conversation body without a second composer or Ask routes', () => {
    const input = props({ activeBody: 'activity', taskWorkspaceActive: true,
      slots: { project: <p>Project context</p>, workspaceSwitch: <section aria-label="General Image workspace">Task workspace</section>, advanced: <p>Advanced Ask</p> } });
    const rendered = render(<AskExperience {...input} />);

    expect(screen.getByRole('region', { name: 'General Image workspace' })).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('navigation', { name: ASK_COPY.bodyNavigation })).toBeNull();
    expect(screen.queryByText('Advanced Ask')).toBeNull();
    expect(screen.queryByText('Project context')).toBeNull();
    expect(screen.queryByRole('group', { name: ASK_COPY.starters })).toBeNull();
    rendered.rerender(<AskExperience {...input} activeBody="conversation" taskWorkspaceActive={false} />);
    expect(screen.getByText('Project context')).toBeTruthy();
  });

  it('retains words through cancelled subject selection and does not submit on photo arrival', () => {
    const onOpenPhoto = vi.fn();
    const input = props({ view: noSource(), draft: { text: 'less glare', context: null }, onOpenPhoto });
    const rendered = render(<AskExperience {...input} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect((screen.getByRole('button', { name: ASK_COPY.submit }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.openPhoto }));
    expect(onOpenPhoto).toHaveBeenCalledTimes(1);
    expect(field.value).toBe(input.draft.text);
    rendered.rerender(<AskExperience {...input} canAdmitCurrentPhoto sourceLabel="Portrait" />);
    expect(screen.getByRole('textbox')).toBe(field);
    expect(input.onInput).not.toHaveBeenCalled();
    expect(input.onDraftChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    expect(input.onInput).toHaveBeenCalledExactlyOnceWith({ type: 'submit', text: 'less glare', context: null });
    expect(field.value).toBe('less glare');
  });

  it('the unbound host admission flag does not override recovery or unrelated refusals', () => {
    const input = props({ view: noSource(), canAdmitCurrentPhoto: true, draft: { text: 'brighter', context: null } });
    const blocked = { ...input.view, actions: { ...input.view.actions, submit: { enabled: false as const, reason: 'capacity' as const } } };
    const rendered = render(<AskExperience {...input} view={blocked} />);
    expect((screen.getByRole('button', { name: ASK_COPY.submit }) as HTMLButtonElement).disabled).toBe(true);
    rendered.rerender(<AskExperience {...input} view={{ ...input.view, publication: 'uncertain' }} />);
    expect((screen.getByRole('button', { name: ASK_COPY.submit }) as HTMLButtonElement).disabled).toBe(true);
    expect(input.onInput).not.toHaveBeenCalled();
  });

  it('captures input context when words begin and keeps it through later frames and busy typing', () => {
    const view = creativeAssignmentViewFixtureV1();
    const input = props({ view });
    const rendered = render(<AskExperience {...input} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'less' } });
    expect(input.onDraftChange).toHaveBeenCalledWith({ text: 'less', context: view.inputContext });
    const newer = { ...view, execution: 'rendering' as const, viewRevision: 4,
      inputContext: { ...view.inputContext!, intentRevision: 4, workEpoch: 6, parentBranchId: 'newer-branch' } };
    rendered.rerender(<AskExperience {...input} view={newer} draft={{ text: 'less', context: view.inputContext }} />);
    fireEvent.change(field, { target: { value: 'less warmth everywhere' } });
    expect(input.onDraftChange).toHaveBeenLastCalledWith({ text: 'less warmth everywhere', context: view.inputContext });
    expect(field.readOnly).toBe(false);
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(input.onInput).not.toHaveBeenCalled();
  });

  it('submits a short answer with its decision context and never turns yes into Keep', async () => {
    const ready = await creativeAssignmentCheckedViewFixtureV1();
    const decision = { decisionId: 'question-1', kind: 'clarification' as const, attempt: creativeAssignmentAttemptFixtureV1(), branchIds: ['branch-1'], clauseIds: ['clause-1'], delegatedResolutionAllowed: false };
    const context = { ...ready.inputContext!, decisionId: decision.decisionId };
    const input = props({ view: { ...ready, decision, inputContext: context }, draft: { text: 'yes', context } });
    render(<AskExperience {...input} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', metaKey: true });
    expect(input.onInput).toHaveBeenCalledExactlyOnceWith({ type: 'steer', text: 'yes', context });
    expect(input.onKeep).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: ASK_COPY.keep })).toBeNull();
  });

  it('leaves exactly one return control in a composed Context body', () => {
    const composed = render(<AskExperience {...props()} activeBody="context"
      slots={{ context: <button type="button">{ASK_COPY.returnToConversation}</button> }} />);
    expect(screen.getAllByRole('button', { name: ASK_COPY.returnToConversation })).toHaveLength(1);
    composed.unmount();
    render(<AskExperience {...props()} activeBody="context" />);
    expect(screen.getByText(ASK_COPY.contextUnavailable)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: ASK_COPY.returnToConversation })).toHaveLength(1);
  });

  it('scrolls the engine line under a reply the quick edits cannot serve into view, not only the reply', () => {
    const view = creativeAssignmentViewFixtureV1({ brief: null });
    const refused = creativeAssignmentViewFixtureV1({ brief: null, refusal: 'unsupported' });
    const entry = <section aria-label="Engine entry"><button type="button">Set Up</button></section>;
    const rect = (bottom: number) => ({ x: 0, y: 0, top: 0, left: 0, right: 0, width: 0, height: bottom, bottom, toJSON: () => ({}) }) as DOMRect;
    const measured = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('[data-ask-conversation-scroll]')) return rect(300);
      // The entry wrapper is `display: contents`: only what it holds has a box.
      if (this.matches('[data-ask-engine-entry]')) return rect(0);
      return rect(this.closest('[data-ask-engine-entry]') ? 380 : 280);
    });
    try {
      const rendered = render(<AskExperience {...props({ view, slots: { workspaceSwitch: entry }, draft: { text: 'Add a unicorn', context: view.inputContext } })} />);
      fireEvent.click(document.querySelector<HTMLButtonElement>('button[type="submit"]')!);
      const scroll = rendered.container.querySelector<HTMLElement>('[data-ask-conversation-scroll]')!;
      rendered.rerender(<AskExperience {...props({ view: refused, slots: { workspaceSwitch: entry }, draft: { text: 'Add a unicorn', context: view.inputContext } })} />);
      expect(screen.getByRole('region', { name: 'Engine entry' }).closest('[hidden]')).toBeNull();
      expect(scroll.scrollTop).toBe(92);
    } finally { measured.mockRestore(); }
  });

  it('preserves the textarea, selection and conversation scroll across Context and Activity', () => {
    function Controlled() {
      const [body, setBody] = useState<AskBodyView>('conversation');
      const [draft, setDraft] = useState<AskDraft>({ text: 'keep this light', context: null });
      return <AskExperience {...props()} activeBody={body} onBodyChange={setBody} draft={draft} onDraftChange={setDraft}
        slots={{ context: <p>Context slot</p>, activity: <p>Activity slot</p> }} />;
    }
    const rendered = render(<Controlled />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    field.focus(); field.setSelectionRange(1, 8, 'backward');
    const scroll = rendered.container.querySelector<HTMLElement>('[data-ask-conversation-scroll]')!;
    scroll.scrollTop = 80;
    fireEvent.click(screen.getByRole('radio', { name: ASK_COPY.context }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: ASK_COPY.context }));
    expect(screen.getByRole('textbox')).toBe(field);
    fireEvent.click(screen.getByRole('radio', { name: ASK_COPY.activity }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: ASK_COPY.activity }));
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.returnToConversation }));
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: ASK_COPY.conversation }));
    expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([1, 8, 'backward']);
    expect(scroll.scrollTop).toBe(80);
  });

  it('keeps the same input through peek and editor panels without requesting any runtime action', () => {
    const input = props({ draft: { text: 'cooler', context: null } });
    const rendered = render(<AskExperience {...input} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    field.focus(); field.setSelectionRange(2, 4);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.showEditorPanels }));
    expect(input.onShowEditorPanels).toHaveBeenCalledTimes(1);
    rendered.rerender(<AskExperience {...input} presentation="editor-panels" />);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(rendered.container.querySelector('textarea')).toBe(field);
    rendered.rerender(<AskExperience {...input} presentation="sheet-peek" />);
    expect(rendered.container.querySelector('textarea')).toBe(field);
    rendered.rerender(<AskExperience {...input} presentation="sheet-review" />);
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([2, 4]);
    expect(input.onInput).not.toHaveBeenCalled();
  });

  it('reopens to the blocking decision without moving focus for ordinary progress', () => {
    const view = creativeAssignmentViewFixtureV1({ decision: { decisionId: 'question-1', kind: 'clarification', attempt: creativeAssignmentAttemptFixtureV1(), branchIds: [], clauseIds: ['clause-1'], delegatedResolutionAllowed: false } });
    const input = props({ view, presentation: 'sheet-peek' });
    const rendered = render(<AskExperience {...input} />);
    rendered.rerender(<AskExperience {...input} presentation="sheet-review" />);
    const heading = rendered.container.querySelector('[data-agent-run-sheet-focus-target]');
    expect(document.activeElement).toBe(heading);
    const field = screen.getByRole('textbox'); field.focus();
    rendered.rerender(<AskExperience {...input} view={{ ...view, viewRevision: 3, execution: 'rendering' }} presentation="sheet-review" />);
    expect(document.activeElement).toBe(field);
  });

  it('clears unmet requirements on Keep and exposes source reconciliation explicitly', async () => {
    const ready = await creativeAssignmentCheckedViewFixtureV1();
    const unmet = { ...ready.brief!.clauses[0], wording: 'Remove the car', clauseId: 'unsupported-1', support: 'unsupported' as const, assessment: 'unserved' as const, operation: null };
    const unkept = { ...ready, brief: { ...ready.brief!, clauses: [...ready.brief!.clauses, unmet] } };
    const view = { ...unkept, publication: 'committed' as const };
    const onReconcileSource = vi.fn();
    const input = props({ view: unkept, draft: { text: 'keep the framing', context: ready.inputContext }, onReconcileSource });
    const rendered = render(<AskExperience {...input} />);
    expect(within(screen.getByRole('region', { name: ASK_STEP_COPY.notDone })).getByText(unmet.wording)).not.toBeNull();
    rendered.rerender(<AskExperience {...input} view={view} />);
    expect(screen.queryByRole('region', { name: ASK_STEP_COPY.notDone })).toBeNull();
    rendered.rerender(<AskExperience {...input} view={{ ...view, sourceStatus: 'changed', actions: { ...view.actions, 'reconcile-source': { enabled: true } } }} />);
    expect((screen.getByRole('button', { name: ASK_COPY.steer }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.reconcile }));
    expect(onReconcileSource).toHaveBeenCalledTimes(1);
    expect(input.onInput).not.toHaveBeenCalled();
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(input.draft.text);
  });

  it('scope changes are explicit typed inputs and preserve the words', () => {
    const view = creativeAssignmentViewFixtureV1({ scope: { kind: 'region', regionId: 'region-1' } });
    const input = props({ view, draft: { text: 'less warmth', context: view.inputContext } });
    render(<AskExperience {...input} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.useWholePhoto }));
    expect(input.onInput).toHaveBeenCalledExactlyOnceWith({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: view.inputContext });
    expect(input.onDraftChange).not.toHaveBeenCalled();
  });

  it('leaves marking to the active area review and does not offer new marking during work', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    const onMarkArea = vi.fn();
    const target = { decisionId: 'target-1', kind: 'target' as const, attempt: creativeAssignmentAttemptFixtureV1(), branchIds: [], clauseIds: [], delegatedResolutionAllowed: false };
    const input = props({ view: { ...view, decision: target }, onMarkArea,
      slots: { decision: { decisionId: target.decisionId, content: <button type="button">{ASK_COPY.markArea}</button> } } });
    const rendered = render(<AskExperience {...input} />);
    expect(screen.getAllByRole('button', { name: ASK_COPY.markArea })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.markArea }));
    expect(onMarkArea).not.toHaveBeenCalled();
    // UX10 A2: unavailable, Mark Area is not rendered, and no explanation stands in for it.
    rendered.rerender(<AskExperience {...input} slots={undefined} view={{ ...view, execution: 'rendering' }} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.markArea })).toBeNull();
    expect(screen.queryByText('Prepare a checked draft before marking an area.')).toBeNull();
  });

  it('offers Mark Area in More Options, and above the box only when the runtime asks for an area', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    const onMarkArea = vi.fn();
    const rendered = render(<AskExperience {...props({ view, onMarkArea })} />);
    const options = document.querySelector('details[data-ask-advanced="true"]')!;
    const mark = screen.getByRole('button', { name: ASK_COPY.markArea });
    expect(mark.closest('details[data-ask-advanced="true"]')).toBe(options);
    fireEvent.click(mark);
    expect(onMarkArea).toHaveBeenCalledOnce();
    rendered.rerender(<AskExperience {...props({ view: { ...view, refusal: 'needs-target' }, onMarkArea })} />);
    const answer = screen.getByRole('button', { name: ASK_COPY.markArea });
    expect(answer.closest('details[data-ask-advanced="true"]')).toBeNull();
    expect(screen.getAllByRole('button', { name: ASK_COPY.markArea })).toHaveLength(1);
    expect(screen.getByRole('status').textContent).toBe(ASK_COPY.requestNotApplied(ASK_REFUSAL_COPY['needs-target']));
  });

  it('never asks for an area again while one is marked, and offers up to three things that work in it', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    const doc = createDocument({ name: 'Photo', width: 8, height: 4 });
    act(() => useEditorStore.setState({ document: doc }));
    const mask = new Float32Array(32); mask.fill(1, 0, 12);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 8, height: 4 }, mask));
    const messages: AskMessage[] = [{ id: 'm1', role: 'user', text: 'make this bigger' } as AskMessage];
    render(<AskExperience {...props({ view: { ...view, currentDraft: null, refusal: 'needs-target' }, messages })} />);
    const text = document.body.textContent ?? '';
    expect(text).not.toContain(ASK_REFUSAL_COPY['needs-target']);
    expect(text).not.toContain(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.needsArea);
    expect(text).toContain(ASK_COPY.areaCannot);
    const chips = document.querySelectorAll('[data-ask-area-refusal-starters] button, [data-ask-refusal-starters] button');
    expect(chips.length).toBeGreaterThan(0);
    expect(chips.length).toBeLessThanOrEqual(3);
    act(() => { resetAskAreaState(); useEditorStore.setState({ document: null }); });
  });

  it.each([
    ['inside a marked area', 'area' as const, true, () => CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstoodInArea],
    ['inside a marked area, asked for an area again', 'area' as const, true, () => CREATIVE_ASSIGNMENT_REPLY_COPY_V1.needsArea],
    ['on the whole photo', 'whole-photo' as const, false, () => CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstood],
  ])('shows under a refusal %s exactly the examples its sentence names, as on-device chips', async (_name, scope, marked, text) => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    const doc = createDocument({ name: 'Photo', width: 8, height: 4 });
    act(() => useEditorStore.setState({ document: doc }));
    if (marked) {
      const mask = new Float32Array(32); mask.fill(1, 0, 12);
      act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 8, height: 4 }, mask));
    }
    const onInput = vi.fn(() => ({ code: 'accepted' as const }));
    render(<AskExperience {...props({ view: { ...view, currentDraft: null, refusal: 'unsupported', reply: { kind: 'hint', reason: 'not-understood', text: text() } },
      messages: [{ id: 'm1', role: 'user', text: 'make this look expensive' } as AskMessage], onInput })} />);
    const examples = creativeAssignmentRefusalExamplesV1(scope);
    const chips = [...document.querySelectorAll<HTMLButtonElement>('[data-ask-area-refusal-starters] button, [data-ask-refusal-starters] button, [data-ask-refusal-examples] button')];
    expect(chips.map(chip => chip.textContent)).toEqual(examples.map(example => example.label));
    expect(chips.every(chip => chip.dataset.askStarter === 'on-device')).toBe(true);
    if (text() !== CREATIVE_ASSIGNMENT_REPLY_COPY_V1.needsArea) {
      const sentence = document.querySelector('[data-ask-reply="true"]')?.textContent ?? '';
      for (const example of examples) expect(sentence).toContain(`“${example.text}”`);
    }
    act(() => { resetAskAreaState(); useEditorStore.setState({ document: null }); });
  });

  it('answers an unhandled removal in its own words, and its Healing Brush, engine and Point chips do what they say', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    const doc = createDocument({ name: 'Photo', width: 8, height: 4 });
    act(() => useEditorStore.setState({ document: doc }));
    const heal = { id: 'tool:heal', title: 'Healing Brush', group: 'Tools', keywords: '', enabled: true, run: vi.fn() } as PaletteCommand;
    const onOpenEngine = vi.fn();
    const refused = { ...view, currentDraft: null, refusal: 'unsupported' as const, reply: { kind: 'hint' as const, reason: 'not-understood' as const, text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstood } };
    const removal = render(<AskExperience {...props({ view: refused, editorCommands: [heal], getEditorCommands: () => [heal], onOpenEngine,
      messages: [{ id: 'm1', role: 'user', text: 'remove the cable' } as AskMessage] })} />);
    expect(document.querySelector('[data-ask-reply="true"]')?.textContent).toBe(ASK_THREAD_COPY.removeCannot('cable', true));
    fireEvent.click(screen.getByRole('button', { name: ASK_THREAD_COPY.healingBrush }));
    expect(heal.run).toHaveBeenCalledOnce();
    // The sentence offers the engine, so a control for it is in view (the reply's own, or the chip under the sentence).
    fireEvent.click(screen.getAllByRole('button', { name: ASK_COPY.openInEngine })[0]!);
    expect(onOpenEngine).toHaveBeenCalledWith('remove the cable');
    // With the Healing Brush unavailable the sentence still offers the engine, so the engine chip stays.
    const off = { ...heal, enabled: false } as PaletteCommand;
    removal.rerender(<AskExperience {...props({ view: refused, editorCommands: [off], getEditorCommands: () => [off], onOpenEngine,
      messages: [{ id: 'm1', role: 'user', text: 'remove the cable' } as AskMessage] })} />);
    expect(screen.queryByRole('button', { name: ASK_THREAD_COPY.healingBrush })).toBeNull();
    expect(screen.getAllByRole('button', { name: ASK_COPY.openInEngine }).length).toBeGreaterThan(0);
    removal.unmount();
    render(<AskExperience {...props({ view: refused, messages: [{ id: 'm2', role: 'user', text: 'remove this' } as AskMessage] })} />);
    expect(document.querySelector('[data-ask-reply="true"]')?.textContent).toBe(ASK_THREAD_COPY.pointCannot);
    fireEvent.click(screen.getByRole('button', { name: ASK_THREAD_COPY.point }));
    expect(getAskAreaRawState().toolMode).toBe('point');
    act(() => { resetAskAreaState(); useEditorStore.setState({ document: null }); });
  });

  it('gives Cmd+Z and Cmd+Shift+Z in an empty box to the photo, but leaves a box emptied by hand its own undo', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    const undo = { id: 'editor.edit.undo', title: 'Undo', group: 'Edit', keywords: '', enabled: true, run: vi.fn() } as PaletteCommand;
    const redo = { id: 'editor.edit.redo', title: 'Redo', group: 'Edit', keywords: '', enabled: true, run: vi.fn() } as PaletteCommand;
    const kept = { ...view, currentDraft: null };
    const rendered = render(<AskExperience {...props({ view: kept, getEditorCommands: () => [undo, redo] })} />);
    const box = screen.getByRole('textbox');
    fireEvent.keyDown(box, { key: 'z', metaKey: true });
    expect(undo.run).toHaveBeenCalledOnce();
    fireEvent.keyDown(box, { key: 'z', metaKey: true, shiftKey: true });
    expect(redo.run).toHaveBeenCalledOnce();
    // An open, unkept draft is never undone from under it.
    rendered.rerender(<AskExperience {...props({ view, getEditorCommands: () => [undo, redo] })} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'z', metaKey: true });
    expect(undo.run).toHaveBeenCalledOnce();
    rendered.rerender(<AskExperience {...props({ view: kept, getEditorCommands: () => [undo, redo] })} />);
    // Typed, then emptied by hand: Cmd+Z brings the words back (the box's own undo), not a photo step.
    const typed = screen.getByRole('textbox');
    fireEvent.input(typed, { target: { value: 'warmer' } });
    fireEvent.input(typed, { target: { value: '' } });
    fireEvent.keyDown(typed, { key: 'z', metaKey: true });
    expect(undo.run).toHaveBeenCalledOnce();
  });

  it('does not offer area marking before the first request', () => {
    const onMarkArea = vi.fn();
    render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ brief: null }), onMarkArea })} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.markArea })).toBeNull();
  });

  it('shows a refused short reply without dropping text or pretending new work happened', () => {
    const view = creativeAssignmentViewFixtureV1();
    const input = props({ view, draft: { text: 'that one', context: view.inputContext }, onInput: vi.fn(() => ({ code: 'refused' as const, reason: 'needs-clarification' as const })) });
    render(<AskExperience {...input} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', ctrlKey: true });
    // E1-3: said once in view (the conversation) and once for assistive technology (the status region).
    expect(screen.getAllByText(ASK_COPY.clarification('that one'))).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.setRequestAside }));
    expect(screen.queryByText(ASK_COPY.clarification('that one'))).toBeNull();
    expect(input.onDraftChange).not.toHaveBeenCalled();
    expect(input.onKeep).not.toHaveBeenCalled();
  });

  it('the canvas status has no duplicate composer or publication action', () => {
    const input = props({ view: creativeAssignmentViewFixtureV1({ execution: 'rendering' }) });
    render(<AskCanvasStatus view={input.view} onInput={input.onInput} onRequestReview={input.onRequestReview} />);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_COPY.keep })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.openAsk }));
    expect(input.onRequestReview).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.stop }));
    expect(input.onInput).toHaveBeenCalledExactlyOnceWith({ type: 'stop' });
  });

  it('names the missing Ask source rather than a missing document while a photo is open', () => {
    // D3-1: `askStageCopy` answers noSource for any unbound view, so the strip
    // told a person looking at their own photo to open a document. The host
    // already knows a photo is admissible; the strip now says so.
    const input = props({ view: noSource() });
    const rendered = render(<AskCanvasStatus view={input.view} onInput={input.onInput} onRequestReview={input.onRequestReview} canAdmitCurrentPhoto />);
    expect(screen.getByRole('status').textContent).toBe(ASK_COPY.readyToAdmit);
    expect(screen.queryByText(ASK_COPY.noSource)).toBeNull();

    // With nothing open the same sentence is the true one, and a runtime
    // refusal still outranks the admission arm.
    rendered.rerender(<AskCanvasStatus view={input.view} onInput={input.onInput} onRequestReview={input.onRequestReview} />);
    expect(screen.getByRole('status').textContent).toBe(ASK_COPY.noSource);
    rendered.rerender(<AskCanvasStatus view={{ ...input.view, refusal: 'capacity' }} onInput={input.onInput} onRequestReview={input.onRequestReview} canAdmitCurrentPhoto />);
    expect(screen.getByRole('status').textContent).toBe(ASK_REFUSAL_COPY.capacity);
  });

  it('offers Stop only while there is work to stop', () => {
    // D9-1: the lifecycle enables `stop` in every state but an already-stopped
    // one, so an idle assignment offered to stop nothing.
    const idle = creativeAssignmentViewFixtureV1();
    expect(idle.execution).toBe('idle');
    expect(idle.actions.stop.enabled).toBe(true);
    const input = props({ view: idle });
    const rendered = render(<AskCanvasStatus view={idle} onInput={input.onInput} onRequestReview={input.onRequestReview} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.stop })).toBeNull();
    // Open Ask is never withheld: the way back to the column stays on screen.
    expect(screen.getByRole('button', { name: ASK_COPY.openAsk })).not.toBeNull();

    rendered.rerender(<AskCanvasStatus view={{ ...idle, execution: 'rendering' }} onInput={input.onInput} onRequestReview={input.onRequestReview} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.stop }));
    expect(input.onInput).toHaveBeenCalledExactlyOnceWith({ type: 'stop' });
  });

  it('shows the question beside the editor panels and opens Ask to answer it', () => {
    const view = creativeAssignmentViewFixtureV1({ refusal: 'needs-clarification' });
    const onRequestReview = vi.fn();
    render(<AskCanvasStatus view={view} onInput={vi.fn()} onRequestReview={onRequestReview} />);
    expect(screen.getByRole('status').textContent).toBe(ASK_COPY.clarification(view.brief!.originalText));
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.answerInAsk }));
    expect(onRequestReview).toHaveBeenCalledOnce();
  });

  it('shows the undo hint beside the editor panels when there is no change to undo', () => {
    const text = CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nothingToUndo;
    const view = creativeAssignmentViewFixtureV1({
      refusal: 'needs-clarification',
      reply: { kind: 'hint', reason: 'nothing-to-undo', text },
    });
    render(<AskCanvasStatus view={view} onInput={vi.fn()} onRequestReview={vi.fn()} />);
    expect(screen.getByRole('status').textContent).toBe(text);
    expect(screen.getByRole('button', { name: ASK_COPY.openAsk })).toBeTruthy();
    expect(screen.queryByRole('button', { name: ASK_COPY.answerInAsk })).toBeNull();
  });

  it('UX10 F1: the editor-panels card is owed only while Ask needs the person', () => {
    const idle = creativeAssignmentViewFixtureV1();
    // Idle, ready for words — and the same with nothing bound yet, or after a Keep or a Stop.
    expect(askCanvasStatusNeedsPersonV1(idle)).toBe(false);
    expect(askCanvasStatusNeedsPersonV1(noSource())).toBe(false);
    expect(askCanvasStatusNeedsPersonV1({ ...idle, publication: 'committed' })).toBe(false);
    expect(askCanvasStatusNeedsPersonV1({ ...idle, execution: 'stopped' })).toBe(false);
    // A question or decision waiting.
    expect(askCanvasStatusNeedsPersonV1({ ...idle, refusal: 'needs-clarification' })).toBe(true);
    expect(askCanvasStatusNeedsPersonV1({ ...idle, execution: 'awaiting-choice' })).toBe(true);
    expect(askCanvasStatusNeedsPersonV1({ ...idle, execution: 'paused' })).toBe(true);
    // A request running.
    for (const execution of ['interpreting', 'proposing', 'rendering', 'evaluating', 'pause-requested', 'stopping'] as const) {
      expect(askCanvasStatusNeedsPersonV1({ ...idle, execution })).toBe(true);
    }
    expect(askCanvasStatusNeedsPersonV1({ ...idle, publication: 'committing' })).toBe(true);
    // A failure.
    expect(askCanvasStatusNeedsPersonV1({ ...idle, refusal: 'capacity' })).toBe(true);
    expect(askCanvasStatusNeedsPersonV1({ ...idle, publication: 'uncertain' })).toBe(true);
    expect(askCanvasStatusNeedsPersonV1({ ...idle, sourceStatus: 'changed' })).toBe(true);
    // A result ready to review.
    expect(askCanvasStatusNeedsPersonV1({ ...idle, presentation: 'exact-draft' })).toBe(true);
    expect(askCanvasStatusNeedsPersonV1({ ...idle, presentation: 'progressive-draft' })).toBe(true);
  });

  it('withholds the column Stop before an assignment exists and keeps it for a settled one', () => {
    // G18: on first open the column offered an enabled Stop beside a correctly greyed Mark
    // Area. The opening view is idle with no brief, so there was nothing to stop; once an
    // assignment exists Stop is also how it is abandoned, so the column keeps it there.
    const opening = creativeAssignmentViewFixtureV1({ brief: null });
    expect(opening.execution).toBe('idle');
    expect(opening.actions.stop.enabled).toBe(true);
    const input = props({ view: opening });
    const rendered = render(<AskExperience {...input} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.stop })).toBeNull();

    // A settled assignment is idle too, and Stop there revokes Keep and leaves the draft unkept. UX10 A2: beside the
    // box Stop shows only while something runs, so the settled one is one step away, inside More Options.
    const settled = creativeAssignmentViewFixtureV1();
    expect(settled.brief).not.toBeNull();
    rendered.rerender(<AskExperience {...input} view={settled} />);
    expect(screen.getByRole('button', { name: ASK_COPY.stop }).closest('details[data-ask-advanced="true"]')).toBe(document.querySelector('details[data-ask-advanced="true"]'));

    rendered.rerender(<AskExperience {...input} view={{ ...opening, execution: 'rendering' }} />);
    expect(screen.getAllByRole('button', { name: ASK_COPY.stop })).toHaveLength(1);
    expect(screen.getByRole('button', { name: ASK_COPY.stop }).closest('details[data-ask-advanced="true"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.stop }));
    expect(input.onInput).toHaveBeenCalledExactlyOnceWith({ type: 'stop' });
  });

  it('labels a displayed progressive draft, announces it politely once, and flips on the exact frame', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const draft = checked.currentDraft!;
    const rendering: CreativeAssignmentViewV1 = { ...checked, displayedFrame: null, publicationReview: null, presentation: 'live-document',
      execution: 'rendering', announcement: { id: 'announcement-working', code: 'working' },
      actions: { ...checked.actions, keep: { enabled: false, reason: 'proof-unavailable' } } };
    const progressive = { displayId: 'display-1', branchId: draft.branchId, graphDigest: draft.graphDigest };
    const input = props({ view: rendering, progressive });
    const rendered = render(<AskExperience {...input} />);
    expect(screen.getByText(ASK_COPY.draftPreview)).not.toBeNull();
    expect(screen.getByText(ASK_COPY.checkingDraft)).not.toBeNull();
    const status = screen.getByRole('status');
    expect(status.textContent).toBe(ASK_COPY.progressiveShown);
    const announced = status.firstElementChild;
    // A newer view revision over the same settled display re-announces nothing.
    rendered.rerender(<AskExperience {...input} view={{ ...rendering, viewRevision: rendering.viewRevision + 1 }} />);
    expect(screen.getByRole('status').firstElementChild).toBe(announced);
    // The exact frame for this same draft is the flip: label off, checked stage, Keep offered.
    rendered.rerender(<AskExperience {...input} view={checked} />);
    expect(screen.queryByText(ASK_COPY.draftPreview)).toBeNull();
    expect(screen.getByText(ASK_COPY.fullSizeDraft)).not.toBeNull();
    expect((screen.getByRole('button', { name: ASK_COPY.keep }) as HTMLButtonElement).disabled).toBe(false);
    expect(input.onKeep).not.toHaveBeenCalled();
  });

  it('states the missing document once and points the composer at the sentence already on screen', () => {
    // G18: the hub's Ask entry lands in an editor with no document, and the column printed the
    // same sentence twice — once as the stage line, once as the composer's own reason.
    const input = props({ view: noSource() });
    render(<AskExperience {...input} />);
    expect(screen.getAllByText(ASK_COPY.noSource)).toHaveLength(1);
    const described = screen.getByRole('textbox').getAttribute('aria-describedby')?.split(' ') ?? [];
    const reason = described[described.length - 1]!;
    expect(document.getElementById(reason)?.textContent).toBe(ASK_COPY.noSource);
  });

  it('gives context invalidation its own reason and renders any blocking reason exactly once', () => {
    const base = creativeAssignmentViewFixtureV1();
    // R31: this reason is about the withdrawn draft, not about words written against an older view.
    expect(ASK_REFUSAL_COPY['stale-context']).not.toBe(ASK_COPY.staleDraft);
    const view: CreativeAssignmentViewV1 = { ...base, refusal: 'stale-context',
      actions: { ...base.actions, submit: { enabled: false, reason: 'stale-context' }, steer: { enabled: false, reason: 'stale-context' } } };
    const input = props({ view, draft: { text: 'warmer overall', context: view.inputContext } });
    const rendered = render(<AskExperience {...input} />);
    expect(screen.getAllByText(ASK_REFUSAL_COPY['stale-context'])).toHaveLength(1);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe(ASK_REFUSAL_COPY['stale-context']);
    const field = screen.getByRole('textbox');
    expect(field.getAttribute('aria-describedby')?.split(' ')).toContain(status.id);
    // With nothing announced, the composer still states its own reason in its own words.
    rendered.rerender(<AskExperience {...input} view={{ ...view, refusal: null, viewRevision: view.viewRevision + 1 }} />);
    const only = screen.getAllByText(ASK_REFUSAL_COPY['stale-context']);
    expect(only).toHaveLength(1);
    expect(only[0]!.closest('form')).not.toBeNull();
  });

  it('shows an asynchronous runtime refusal after the original submission was accepted', () => {
    const view = creativeAssignmentViewFixtureV1();
    const input = props({ view, draft: { text: 'more detail', context: view.inputContext }, onInput: vi.fn(() => ({ code: 'accepted' as const })) });
    const rendered = render(<AskExperience {...input} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    rendered.rerender(<AskExperience {...input} view={{ ...view, viewRevision: 2, refusal: 'capacity' }} />);
    expect(screen.getByText(ASK_REFUSAL_COPY.capacity)).not.toBeNull();
    expect(field.value).toBe(input.draft.text);
    expect(input.onDraftChange).not.toHaveBeenCalled();
    rendered.rerender(<AskExperience {...input} view={{ ...view, viewRevision: 3, refusal: null }} />);
    expect(screen.queryByText(ASK_REFUSAL_COPY.capacity)).toBeNull();
  });
});

describe('Ask after a request (UX10)', () => {
  const request = 'Make the glass card a solid dark navy blue';
  const messages = [{ id: 'message-1', role: 'user' as const, text: request, requestOrdinal: 1 }];
  const outsideOptions = (element: Element) => element.closest('details[data-ask-advanced="true"]') === null;

  it('keeps the view switcher, involvement and the launchers in More Options, with one status sentence above the box', () => {
    const view = creativeAssignmentViewFixtureV1({ refusal: 'needs-clarification' });
    render(<AskExperience {...props({ view, messages, onMarkArea: vi.fn(), sourceLabel: 'Sample',
      slots: { optionActions: <button type="button">Reviewed Areas…</button>, sourceActions: <p>Held protection</p> } })} />);
    const options = document.querySelector<HTMLDetailsElement>('details[data-ask-advanced="true"]')!;
    // E1-4: the header row carries only the icon; the switcher and involvement are inside the popover it opens.
    expect(options.closest('[data-ask-header="true"]')).not.toBeNull();
    expect(options.open).toBe(false);
    expect(within(options).getByRole('navigation', { name: ASK_COPY.bodyNavigation })).toBeTruthy();
    expect(within(options).getByRole('button', { name: ASK_COPY.latestRequest })).toBeTruthy();
    expect(within(options).getByRole('button', { name: 'Reviewed Areas…' })).toBeTruthy();
    for (const name of [ASK_COPY.latestRequest, 'Reviewed Areas…', ASK_COPY.stop, ASK_COPY.markArea]) {
      expect(screen.queryAllByRole('button', { name }).filter(outsideOptions)).toEqual([]);
    }
    // Standing state about the photo is not an option: it stays above the box.
    expect(outsideOptions(screen.getByText('Held protection'))).toBe(true);
    expect(screen.getByRole('status').textContent).toBe(ASK_COPY.clarification(request));
    // E1-3: the question is said once in view, as Ask's line in the conversation above the box; the status region still
    // announces it, off the visible line.
    expect(screen.getByRole('status').className).toContain('sr-only');
    expect(document.querySelector('[data-ask-question="true"]')!.textContent).toContain(ASK_COPY.clarification(request));
    expect(screen.getByText(ASK_COPY.readyNext).className).toContain('sr-only');
  });

  it('shows the stage line when nothing outranks it', () => {
    render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ execution: 'rendering' }), messages })} />);
    // ASKTOUR: a running request is narrated under its words; the band keeps the sentence off the visible line.
    expect(document.querySelector('[data-ask-working="true"]')!.textContent).toContain('Making your draft…');
    expect(screen.getAllByText('Making your draft…').filter(element => !element.closest('.sr-only'))).toHaveLength(1);
    expect(screen.getByRole('status').className).toContain('sr-only');
  });

  it('keeps readyToAdmit off the visible stage band above an existing conversation so it never overlaps Request 1', () => {
    render(<AskExperience {...props({ view: noSource(), canAdmitCurrentPhoto: true, messages })} />);
    expect(screen.getByText(ASK_COPY.readyToAdmit).className).toContain('sr-only');
  });

  it('answers a request the quick edits cannot make with one sentence and one button that opens the engine with the words', () => {
    const onOpenEngine = vi.fn();
    const onInput = vi.fn();
    const view = creativeAssignmentViewFixtureV1({ refusal: 'unsupported' });
    const rendered = render(<AskExperience {...props({ view, messages, onOpenEngine, onInput })} />);
    expect(screen.getByRole('status').textContent).toBe(ASK_COPY.engineReply);
    expect(screen.queryByText(ASK_REFUSAL_COPY.unsupported)).toBeNull();
    const reply = document.querySelector('[data-ask-help="engine"]')!;
    expect(within(reply as HTMLElement).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.openInEngine }));
    expect(onOpenEngine).toHaveBeenCalledExactlyOnceWith(request);
    // It opens; it sends nothing to Ask or anywhere else.
    expect(onInput).not.toHaveBeenCalled();
    // Unsent words in the box are the words carried.
    rendered.rerender(<AskExperience {...props({ view, messages, onOpenEngine, draft: { text: 'Navy, please', context: view.inputContext } })} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.openInEngine }));
    expect(onOpenEngine).toHaveBeenLastCalledWith('Navy, please');
    // An unsupported request gets the same answer, in place of the quick-edit starters.
    rendered.rerender(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ brief: null, refusal: 'unsupported' }), messages, onOpenEngine })} />);
    expect(screen.getByRole('button', { name: ASK_COPY.openInEngine })).toBeTruthy();
    expect(screen.queryByRole('region', { name: ASK_COPY.help })).toBeNull();
  });

  it('answers a spot request with marking instructions when the local handoff is available', () => {
    const store = useEditorStore.getState;
    const size = { width: 100, height: 100 };
    store().setDocument(addLayer(createDocument({ name: 'Photo', ...size }), createRasterLayer({ name: 'Photo', ...size })));
    const commands = [{ id: 'tool:heal', title: 'Healing Brush', group: 'Tools', enabled: true,
      run: () => store().setActiveTool('heal') }];
    const onOpenEngine = vi.fn();
    try {
      render(<AskExperience {...props({
        view: creativeAssignmentViewFixtureV1({ currentDraft: null, refusal: 'unsupported', execution: 'idle' }),
        messages: [{ id: 'spot-1', role: 'user', text: 'Heal these small dust spots' }],
        editorCommands: commands, getEditorCommands: () => commands, onOpenEngine,
      })} />);
      expect(screen.getByText(ASK_COPY.clickSpot)).toBeTruthy();
      expect(screen.queryByText(ASK_REFUSAL_COPY.unsupported)).toBeNull();
      expect(screen.queryByRole('button', { name: ASK_COPY.openInEngine })).toBeNull();
    } finally {
      cleanup();
      store().setDocument(null);
    }
  });

  it.each(['selection', 'mark'] as const)('with an area marked (%s), a dust request is the repair inside it, never “click each spot”', kind => {
    const store = useEditorStore.getState;
    const size = { width: 100, height: 100 };
    const doc = addLayer(createDocument({ name: 'Photo', ...size }), createRasterLayer({ name: 'Photo', ...size }));
    const selection = { ...rasterizeRectangle({ x: 10, y: 10, w: 20, h: 20 }, { width: 100, height: 100, antialias: false }) };
    store().setDocument(kind === 'selection' ? { ...doc, selection } : doc);
    if (kind === 'mark') {
      const mask = new Float32Array(100 * 100); for (let y = 10; y < 30; y += 1) mask.fill(1, y * 100 + 10, y * 100 + 30);
      const live = store().document!;
      act(() => setAskMarkedArea({ documentId: live.id, revision: live.revision, width: 100, height: 100 }, mask));
    }
    const commands = [{ id: 'tool:heal', title: 'Healing Brush', group: 'Tools', enabled: true, run: vi.fn() }];
    try {
      render(<AskExperience {...props({
        view: creativeAssignmentViewFixtureV1({ currentDraft: null, refusal: 'unsupported', execution: 'idle' }),
        messages: [{ id: 'spot-1', role: 'user', text: 'remove the dust' }],
        editorCommands: commands, getEditorCommands: () => commands,
      })} />);
      expect(screen.queryByText(ASK_COPY.clickSpot)).toBeNull();
      expect(commands[0]!.run).not.toHaveBeenCalled();
    } finally {
      cleanup();
      act(() => resetAskAreaState());
      store().setDocument(null);
    }
  });

  it('asks for a revision and offers no engine even when one is available', () => {
    const view = creativeAssignmentViewFixtureV1({ refusal: 'needs-clarification' });
    const onReply = vi.fn();
    const rendered = render(<AskExperience {...props({ view, messages, onReply, onOpenEngine: vi.fn(), onConnectEngine: vi.fn() })} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.openInEngine })).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(ASK_COPY.clarification(request));
    // A first request has nothing to revise yet.
    expect(screen.getByRole('status').textContent).not.toMatch(/\brevis/iu);
    expect(onReply).toHaveBeenLastCalledWith(ASK_COPY.clarification(request), false);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.writeReply }));
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
    rendered.rerender(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1(), messages, onOpenEngine: vi.fn() })} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.openInEngine })).toBeNull();
  });

  /**
   * E1-4: More Options is a popover that opens from its icon in the 44 px header row, over the body. Nothing of it is in
   * the composer band, so opening it cannot move the composer. jsdom has no layout: the geometry is looked at in a real
   * browser.
   */
  it('opens More Options as a capped, scrolling popover from the header row, away from the composer band', () => {
    render(<AskExperience {...props({ messages, slots: { optionActions: <button type="button">Reviewed Areas…</button> } })} />);
    const options = document.querySelector<HTMLDetailsElement>('details[data-ask-advanced="true"]')!;
    expect(options.closest('[data-ask-header-band="true"]')).not.toBeNull();
    expect(options.closest('[data-ask-composer-band="true"]')).toBeNull();
    const content = options.querySelector('summary')!.nextElementSibling!;
    expect(content.className).toContain('absolute');
    expect(content.className).toContain('w-80');
    expect(content.className).toContain('max-h-[calc(100dvh-160px)]');
    expect(content.className).toContain('overflow-y-auto');
    const header = document.querySelector('[data-ask-header-band="true"]')!;
    expect(header.className).toContain('h-11');
    expect(header.className).not.toContain('overflow-y-auto');
  });

  const openOptions = () => {
    const options = document.querySelector<HTMLDetailsElement>('details[data-ask-advanced="true"]')!;
    options.open = true;
    return options;
  };
  const summaryOf = (options: HTMLDetailsElement) => options.querySelector('summary')!;

  it('closes More Options when an option starts something in the conversation or the decision area', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    const onMarkArea = vi.fn();
    const onInput = vi.fn(() => ({ code: 'accepted' as const }));
    const onSeries = vi.fn();
    const input = props({ view, messages, onMarkArea, onInput,
      slots: { optionActions: <AskOptionAction onAction={onSeries}>Series From Kept</AskOptionAction> } });
    const rendered = render(<AskExperience {...input} />);

    // Each closes the disclosure and leaves focus on its summary, not on a control that is no longer shown.
    for (const [name, effect] of [[ASK_COPY.markArea, () => expect(onMarkArea).toHaveBeenCalledOnce()],
      [ASK_COPY.stop, () => expect(onInput).toHaveBeenCalledExactlyOnceWith({ type: 'stop' })],
      ['Series From Kept', () => expect(onSeries).toHaveBeenCalledOnce()]] as const) {
      const options = openOptions();
      const option = within(options).getByRole('button', { name });
      option.focus();
      fireEvent.click(option);
      effect();
      expect(options.open, name).toBe(false);
      expect(document.activeElement, name).toBe(summaryOf(options));
    }

    // Latest Request opens what it names, and that takes focus.
    const options = openOptions();
    const latest = within(options).getByRole('button', { name: ASK_COPY.latestRequest });
    latest.focus();
    fireEvent.click(latest);
    expect(options.open).toBe(false);
    expect(document.activeElement?.tagName).toBe('LI');
    expect(document.activeElement?.textContent).toContain(request);

    // Sending a request closes it too; focus stays in the box it was sent from.
    onInput.mockClear();
    rendered.rerender(<AskExperience {...input} draft={{ text: 'warmer still', context: view.inputContext }} />);
    openOptions();
    const box = screen.getByRole('textbox');
    box.focus();
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    expect(onInput).toHaveBeenCalledOnce();
    expect(options.open).toBe(false);
    expect(document.activeElement).toBe(box);
  });

  it('closes More Options onto a picked view, and leaves it open while a person changes involvement or reads an option it holds', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    const onBodyChange = vi.fn();
    const onInput = vi.fn(() => ({ code: 'accepted' as const }));
    render(<AskExperience {...props({ view, messages, onBodyChange, onInput, onMarkArea: vi.fn(),
      slots: { optionActions: <button type="button">Reviewed Areas…</button> } })} />);
    const options = openOptions();
    fireEvent.click(within(options).getByRole('radio', { name: ASK_COPY.context }));
    expect(onBodyChange).toHaveBeenCalledExactlyOnceWith('context');
    // A picked view closes the menu so the body it changed is seen.
    expect(options.open).toBe(false);
    openOptions();
    const involvement = within(options).getByRole('combobox');
    const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
    proto.hasPointerCapture ??= () => false; proto.setPointerCapture ??= () => undefined;
    proto.releasePointerCapture ??= () => undefined; proto.scrollIntoView ??= () => undefined;
    act(() => { involvement.focus(); });
    fireEvent.keyDown(involvement, { key: 'Enter' });
    const other = screen.getAllByRole('option').find(option => option.getAttribute('aria-selected') !== 'true')!;
    fireEvent.click(other);
    expect(onInput).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'set-involvement' }));
    expect(options.open).toBe(true);
    // A launcher that opens its review inside the disclosure does not call the close, so the review stays in view.
    fireEvent.click(within(options).getByRole('button', { name: 'Reviewed Areas…' }));
    expect(options.open).toBe(true);
  });

  it('leaves the composer band exactly as it is while More Options is open', () => {
    render(<AskExperience {...props({ messages })} />);
    const band = document.querySelector('[data-ask-composer-band="true"]')!;
    const before = band.className;
    expect(band.className).toContain('sticky');
    // The popover is outside the band, so the band's `:has(details[open])` flow rule has nothing to read.
    openOptions();
    expect(band.matches(':has(details[open])')).toBe(false);
    expect(band.className).toBe(before);
  });
});


describe('subject and background limitations', () => {
  it.each(['none', 'committed'] as const)('offers selection tools and a connected engine without hiding the current refusal behind %s work', publication => {
    const onOpenEngine = vi.fn(), onInput = vi.fn(), run = vi.fn();
    const view = creativeAssignmentViewFixtureV1({ brief: null, refusal: 'unsupported', publication });
    const commands = [{ id: 'tool:lasso', title: 'Lasso', group: 'Tools', enabled: true, run }];
    render(<AskExperience {...props({ view, subjectBackgroundFailure: SUBJECT_BACKGROUND_REFUSAL_COPY['no-subject'],
      messages: [{ id: 'request', role: 'user', text: 'blur the background' }],
      draft: { text: 'blur the background', context: view.inputContext }, editorCommands: commands,
      getEditorCommands: () => commands, onInput, onOpenEngine })} />);
    expect(screen.getAllByText(SUBJECT_BACKGROUND_REFUSAL_COPY['no-subject']).length).toBeGreaterThan(0);
    const status = screen.getAllByRole('status').find(element => element.textContent === SUBJECT_BACKGROUND_REFUSAL_COPY['no-subject']);
    expect(status).toBeTruthy();
    expect(status!.classList.contains('sr-only')).toBe(false);
    expect(document.querySelector('[data-ask-reply="true"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Lasso' })).toBeTruthy();
    expect(onOpenEngine).not.toHaveBeenCalled(); expect(onInput).not.toHaveBeenCalled(); expect(run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.openInEngine }));
    expect(onOpenEngine).toHaveBeenCalledExactlyOnceWith('blur the background');
    expect(onInput).not.toHaveBeenCalled();
  });
  it('does not offer the engine when disconnected or retain the limitation after success', () => {
    const view = creativeAssignmentViewFixtureV1({ brief: null, refusal: 'unsupported' });
    const mounted = render(<AskExperience {...props({ view, subjectBackgroundFailure: SUBJECT_BACKGROUND_REFUSAL_COPY['too-large'] })} />);
    const status = screen.getAllByRole('status').find(element => element.textContent === SUBJECT_BACKGROUND_REFUSAL_COPY['too-large']);
    expect(status).toBeTruthy();
    expect(status!.classList.contains('sr-only')).toBe(false);
    expect(screen.queryByRole('button', { name: ASK_COPY.openInEngine })).toBeNull();
    expect(document.querySelector('[data-ask-engine-entry]')?.hasAttribute('hidden')).toBe(true);
    mounted.rerender(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ brief: null }) })} />);
    expect(screen.queryByText(SUBJECT_BACKGROUND_REFUSAL_COPY['too-large'])).toBeNull();
  });
});


it('keeps protection options in More Options for a subject draft and preserves ordinary region placement', () => {
  const view = creativeAssignmentViewFixtureV1();
  const slots = { sourceActions: <p data-testid="source-actions">Protection options</p> };
  const mounted = render(<AskExperience {...props({ view, slots, subjectBackgroundDraft: true })} />);
  expect(screen.getByTestId('source-actions').closest('details')).toBeTruthy();
  mounted.rerender(<AskExperience {...props({ view, slots })} />);
  expect(screen.getByTestId('source-actions').closest('details')).toBeNull();
});

it.each(['Export my shop customer list as a spreadsheet', 'Draft an email to my supplier', 'Add a column to the spreadsheet'])(
  'answers a non-photo request without an engine offer: %s', text => {
    const onConnectEngine = vi.fn(), onOpenEngine = vi.fn(), onCheckEngine = vi.fn();
    render(<AskExperience {...props({
      view: creativeAssignmentViewFixtureV1({ refusal: 'unsupported', reply: { kind: 'hint', reason: 'not-understood', text: 'Old fallback' } }),
      messages: [{ id: 'one', role: 'user', text }], onConnectEngine, onOpenEngine, onCheckEngine,
    })} />);
    expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(ASK_COPY.photoEditsOnly);
    expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_COPY.openInEngine })).toBeNull();
    expect(onCheckEngine).not.toHaveBeenCalled();
    expect(onOpenEngine).not.toHaveBeenCalled();
  },
);

it('keeps all of a preservation clause in the engine fallback', () => {
  const text = 'Recolor the blue locker forest green, keeping the long brushed steel handles silver';
  expect(ASK_COPY.enginePromptForRequest(text)).toContain(text);
  expect(ASK_COPY.engineOneLineLink(text)).toContain(text);
});

it.each([false, true])('makes opposing directions answerable over the current photo or a retained draft (%s)', async retained => {
  const base = retained ? await creativeAssignmentCheckedViewFixtureV1() : creativeAssignmentViewFixtureV1();
  const text = 'Make it warmer and cooler';
  const onInput = vi.fn(), onOpenEngine = vi.fn();
  render(<AskExperience {...props({
    view: { ...base, refusal: 'needs-clarification', reply: { kind: 'hint', reason: 'unclear', text: 'Unclear' } },
    messages: [{ id: 'questioned', role: 'user', text }], onInput, onOpenEngine,
  })} />);
  expect(document.querySelector('[data-ask-question="true"]')!.textContent).toContain(ASK_COPY.temperatureQuestion);
  expect(screen.getByRole('button', { name: ASK_COPY.warmerAnswer.label })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.coolerAnswer.label }));
  expect(onInput).toHaveBeenCalledWith(expect.objectContaining({ text: ASK_COPY.coolerAnswer.words, context: base.inputContext }));
  expect(screen.queryByRole('button', { name: ASK_COPY.keep }) !== null).toBe(retained);
  expect(onOpenEngine).not.toHaveBeenCalled();
});

it('names each change of a several-part request and offers no unrelated preset (showcase item 6)', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const text = 'warm golden hour glow with a soft vignette';
  const clause = { ...checked.brief!.clauses[0]!, clauseId: 'several', wording: text, support: 'needs-clarification' as const, assessment: 'unserved' as const, operation: null };
  const base = creativeAssignmentViewFixtureV1();
  const portra = { id: 'editor.preset.look.portra-soft', title: 'Apply Portra Soft Look', group: 'Look Presets', keywords: 'warm golden hour glow soft vignette film', enabled: true, run: vi.fn() };
  const onInput = vi.fn();
  render(<AskExperience {...props({
    view: { ...base, brief: { ...checked.brief!, originalText: text, clauses: [clause] }, refusal: 'needs-clarification', reply: { kind: 'hint', reason: 'unclear', text: 'Unclear' } },
    messages: [{ id: 'several-1', role: 'user', text }], onInput, editorCommands: [portra], getEditorCommands: () => [portra],
  })} />);
  const question = document.querySelector('[data-ask-question="true"]')!.textContent!;
  expect(question).toContain(ASK_COPY.partsQuestion(['warm golden hour glow', 'a soft vignette'], ['Golden hour', 'Vignette']));
  expect(question).not.toContain(ASK_COPY.clarification(text));
  expect(screen.queryByRole('button', { name: portra.title })).toBeNull();
  const actions = document.querySelector('[data-ask-clarification-actions="true"]') as HTMLElement;
  expect(within(actions).getAllByRole('button').map(button => button.textContent)).toEqual([ASK_COPY.partsBoth(2), 'Golden hour', 'Vignette', ASK_COPY.writeReply]);
  fireEvent.click(within(actions).getByRole('button', { name: ASK_COPY.partsBoth(2) }));
  expect(onInput).toHaveBeenCalledWith(expect.objectContaining({ text: 'golden hour and vignette', context: base.inputContext }));
});

it('shows one disconnected-engine reply, announces it once, and waits for the connect click', async () => {
  const connect = vi.fn();
  const base = creativeAssignmentViewFixtureV1({ refusal: 'unsupported', reply: { kind: 'hint', reason: 'not-understood', text: 'Old fallback' } });
  const input = props({ view: base, messages: [{ id: 'one', role: 'user', text: 'Add a red balloon' }], onConnectEngine: connect });
  const mounted = render(<AskExperience {...input} />);
  const expected = ASK_COPY.enginePromptForRequest('Add a red balloon');
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(expected);
  expect(document.querySelector('[role="status"]')?.textContent).toBe(expected);
  expect(screen.queryByText('Old fallback')).toBeNull();
  expect(screen.queryByRole('region', { name: ASK_STEP_COPY.notDone })).toBeNull();
  expect(screen.queryByText(ASK_REFUSAL_COPY.unsupported)).toBeNull();
  expect(connect).not.toHaveBeenCalled();
  const live = document.querySelector('[role="status"]')!.firstChild;
  mounted.rerender(<AskExperience {...input} view={{ ...base, viewRevision: base.viewRevision + 1 }} />);
  expect(document.querySelector('[role="status"]')!.firstChild).toBe(live);
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.connectEngine }));
  expect(connect).toHaveBeenCalledExactlyOnceWith('Add a red balloon');
  // A second generation request in the same conversation collapses to a one-line link.
  mounted.rerender(<AskExperience {...input} messages={[
    { id: 'one', role: 'user', text: 'Add a red balloon', reply: expected },
    { id: 'two', role: 'user', text: 'Remove the lamppost' },
  ]} />);
  expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  const link = screen.getByRole('button', { name: ASK_COPY.engineOneLineLink('Remove the lamppost') });
  fireEvent.click(link);
  expect(connect).toHaveBeenLastCalledWith('Remove the lamppost');
});

it('keeps a mixed draft and its unmet work visible with a one-line link for the rest', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const connect = vi.fn();
  const unmet = { ...checked.brief!.clauses[0]!, clauseId: 'balloon', wording: 'Add a red balloon', support: 'unsupported' as const, operation: null };
  const input = props({ view: { ...checked, refusal: null, reply: { kind: 'draft', text: 'Warmer; balloon not changed', parts: [], skipped: ['Add a red balloon'] }, brief: { ...checked.brief!, clauses: [...checked.brief!.clauses, unmet] } },
    messages: [{ id: 'one', role: 'user', text: 'Warmer and add a red balloon' }], onConnectEngine: connect });
  const mounted = render(<AskExperience {...input} />);
  expect(screen.getByRole('region', { name: ASK_STEP_COPY.notDone })).toBeTruthy();
  expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  expect(screen.getByRole('button', { name: ASK_COPY.keep })).toBeTruthy();
  const remainderLink = screen.getByRole('button', { name: ASK_COPY.engineOneLineLink('Add a red balloon') });
  fireEvent.click(remainderLink);
  expect(connect).toHaveBeenCalledExactlyOnceWith('Add a red balloon');
  mounted.rerender(<AskExperience {...input} view={{ ...input.view, reply: { kind: 'draft', text: 'More contrast', parts: [] } }}
    messages={[...input.messages!, { id: 'two', role: 'user', text: 'More contrast' }]} />);
  expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  expect(document.querySelector('[data-ask-engine-link]')).toBeNull();
  expect(screen.getByRole('region', { name: ASK_STEP_COPY.notDone })).toBeTruthy();
});

it('answers an unsupported follow-up once while preserving the older draft', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const unmet = { ...checked.brief!.clauses[0]!, clauseId: 'balloon', wording: 'Add a red balloon', support: 'unsupported' as const, operation: null };
  render(<AskExperience {...props({ view: { ...checked, refusal: 'unsupported', reply: { kind: 'hint', reason: 'not-understood', text: 'Old fallback' },
    brief: { ...checked.brief!, clauses: [...checked.brief!.clauses, unmet] } },
    messages: [{ id: 'one', role: 'user', text: 'Add a red balloon' }], onConnectEngine: vi.fn() })} />);
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(ASK_COPY.requestNotApplied(ASK_COPY.enginePromptForRequest('Add a red balloon')));
  expect(screen.queryByText('Old fallback')).toBeNull();
  expect(screen.queryByRole('region', { name: ASK_STEP_COPY.notDone })).toBeNull();
  expect(screen.getAllByRole('button', { name: ASK_COPY.connectEngine })).toHaveLength(1);
});

it('keeps Undo beside the receipt after keeping a mixed result', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const onUndo = vi.fn();
  render(<AskExperience {...props({ view: { ...checked, publication: 'committed', decision: { decisionId: 'partial', kind: 'partial', attempt: creativeAssignmentAttemptFixtureV1(), branchIds: [checked.currentDraft!.branchId], clauseIds: [], delegatedResolutionAllowed: false },
    reply: { kind: 'draft', text: 'Warmer', parts: [], skipped: ['Add a balloon'] } },
    messages: [{ id: 'one', role: 'user', text: 'Warmer and add a balloon' }],
    onConnectEngine: vi.fn(), keptUndo: { available: true, undone: false, onUndo } })} />);
  expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  expect(screen.getByRole('button', { name: ASK_COPY.engineOneLineLink('Add a balloon') })).toBeTruthy();
  expect(screen.queryByRole('button', { name: ASK_COPY.keepPartial })).toBeNull();
  expect(screen.getByRole('status').textContent).toBe(ASK_ANNOUNCEMENT_COPY.committed);
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.undoKeep }));
  expect(onUndo).toHaveBeenCalledOnce();
});

it('does not retain the old reply while a successor is queued or still rendering', async () => {
  const base = await creativeAssignmentCheckedViewFixtureV1();
  const onReply = vi.fn();
  const input = props({ view: { ...base, reply: { kind: 'draft', text: 'Old reply', parts: [] },
    successor: { text: 'New request', context: base.inputContext!, status: 'queued' } },
    messages: [{ id: 'next', role: 'user', text: 'New request' }], onReply });
  const mounted = render(<AskExperience {...input} />);
  expect(onReply).not.toHaveBeenCalled();
  mounted.rerender(<AskExperience {...input} view={{ ...input.view, successor: null, execution: 'rendering' }} />);
  expect(onReply).not.toHaveBeenCalled();
  mounted.rerender(<AskExperience {...input} view={{ ...input.view, successor: null, execution: 'idle',
    reply: { kind: 'draft', text: 'New reply', parts: [] } }} />);
  expect(onReply).toHaveBeenCalledExactlyOnceWith('New reply.', true);
});

it('puts the first-screen invitation and chips in the body and preserves the composer after a request', async () => {
  const empty = creativeAssignmentViewFixtureV1({ brief: null });
  const mounted = render(<AskExperience {...props({ view: empty })} />);
  const composer = screen.getByRole('textbox');
  const starters = screen.getByRole('group', { name: ASK_COPY.starters });
  expect(starters.closest('[data-ask-conversation-scroll]')).toBeTruthy();
  expect(starters.closest('[data-ask-composer-band]')).toBeNull();
  expect(screen.getByText(ASK_STARTING_POINTS_COPY.intro)).toBeTruthy();
  mounted.rerender(<AskExperience {...props()} />);
  // The request folds the invitation away: inert while it goes, then gone.
  expect(screen.getByText(ASK_STARTING_POINTS_COPY.intro).closest('[inert]')).toBeTruthy();
  await waitFor(() => expect(screen.queryByText(ASK_STARTING_POINTS_COPY.intro)).toBeNull());
  expect(screen.getByRole('textbox')).toBe(composer);
});

it('drafts subject requests on click but never auditions or prepares them on hover', async () => {
  const onInput = vi.fn();
  const audition = vi.fn();
  const onKeep = vi.fn();
  const ranked = [
    ASK_SUBJECT_STARTERS[0]!.text,
    ASK_STARTERS[0]!.text,
    ASK_STARTERS[4]!.text,
    ASK_SUBJECT_STARTERS[1]!.text,
    ASK_SUBJECT_STARTERS[2]!.text,
  ];
  const looks = Object.fromEntries(ranked.map(text => [text, `data:image/jpeg;base64,${encodeURIComponent(text)}`]));
  render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ brief: null }), subjectBackgroundEligible: true,
    onInput, onKeep, photo: { audition, endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn(),
      starterThumbnails: { plainUrl: 'data:image/jpeg;base64,plain', looks, ranked } } })} />);
  fireEvent.click(screen.getByRole('button', { name: ASK_STARTING_POINTS_COPY.moreStartingPoints }));
  vi.useFakeTimers();
  try {
    for (const starter of ASK_SUBJECT_STARTERS) {
      const button = screen.getByRole('button', { name: starter.label });
      fireEvent.pointerEnter(button, { pointerType: 'mouse' });
      await vi.advanceTimersByTimeAsync(200);
      expect(audition).not.toHaveBeenCalled();
      expect(onInput).not.toHaveBeenCalled();
      fireEvent.click(button);
      expect(onInput).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'submit', text: starter.text }));
      onInput.mockClear();
    }
    expect(onKeep).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it('offers White background on-device, shows skeleton starters immediately, and gates engine starters on connection', () => {
  const onOpenEngineStarter = vi.fn(), onInput = vi.fn();
  const base = props({
    view: creativeAssignmentViewFixtureV1({ brief: null }),
    subjectBackgroundEligible: true,
    engineConnected: false,
    onOpenEngineStarter,
    onInput,
    photo: {
      audition: vi.fn(),
      endAudition: vi.fn(),
      auditioning: false,
      captureBefore: vi.fn(),
      starterThumbnails: { plainUrl: null, looks: {} },
    },
  });
  const mounted = render(<AskExperience {...base} />);

  const whiteBg = screen.getByRole('button', { name: 'White background' });
  expect(whiteBg.getAttribute('data-ask-starter')).toBe('on-device');
  expect(whiteBg.getAttribute('data-ask-starter-tile')).toBe('background');

  // Until the photo's ranking is known the grid holds unlabelled photo tiles (no pulse), so no label moves later.
  expect(document.querySelectorAll('[data-ask-starter-tile="featured"]')).toHaveLength(0);
  const placeholders = [...document.querySelectorAll<HTMLElement>('[data-ask-starter-placeholder]')];
  expect(placeholders.length).toBeGreaterThan(0);
  for (const tile of placeholders) {
    expect(tile.getAttribute('aria-hidden')).toBe('true');
    expect(tile.querySelector('[data-ask-starter-thumb="placeholder"]')?.className).not.toContain('animate-pulse');
  }

  expect(screen.queryByRole('group', { name: ASK_COPY.withEngine })).toBeNull();
  for (const starter of ASK_ENGINE_STARTERS) {
    expect(screen.queryByRole('button', { name: starter.label })).toBeNull();
  }

  mounted.rerender(<AskExperience {...base} engineConnected />);
  expect(screen.getByRole('group', { name: ASK_COPY.withEngine })).toBeTruthy();
  for (const starter of ASK_ENGINE_STARTERS) {
    expect(screen.getByRole('button', { name: starter.label }).getAttribute('data-ask-starter')).toBe('engine');
  }
});

it('opens engine starting points without sending or keeping, and hides them when disconnected', () => {
  const onOpenEngineStarter = vi.fn(), onSendToEngine = vi.fn(), onInput = vi.fn(), onKeep = vi.fn(), onDraftChange = vi.fn();
  const input = props({ onDraftChange, view: creativeAssignmentViewFixtureV1({ brief: null }), engineConnected: true, onOpenEngineStarter, onSendToEngine, onInput, onKeep });
  const mounted = render(<AskExperience {...input} />);
  expect(screen.getByRole('group', { name: ASK_COPY.withEngine })).toBeTruthy();
  for (const starter of ASK_ENGINE_STARTERS) {
    fireEvent.click(screen.getByRole('button', { name: starter.label }));
    if (isOpenEndedStarter(starter.text)) {
      expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ text: starter.text }));
    } else expect(onOpenEngineStarter).toHaveBeenLastCalledWith(starter.text);
  }
  expect(onOpenEngineStarter).toHaveBeenCalledTimes(ASK_ENGINE_STARTERS.filter(starter => !isOpenEndedStarter(starter.text)).length);
  expect(onSendToEngine).not.toHaveBeenCalled();
  expect(onInput).not.toHaveBeenCalled();
  expect(onKeep).not.toHaveBeenCalled();
  mounted.rerender(<AskExperience {...input} onSendToEngine={undefined} />);
  expect(screen.getByRole('group', { name: ASK_COPY.withEngine })).toBeTruthy();
  mounted.rerender(<AskExperience {...input} engineConnected={false} />);
  expect(screen.queryByRole('group', { name: ASK_COPY.withEngine })).toBeNull();
  mounted.rerender(<AskExperience {...input} onOpenEngineStarter={undefined} />);
  expect(screen.queryByRole('group', { name: ASK_COPY.withEngine })).toBeNull();
});

it('keeps returning starting points below a balanced conversation without repeating the invitation', () => {
  const base = creativeAssignmentViewFixtureV1();
  const brief = { ...base.brief!, clauses: base.brief!.clauses.map(clause => ({ ...clause, support: 'already-satisfied' as const })) };
  render(<AskExperience {...props({ view: { ...base, brief, reply: { kind: 'hint', reason: 'already-there', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.balancedPhoto } },
    messages: [{ id: 'request', role: 'user', text: ASK_STARTERS[0]!.text }] })} />);
  const starters = screen.getByRole('group', { name: ASK_COPY.starters });
  expect(starters.closest('[data-ask-composer-band]')).toBeTruthy();
  expect(starters.closest('[data-ask-conversation-scroll]')).toBeNull();
  expect(screen.queryByText(ASK_STARTING_POINTS_COPY.intro)).toBeNull();
});

it('shows decorative live look thumbnails on starting points when a photo is open, and a photo entry without unavailable looks when no photo is open', () => {
  const emptyWithPhoto = creativeAssignmentViewFixtureV1({ brief: null });
  const onInput = vi.fn();
  const mounted = render(
    <AskExperience
      {...props({
        view: emptyWithPhoto,
        onInput,
        onSendToEngine: vi.fn(),
        onOpenEngineStarter: vi.fn(),
        photo: {
          audition: vi.fn(),
          endAudition: vi.fn(),
          auditioning: false,
          captureBefore: vi.fn(),
          starterThumbnails: {
            plainUrl: 'data:image/jpeg;base64,PLAIN',
            looks: { 'golden hour': 'data:image/jpeg;base64,GOLDEN', enhance: null },
            ranked: ['golden hour', 'Make it brighter'],
          },
        },
      })}
    />,
  );

  expect(screen.queryByRole('button', { name: ASK_STARTERS[0]!.label })).toBeNull();
  const goldenHour = screen.getByRole('button', { name: 'Golden hour' });
  expect(goldenHour.textContent).toBe('Golden hour');
  expect(goldenHour.className).toContain('focus-ring');
  expect(goldenHour.getAttribute('data-ask-starter-tile')).toBe('featured');
  const goldenThumb = goldenHour.querySelector('[data-ask-starter-thumb="ready"]')!;
  expect(goldenThumb.getAttribute('aria-hidden')).toBe('true');
  // The look on the whole photo, with no before/after split line.
  expect(goldenThumb.querySelector('[data-ask-starter-split]')).toBeNull();
  expect(goldenThumb.querySelector('img')?.getAttribute('src')).toBe('data:image/jpeg;base64,GOLDEN');
  expect(goldenThumb.querySelector('img')?.getAttribute('alt')).toBe('');

  // A ranked look still rendering holds a same-size, still square and its label while its thumbnail computes.
  const brighter = screen.getByRole('button', { name: 'Brighter' });
  const brighterThumb = brighter.querySelector('[data-ask-starter-thumb="empty"]')!;
  expect(brighterThumb.querySelector('img')).toBeNull();
  expect(brighter.className).not.toContain('invisible');
  expect(brighterThumb.className).not.toContain('animate-pulse');
  expect(brighterThumb.className).toContain('aspect-square');
  expect(goldenThumb.className).toContain('aspect-square');
  expect(goldenHour.className).not.toContain('invisible');
  expect(goldenThumb.className).not.toContain('animate-pulse');

  // Engine work has no local result to compare before the person chooses sharing.
  const whiteBg = screen.getByRole('button', { name: ASK_ENGINE_STARTERS[0]!.label });
  expect(whiteBg.querySelector('[data-ask-starter-thumb]')).toBeNull();
  expect(whiteBg.getAttribute('data-ask-starter')).toBe('engine');

  // Clicking a tile still drafts that exact look.
  fireEvent.click(goldenHour);
  expect(onInput).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'submit', text: 'golden hour' }));

  // Photo entry takes precedence over looks that cannot yet be previewed.
  mounted.rerender(<AskExperience {...props({ view: noSource(), canAdmitCurrentPhoto: false })} />);
  expect(document.querySelector('[data-ask-starter-tile]')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Golden hour' })).toBeNull();
  expect(document.querySelector('[data-ask-starters]')).toBeNull();
});

it('offers editor tools without asking to connect the disconnected image engine', () => {
  const crop = { id: 'tool-options:crop:square', title: 'Crop: Square (1:1)', group: 'Tool Options', enabled: true, run: vi.fn() };
  const view = creativeAssignmentViewFixtureV1({
    brief: null,
    refusal: 'unsupported',
    reply: { kind: 'hint', reason: 'not-understood', text: 'Fallback' },
  });
  render(
    <AskExperience
      {...props({
        view,
        messages: [{ id: 'one', role: 'user', text: 'crop to square' }],
        editorCommands: [crop],
        getEditorCommands: () => [crop],
        onConnectEngine: vi.fn(),
      })}
    />,
  );
  expect(screen.getByRole('button', { name: crop.title })).toBeTruthy();
  expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  expect(document.querySelector('[data-ask-engine-entry]')?.hasAttribute('hidden')).toBe(true);
  expect(screen.getAllByText(ASK_COPY.editorTools).filter(element => !element.closest('.sr-only'))).toHaveLength(1);
});

it('auto-arms one-gesture live region marking for part-targeted requests without handing off to brush tools', () => {
  const sharpenBrush = { id: 'tool.blur-sharpen', title: 'Blur / Sharpen Brush', group: 'Tools', enabled: true, run: vi.fn() };
  const onDraftChange = vi.fn();
  const prompt = CREATIVE_ASSIGNMENT_REPLY_COPY_V1.dragOverPart('the eyes');
  const view = creativeAssignmentViewFixtureV1({
    brief: null,
    refusal: 'needs-target',
    reply: { kind: 'hint', reason: 'needs-area', text: prompt },
  });
  render(
    <AskExperience
      {...props({
        view,
        messages: [{ id: 'one', role: 'user', text: 'sharpen the eyes' }],
        editorCommands: [sharpenBrush],
        getEditorCommands: () => [sharpenBrush],
        onDraftChange,
        onConnectEngine: vi.fn(),
      })}
    />,
  );
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe('Drag over the eyes.');
  expect(screen.getByRole('status').classList.contains('sr-only')).toBe(true);
  expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  expect(screen.queryByText(ASK_COPY.editorToolsAlternative)).toBeNull();
  expect(screen.queryByRole('button', { name: sharpenBrush.title })).toBeNull();
  expect(getAskAreaRawState().toolMode).toBe('brush');
  expect(getAskAreaRawState().pendingRequest).toMatchObject({
    text: 'sharpen the eyes',
    prompt: 'Drag over the eyes.',
  });

  // Cancelling returns to idle and reveals Brush on Photo so the person can re-arm without retyping.
  act(() => {
    cancelAskAreaPendingRequest();
  });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.brushAreaOnPhoto }));
  expect(getAskAreaRawState().toolMode).toBe('brush');
  expect(getAskAreaRawState().pendingRequest?.text).toBe('sharpen the eyes');
  expect(onDraftChange).not.toHaveBeenCalled();
});

it('starts marking only the remaining area step when a compound draft is already on the photo', async () => {
  const base = await creativeAssignmentCheckedViewFixtureV1();
  const area = { ...base.brief!.clauses[0]!, clauseId: 'missing-area', wording: 'sharpen the eyes',
    operation: null, support: 'needs-target' as const, assessment: 'unserved' as const };
  const view: CreativeAssignmentViewV1 = {
    ...base,
    brief: { ...base.brief!, clauses: [...base.brief!.clauses, area] },
    decision: { kind: 'partial', decisionId: 'review', attempt: creativeAssignmentAttemptFixtureV1(),
      branchIds: [base.currentDraft!.branchId], clauseIds: [area.clauseId], delegatedResolutionAllowed: false },
    reply: { kind: 'draft', text: 'Warmer.', parts: [], skipped: [area.wording] },
  };
  render(<AskExperience {...props({
    view, messages: [{ id: 'compound', role: 'user', text: 'Warm the photo and sharpen the eyes' }],
  })} />);
  expect(getAskAreaRawState().toolMode).toBe('idle');
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.brushAreaOnPhoto }));
  expect(getAskAreaRawState().pendingRequest).toMatchObject({
    text: area.wording, mode: 'brush', prompt: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.needsArea,
  });
});

it('auto-arms one-click Point mode to confirm the subject when a background replacement matte has low confidence', () => {
  act(() => {
    resetAskAreaState();
  });
  const base = creativeAssignmentViewFixtureV1();
  const clause = { ...base.brief!.clauses[0]!, wording: 'make the background white', support: 'needs-target' as const };
  const view = {
    ...base,
    brief: { ...base.brief!, clauses: [clause] },
    refusal: null,
    reply: { kind: 'hint' as const, reason: 'needs-area' as const, text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmSubject },
  };
  render(
    <AskExperience
      {...props({
        view,
        messages: [{ id: 'one', role: 'user', text: 'make the background white' }],
        onConnectEngine: vi.fn(),
      })}
    />,
  );
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(formatAskReplySentence(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmSubject));
  expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  expect(getAskAreaRawState().toolMode).toBe('point');
  expect(getAskAreaRawState().pendingRequest).toMatchObject({
    text: 'make the background white',
    prompt: formatAskReplySentence(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmSubject),
    mode: 'point',
  });
  act(() => {
    cancelAskAreaPendingRequest();
  });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.pointSubjectOnPhoto }));
  expect(getAskAreaRawState().toolMode).toBe('point');
});

it('says the marking request once: in the composer status when a photo is open, not again in the thread', () => {
  act(() => { resetAskAreaState(); useEditorStore.setState({ document: createDocument({ name: 'Photo', width: 8, height: 4 }) }); });
  const base = creativeAssignmentViewFixtureV1();
  const clause = { ...base.brief!.clauses[0]!, wording: 'make the background white', support: 'needs-target' as const };
  const view = { ...base, brief: { ...base.brief!, clauses: [clause] }, refusal: null,
    reply: { kind: 'hint' as const, reason: 'needs-area' as const, text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmSubject } };
  render(<AskExperience {...props({ view, messages: [{ id: 'one', role: 'user', text: 'make the background white' }], onConnectEngine: vi.fn() })} />);
  expect(document.querySelector('[data-ask-reply]')).toBeNull();
  expect(document.body.textContent).toContain(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmSubject);
  act(() => { resetAskAreaState(); useEditorStore.setState({ document: null }); });
});

it.each([false, true])('arms one-click Point mode for a named subject correction with an active draft: %s', async activeDraft => {
  act(() => {
    resetAskAreaState();
  });
  const words = 'No, keep the lockers, not the woman';
  const base = activeDraft ? await creativeAssignmentCheckedViewFixtureV1() : creativeAssignmentViewFixtureV1();
  const clause = { ...base.brief!.clauses[0]!, wording: words, support: 'needs-target' as const };
  const view = {
    ...base,
    brief: { ...base.brief!, clauses: [clause] },
    refusal: null,
    reply: { kind: 'hint' as const, reason: 'needs-area' as const, text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmNamedSubject('the lockers') },
  };
  render(<AskExperience {...props({ view, messages: [{ id: 'one', role: 'user', text: words }], onConnectEngine: vi.fn() })} />);
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(formatAskReplySentence(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmNamedSubject('the lockers')));
  expect(getAskAreaRawState().toolMode).toBe('point');
  expect(getAskAreaRawState().pendingRequest).toMatchObject({ text: words, mode: 'point' });
  act(() => {
    cancelAskAreaPendingRequest();
  });
});

it('keeps background starters reachable as plain buttons before thumbnails arrive, fills thumbnails on arrival, shows progress with Stop when chosen early, and explains no-subject with aria-disabled', () => {
  const onInput = vi.fn();
  const baseView = creativeAssignmentViewFixtureV1({ brief: null });
  const photoStub = {
    audition: vi.fn(),
    endAudition: vi.fn(),
    auditioning: false,
    captureBefore: vi.fn(),
  };

  // Never-arrives / first paint: background group is visible as plain labelled buttons.
  const mounted = render(
    <AskExperience
      {...props({
        view: baseView,
        subjectBackgroundEligible: true,
        onInput,
        photo: { ...photoStub, starterThumbnails: null },
      })}
    />,
  );
  const bgGroup = screen.getByRole('group', { name: ASK_COPY.subjectBackground });
  const blurBtn = screen.getByRole('button', { name: 'Blur background' });
  expect(blurBtn.className).not.toContain('invisible');
  expect(blurBtn.querySelector('[data-ask-starter-thumb]')).toBeNull();
  expect(bgGroup.querySelectorAll('button')).toHaveLength(ASK_SUBJECT_STARTERS.length);

  // Late-arrival: thumbnail fills in without reordering.
  mounted.rerender(
    <AskExperience
      {...props({
        view: baseView,
        subjectBackgroundEligible: true,
        onInput,
        photo: {
          ...photoStub,
          starterThumbnails: {
            plainUrl: 'data:image/jpeg;base64,PLAIN',
            ranked: ['golden hour', 'enhance', 'vignette'],
            subjectStatus: 'ready',
            looks: { 'Blur the background': 'data:image/jpeg;base64,BLUR' },
          },
        },
      })}
    />,
  );
  // Subject-and-background starters are chips: a thumbnail arriving never changes their size.
  expect(blurBtn.querySelector('[data-ask-starter-thumb]')).toBeNull();
  expect(screen.getByRole('button', { name: 'Blur background' })).toBe(blurBtn);

  // Choosing before cutout is ready submits, shows visible progress and a working Stop.
  onInput.mockClear();
  mounted.rerender(
    <AskExperience
      {...props({
        view: baseView,
        subjectBackgroundEligible: true,
        onInput,
        photo: { ...photoStub, starterThumbnails: null },
      })}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Blur background' }));
  expect(onInput).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: 'Blur the background' }));

  onInput.mockClear();
  vi.useFakeTimers();
  mounted.rerender(
    <AskExperience
      {...props({
        view: {
          ...baseView,
          execution: 'interpreting',
          actions: { ...baseView.actions, stop: { enabled: true } },
        },
        messages: [{ id: 'm1', role: 'user', text: 'Blur the background' }],
        subjectBackgroundEligible: true,
        onInput,
        photo: { ...photoStub, starterThumbnails: null },
      })}
    />,
  );
  // A run started while watching shows its line after 400 ms.
  act(() => { vi.advanceTimersByTime(410); });
  vi.useRealTimers();
  const progress = document.querySelector('[data-ask-working="true"]')!;
  expect(progress.textContent).toContain('Reading your request…');
  const stopBtn = screen.getByRole('button', { name: ASK_COPY.stop });
  fireEvent.click(stopBtn);
  expect(onInput).toHaveBeenCalledWith({ type: 'stop' });

  // No-subject: buttons stay visible with aria-disabled, ignore clicks, and explain on hover/focus.
  onInput.mockClear();
  mounted.rerender(
    <AskExperience
      {...props({
        view: baseView,
        messages: [],
        subjectBackgroundEligible: true,
        onInput,
        photo: {
          ...photoStub,
          starterThumbnails: {
            plainUrl: 'data:image/jpeg;base64,PLAIN',
            subjectStatus: 'no-subject',
            looks: { 'Blur the background': null, 'Darken the background': null, 'Colour pop': null },
          },
        },
      })}
    />,
  );
  const disabledBlur = screen.getByRole('button', { name: 'Blur background' });
  expect(disabledBlur.getAttribute('aria-disabled')).toBe('true');
  expect(disabledBlur.hasAttribute('disabled')).toBe(false);
  fireEvent.click(disabledBlur);
  expect(onInput).not.toHaveBeenCalled();
  const reason = document.querySelector('[data-ask-subject-reason="true"]')!;
  expect(reason.textContent).toBe(SUBJECT_BACKGROUND_REFUSAL_COPY['no-subject']);
  expect(reason.className).toContain('sr-only');
  fireEvent.focus(disabledBlur);
  expect(reason.className).not.toContain('sr-only');
  fireEvent.blur(disabledBlur);
  expect(reason.className).toContain('sr-only');
});

it('shows the same guarded Undo when returning to a kept photo before its next source admission', () => {
  const onUndo = vi.fn();
  render(<AskExperience {...props({ view: noSource(), canAdmitCurrentPhoto: true,
    messages: [{ id: 'kept-request', role: 'user', text: 'make it warmer', unkept: false, replyDrafted: true }],
    keptUndo: { available: true, undone: false, onUndo } })} />);
  expect(screen.getByText(ASK_COPY.keptReceipt)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.undoKeep }));
  expect(onUndo).toHaveBeenCalledOnce();
});

it('offers engine setup without advertising a multi-image request', () => {
  render(<AskExperience {...props()} />);
  expect(screen.getByText(ASK_COPY.moreOptions)).toBeTruthy();
  expect(screen.queryByRole('group', { name: GENERAL_IMAGE_CANDIDATE_COPY.optionsLabel })).toBeNull();
});

it('mounts engine setup only while More Options is open', () => {
  render(<AskExperience {...props({ slots: { engineStatus: <p>Engine setup</p> } })} />);
  const options = screen.getByText(ASK_COPY.moreOptions).closest('details')!;
  expect(screen.queryByText('Engine setup')).toBeNull();
  expect(options.open).toBe(false);
  options.open = true;
  fireEvent(options, new Event('toggle'));
  expect(options.contains(screen.getByText('Engine setup'))).toBe(true);
  options.open = false;
  fireEvent(options, new Event('toggle'));
  expect(screen.queryByText('Engine setup')).toBeNull();
  expect(document.querySelector('[data-ask-composer]')?.closest('details')).toBeNull();
});

it('offers the live menu export beside a kept result and rechecks it at the click', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const run = vi.fn();
  const command = { id: 'editor.file.export-as', title: 'Export As', group: 'File', enabled: true, run };
  let commands = [command];
  const input = props({ view: checked, editorCommands: [command], getEditorCommands: () => commands });
  const mounted = render(<AskExperience {...input} />);
  expect(screen.queryByRole('button', { name: ASK_COPY.export })).toBeNull();
  expect(run).not.toHaveBeenCalled();
  mounted.rerender(<AskExperience {...input} view={{ ...checked, publication: 'committed', publicationReview: null,
    displayedFrame: null, presentation: 'live-document' }} />);
  const exportButton = screen.getByRole('button', { name: ASK_COPY.export });
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(exportButton);
  expect(run).toHaveBeenCalledOnce();
  commands = [{ ...command, enabled: false }];
  fireEvent.click(exportButton);
  expect(run).toHaveBeenCalledOnce();
  expect(screen.getByText(ASK_COPY.exportUnavailable)).toBeTruthy();
});

it('offers Export PNG beside Undo after keeping a transparent background cutout', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const baseDraft = checked.currentDraft!;
  const transparentGraph = {
    ...baseDraft.graph,
    operations: [{
      instanceId: 'bg-fill',
      scope: { kind: 'region' as const, regionId: baseDraft.graph.regions[0]!.regionId },
      kind: 'color-fill' as const,
      opacityPermille: 1000,
      redByte: 0,
      greenByte: 0,
      blueByte: 0,
      transparentPermille: 1000,
    }],
  };
  const transparentDraft = { ...baseDraft, graph: transparentGraph };
  const runExport = vi.fn();
  const commands = [{ id: 'editor.file.export-as', title: 'Export for Web', group: 'File', enabled: true, run: runExport }];
  const undo = vi.fn();
  const mounted = render(
    <AskExperience
      {...props({
        view: { ...checked, currentDraft: transparentDraft },
        messages: [{ id: 'm-transparent', role: 'user', text: 'make the background transparent' }],
        editorCommands: commands,
        getEditorCommands: () => commands,
      })}
    />,
  );
  // Before Keep, Export PNG is not shown because the document is still untouched.
  expect(screen.queryByRole('button', { name: ASK_COPY.exportPng })).toBeNull();

  // After Keep, Export PNG appears beside Undo and opens the export dialog command.
  mounted.rerender(
    <AskExperience
      {...props({
        view: { ...checked, currentDraft: null, publication: 'committed', decision: null },
        messages: [{ id: 'm-transparent', role: 'user', text: 'make the background transparent' }],
        keptUndo: { available: true, onUndo: undo },
        editorCommands: commands,
        getEditorCommands: () => commands,
      })}
    />,
  );
  const exportBtn = screen.getByRole('button', { name: ASK_COPY.exportPng });
  expect(screen.getByRole('button', { name: ASK_COPY.undoKeep })).toBeTruthy();
  fireEvent.click(exportBtn);
  expect(runExport).toHaveBeenCalledOnce();
});

it('never shows an engine prompt beside a live draft unless the unserved request is generation-only', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const onConnectEngine = vi.fn();
  const onOpenEngine = vi.fn();

  // Unserved non-generation request ("not that much", "clean it up for my shop", "oil painting") beside a live draft: no Connect Image Engine button.
  const mounted = render(
    <AskExperience
      {...props({
        view: {
          ...checked,
          refusal: 'unsupported',
          reply: { kind: 'hint', reason: 'not-understood', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstood },
        },
        messages: [
          { id: 'm1', role: 'user', text: 'make it warmer', reply: 'Warmer, +48 %.', replyDrafted: true },
          { id: 'm2', role: 'user', text: 'not that much', replyDrafted: false },
        ],
        onConnectEngine,
      })}
    />,
  );
  expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  expect(screen.queryByText(/optional image engine/i)).toBeNull();

  // Even when an engine is offered, a non-generation refusal beside a live draft does not auto-open or offer the engine.
  mounted.rerender(
    <AskExperience
      {...props({
        view: {
          ...checked,
          refusal: 'unsupported',
          reply: null,
        },
        messages: [
          { id: 'm1', role: 'user', text: 'make it warmer', reply: 'Warmer, +48 %.', replyDrafted: true },
          { id: 'm2', role: 'user', text: 'clean it up for my shop', replyDrafted: false },
        ],
        onOpenEngine,
      })}
    />,
  );
  expect(onOpenEngine).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: ASK_COPY.openInEngine })).toBeNull();

  // A generation-only request ("add a red balloon") beside a live draft is still eligible for the engine prompt.
  mounted.rerender(
    <AskExperience
      {...props({
        view: {
          ...checked,
          refusal: 'unsupported',
          reply: { kind: 'hint', reason: 'not-understood', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstood },
        },
        messages: [
          { id: 'm1', role: 'user', text: 'make it warmer', reply: 'Warmer, +48 %.', replyDrafted: true },
          { id: 'm2', role: 'user', text: 'add a red balloon', replyDrafted: false },
        ],
        onConnectEngine,
      })}
    />,
  );
  expect(screen.getByRole('button', { name: ASK_COPY.connectEngine })).toBeTruthy();
});

it('lets project evidence questions submit without an open photo while photo edits still need one', () => {
  const onInput = vi.fn();
  const input = props({ view: noSource(), onInput, draft: { text: 'pick the best 5 portraits', context: null } });
  const rendered = render(<AskExperience {...input} canReviewProject />);
  const send = rendered.container.querySelector('form button[type="submit"]')!;
  expect((send as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(send);
  expect(onInput).toHaveBeenCalledWith({ type: 'submit', text: 'pick the best 5 portraits', context: null });
  rendered.rerender(<AskExperience {...input} canReviewProject draft={{ text: 'Make it warmer', context: null }} />);
  expect((rendered.container.querySelector('form button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
  rendered.rerender(<AskExperience {...input} />);
  expect((rendered.container.querySelector('form button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
});

it('routes a project question to triage before a project export claims it', () => {
  const onInput = vi.fn();
  const exportSubmit = vi.fn();
  const projectRequest = { matches: () => true, submit: exportSubmit };
  const input = props({ view: noSource(), onInput, draft: { text: 'pick the best 5 portraits', context: null } });
  const rendered = render(<AskExperience {...input} canReviewProject projectRequest={projectRequest} />);
  fireEvent.click(rendered.container.querySelector('form button[type="submit"]')!);
  expect(onInput).toHaveBeenCalledWith({ type: 'submit', text: 'pick the best 5 portraits', context: null });
  expect(exportSubmit).not.toHaveBeenCalled();
  rendered.rerender(<AskExperience {...input} canReviewProject projectRequest={projectRequest} draft={{ text: 'export everything as square 2000 px JPEGs', context: null }} />);
  fireEvent.click(rendered.container.querySelector('form button[type="submit"]')!);
  expect(exportSubmit).toHaveBeenCalledWith('export everything as square 2000 px JPEGs');
});


it('replaces the project scope hint with live set progress and a ready count', () => {
  const input = props({ view: noSource() });
  const mounted = render(<AskExperience {...input} setReviewOpen projectSetLabel="Project scope hint"
    setReviewStatus={ASK_SET_REVIEW_COPY.preparingProgress(2, 15)} />);
  const status = screen.getByRole('status');
  expect(status.textContent).toBe(ASK_SET_REVIEW_COPY.preparingProgress(2, 15));
  expect(screen.queryByText('Project scope hint')).toBeNull();
  mounted.rerender(<AskExperience {...input} setReviewOpen projectSetLabel="Project scope hint"
    setReviewStatus={ASK_SET_REVIEW_COPY.outcomeCounts({ total: 15, drafts: 15, eligible: 15, edgeChecks: 0,
      subjectChoices: 0, scenes: 0, skipped: 0, kept: 0, unchanged: 0, unavailable: 0 })} />);
  expect(status.textContent).toBe(ASK_SET_REVIEW_COPY.outcomeCounts({ total: 15, drafts: 15, eligible: 15, edgeChecks: 0,
      subjectChoices: 0, scenes: 0, skipped: 0, kept: 0, unchanged: 0, unavailable: 0 }));
  expect(screen.queryByText(ASK_SET_REVIEW_COPY.preparingProgress(2, 15))).toBeNull();
});


it.each(['make these consistent', 'put every product on white'])('keeps the engine closed while the local set review owns “%s”', async words => {
  const onOpenEngine = vi.fn(), onConnectEngine = vi.fn();
  const input = props({ view: { ...noSource(), refusal: 'unsupported' }, draft: { text: words, context: null },
    onOpenEngine, onConnectEngine, messages: [{ id: 'set-request', role: 'user', text: words, replyDrafted: false }] });
  const mounted = render(<AskExperience {...input} canAdmitProjectSet setReviewOpen />);
  fireEvent.click(mounted.container.querySelector('form button[type="submit"]')!);
  await act(async () => {});
  expect(onOpenEngine).not.toHaveBeenCalled();
  expect(onConnectEngine).not.toHaveBeenCalled();
});

it('answers an extension with a one-click on-device extension and never an engine prompt', async () => {
  const words = 'Extend to square and fill naturally';
  const onConnectEngine = vi.fn(), onOpenEngine = vi.fn(), onReconcileSource = vi.fn();
  const canvas = { id: 'editor.image.canvas-size', title: 'Canvas Size', group: 'Image', enabled: true, run: vi.fn() };
  const base = creativeAssignmentViewFixtureV1();
  const hint = { ...base, viewRevision: 2, currentDraft: null, refusal: 'unsupported' as const, execution: 'idle' as const,
    reply: { kind: 'hint' as const, reason: 'not-understood' as const, text: describeImageEngineFallback(words)! } };
  function Harness() {
    const [view, setView] = useState(creativeAssignmentViewFixtureV1({ brief: null }));
    const [draft, setDraft] = useState<AskDraft>({ text: words, context: base.inputContext });
    const [messages, setMessages] = useState<readonly AskMessage[]>([]);
    return <AskExperience {...props({ view, draft, messages, onDraftChange: setDraft, onConnectEngine, onOpenEngine, onReconcileSource,
      editorCommands: [canvas], getEditorCommands: () => [canvas],
      onInput: input => {
        if (input.type !== 'submit' && input.type !== 'steer') return;
        setMessages(current => [...current, { id: `m${current.length}`, role: 'user', text: input.text }]);
        setDraft({ text: '', context: null });
        setView(hint);
      } })} />;
  }
  const mounted = render(<Harness />);
  fireEvent.click(mounted.container.querySelector('form button[type="submit"]')!);
  await act(async () => {});
  expect(document.querySelector('[data-ask-reply]')?.textContent).toContain(describeImageEngineFallback(words));
  expect(describeImageEngineFallback(words)).toContain('Extend to Square');
  expect(screen.getByRole('button', { name: 'Extend to Square' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Canvas Size' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  expect(screen.queryByRole('button', { name: ASK_COPY.openInEngine })).toBeNull();
  expect(onOpenEngine).not.toHaveBeenCalled();
  expect(onConnectEngine).not.toHaveBeenCalled();
  expect(canvas.run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Extend to Square' }));
  await waitFor(() => expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(ASK_COPY.extended));
  expect(canvasExtension.extendAskCanvas).toHaveBeenCalledWith({ aspect: [1, 1], side: 'auto' });
  expect(onReconcileSource).toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Extend to Square' })).toBeNull();
});

describe('an engine-only request with no engine drafts its on-device version', () => {
  const base = creativeAssignmentViewFixtureV1();
  const hintFor = (words: string, revision: number): CreativeAssignmentViewV1 => ({ ...base, viewRevision: revision, currentDraft: null, refusal: 'unsupported', execution: 'idle',
    reply: { kind: 'hint', reason: 'not-understood', text: describeImageEngineFallback(words) ?? 'Not drafted.' } });
  function Harness({ words, answer, onConnectEngine, onKeep = vi.fn(), sent }: Readonly<{ words: string; answer: (text: string, revision: number) => Promise<CreativeAssignmentViewV1> | CreativeAssignmentViewV1;
    onConnectEngine?: (text: string) => void; onKeep?: () => void; sent: string[] }>) {
    const [view, setView] = useState(creativeAssignmentViewFixtureV1({ brief: null }));
    const [draft, setDraft] = useState<AskDraft>({ text: words, context: base.inputContext });
    const [messages, setMessages] = useState<readonly AskMessage[]>([]);
    // As the host does: a reply is stored on the newest request at the moment Ask reports it.
    const onReply = useCallback((text: string, drafted: boolean) => setMessages(current => {
      const index = current.map(message => message.role).lastIndexOf('user');
      return index < 0 || current[index]!.reply === text && current[index]!.replyDrafted === drafted ? current
        : current.map((message, at) => at === index ? { ...message, reply: text, replyDrafted: drafted } : message);
    }), []);
    return <AskExperience {...props({ view, draft, messages, onDraftChange: setDraft, onConnectEngine, onKeep, onReply,
      onInput: input => {
        if (input.type !== 'submit' && input.type !== 'steer') return;
        sent.push(`${input.type}:${input.text}`);
        setMessages(current => [...current, { id: `m${current.length}`, role: 'user', text: input.text }]);
        setDraft({ text: '', context: null });
        void Promise.resolve(answer(input.text, sent.length + 1)).then(setView);
      } })} />;
  }
  const send = async (container: HTMLElement) => {
    fireEvent.click(container.querySelector('form button[type="submit"]')!);
    for (let i = 0; i < 6; i += 1) await act(async () => {});
  };

  it('drafts the subject on white for a background request, labelled, with the engine as a secondary action', async () => {
    const words = 'Replace the background with a beach at sunset';
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const sent: string[] = [], onConnectEngine = vi.fn(), onKeep = vi.fn();
    const mounted = render(<Harness words={words} sent={sent} onConnectEngine={onConnectEngine} onKeep={onKeep}
      answer={(text, revision) => text === words ? hintFor(words, revision)
        : { ...checked, viewRevision: revision, reply: { kind: 'draft', text: 'White background', parts: [] } }} />);
    await send(mounted.container);
    expect(sent).toEqual([expect.stringMatching(/^(?:submit|steer):/u), 'submit:Make the background white']);
    expect(document.querySelector('[data-ask-reply]')?.textContent).toContain(ASK_COPY.onDeviceVersion('White background'));
    const connect = screen.getByRole('button', { name: ASK_COPY.connectEngine });
    expect(connect.className).not.toContain('bg-ask-action');
    fireEvent.click(connect);
    expect(onConnectEngine).toHaveBeenCalledWith(words);
    expect(onKeep).not.toHaveBeenCalled();
  });

  it('falls back to a blurred background when the plain background cannot be drafted', async () => {
    const words = 'Swap the background for a city street';
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const sent: string[] = [];
    const mounted = render(<Harness words={words} sent={sent}
      answer={(text, revision) => text === 'Blur the background'
        ? { ...checked, viewRevision: revision, reply: { kind: 'draft', text: 'Blurred background', parts: [] } }
        : hintFor(words, revision)} />);
    await send(mounted.container);
    expect(sent).toEqual([expect.stringMatching(/^(?:submit|steer):/u), 'submit:Make the background white', 'submit:Blur the background']);
    expect(document.querySelector('[data-ask-reply]')?.textContent).toContain(ASK_COPY.onDeviceVersion('Blurred background'));
  });

  it('says no draft was made, and offers the engine, when no on-device version can be drafted', async () => {
    const words = 'Replace the background with a sunny beach';
    const sent: string[] = [], onConnectEngine = vi.fn();
    const mounted = render(<Harness words={words} sent={sent} onConnectEngine={onConnectEngine} answer={(_text, revision) => hintFor(words, revision)} />);
    await send(mounted.container);
    expect(sent).toEqual([expect.stringMatching(/^(?:submit|steer):/u), 'submit:Make the background white', 'submit:Blur the background']);
    // Nothing is on the photo, so nothing in the thread may say it is.
    expect(document.body.textContent).not.toMatch(/here is the on-device version/iu);
    expect(document.querySelector('[data-ask-reply]')?.textContent).toContain(ASK_COPY.onDeviceVersionUnavailable);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.connectEngine }));
    expect(onConnectEngine).toHaveBeenCalledWith(words);
  });

  it('drafts warmer, brighter light and then keeps it to the named side', async () => {
    const words = 'Add soft morning light from left and realistic cast shadow';
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const sent: string[] = [];
    const mounted = render(<Harness words={words} sent={sent}
      answer={(text, revision) => text === words ? hintFor(words, revision)
        : { ...checked, viewRevision: revision, reply: { kind: 'draft', text: text === 'Only the left side' ? 'Warmer and brighter on the left side' : 'Warmer and brighter', parts: [] } }} />);
    await send(mounted.container);
    expect(sent).toEqual([expect.stringMatching(/^(?:submit|steer):/u), 'submit:Make it warmer and brighter', 'steer:Only the left side']);
    expect(document.querySelector('[data-ask-reply]')?.textContent).toContain(ASK_COPY.onDeviceVersion('Warmer and brighter on the left side'));
  });

  it('leaves an engine that is offered to answer the request instead', async () => {
    const words = 'Replace the background with a beach at sunset';
    const sent: string[] = [], onOpenEngine = vi.fn();
    function Offered() {
      const [view, setView] = useState(creativeAssignmentViewFixtureV1({ brief: null }));
      const [draft, setDraft] = useState<AskDraft>({ text: words, context: base.inputContext });
      const [messages, setMessages] = useState<readonly AskMessage[]>([]);
      return <AskExperience {...props({ view, draft, messages, onDraftChange: setDraft, onOpenEngine, onInput: input => {
        if (input.type !== 'submit' && input.type !== 'steer') return;
        sent.push(input.text);
        setMessages(current => [...current, { id: `m${current.length}`, role: 'user', text: input.text }]);
        setDraft({ text: '', context: null });
        setView(hintFor(words, 2));
      } })} />;
    }
    const mounted = render(<Offered />);
    await send(mounted.container);
    expect(sent).toEqual([words]);
    expect(onOpenEngine).toHaveBeenCalledWith(words);
  });
});

it('does not carry a canvas tool offer from an earlier extension into a lighting request', () => {
  const earlier = 'Extend to square and fill naturally';
  const words = 'Add soft morning light from left and realistic cast shadow';
  const base = creativeAssignmentViewFixtureV1();
  const clause = base.brief!.clauses[0]!;
  const canvas = { id: 'editor.image.canvas-size', title: 'Canvas Size', group: 'Image', enabled: true, run: vi.fn() };
  render(<AskExperience {...props({
    view: { ...base, currentDraft: null, refusal: 'unsupported', execution: 'idle',
      brief: { ...base.brief!, clauses: [{ ...clause, wording: earlier, support: 'unsupported' }, { ...clause, clauseId: 'lighting', wording: words, support: 'unsupported' }] },
      reply: { kind: 'hint', reason: 'not-understood', text: describeImageEngineFallback(words)! } },
    messages: [{ id: 'extend', role: 'user', text: earlier, replyDrafted: false }, { id: 'light', role: 'user', text: words, replyDrafted: false }],
    editorCommands: [canvas], getEditorCommands: () => [canvas], onConnectEngine: vi.fn(),
  })} />);
  expect(screen.queryByRole('button', { name: 'Canvas Size' })).toBeNull();
  expect(document.querySelector('[data-ask-reply]')?.textContent).toContain(describeImageEngineFallback(words));
});


it.each(['more-than-one-product', 'no-subject', 'too-large'] as const)('uses only a multi-product refusal as the area prompt (%s)', reason => {
  act(() => { resetAskAreaState(); });
  const base = creativeAssignmentViewFixtureV1();
  const prompt = CREATIVE_ASSIGNMENT_REPLY_COPY_V1.needsArea;
  const view = { ...base, brief: { ...base.brief!, clauses: [{ ...base.brief!.clauses[0]!, wording: 'make the background white', support: 'needs-target' as const }] },
    refusal: null, reply: { kind: 'hint' as const, reason: 'needs-area' as const, text: prompt } };
  render(<AskExperience {...props({ view, subjectBackgroundFailure: SUBJECT_BACKGROUND_REFUSAL_COPY[reason],
    messages: [{ id: 'one', role: 'user', text: 'make the background white' }] })} />);
  expect(getAskAreaRawState().pendingRequest?.prompt).toBe(reason === 'more-than-one-product' ? SUBJECT_BACKGROUND_REFUSAL_COPY[reason] : prompt);
});

describe('set starting points', () => {
  it('offers picture tiles and words for a project set and sends one as the set request', async () => {
    const onInput = vi.fn();
    const onMakeConsistent = vi.fn();
    const label = ASK_SET_REVIEW_COPY.selectionScopeHint('November 17, 2026', 5);
    // Make These Consistent is offered only for three or more selected photos.
    const ids = ['s0', 's1', 's2', 's3', 's4'];
    useLibraryStore.setState({ hubProjectId: 'set-starters', projects: [{ id: 'set-starters', name: 'Set', createdAt: 1, updatedAt: 1,
      documents: ids.map(id => ({ id, title: id, width: 2, height: 2, source: { kind: 'snapshot', tileDocumentId: id } })) }] as never });
    rememberProjectPhotoSelection('set-starters', ids);
    const mounted = render(<AskExperience {...props({ view: noSource(), onInput })} canAdmitProjectSet projectSetLabel={label} onMakeConsistent={onMakeConsistent} />);
    const starters = await waitFor(() => {
      const found = mounted.container.querySelector('[data-ask-set-starters="true"]');
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(mounted.container.querySelector('[data-ask-project-set-hint="true"]')?.textContent).toBe(label);
    expect(within(starters).getAllByRole('button').map(button => button.textContent))
      .toEqual([PROJECT_METHODS_LAUNCH, ...ASK_SET_STARTERS.map(starter => starter.label)]);
    expect([...starters.querySelectorAll('[data-ask-set-tile]')].map(tile => tile.textContent))
      .toEqual([PROJECT_METHODS_LAUNCH, ...ASK_SET_STARTERS.slice(0, ASK_SET_TILE_STARTER_COUNT).map(starter => starter.label)]);
    fireEvent.click(within(starters).getByRole('button', { name: 'Warmer' }));
    expect(onInput).toHaveBeenCalledWith({ type: 'submit', text: 'Make it warmer', context: null });
    fireEvent.click(within(starters).getByRole('button', { name: 'White background' }));
    expect(onInput).toHaveBeenLastCalledWith({ type: 'submit', text: 'Put them on a white background', context: null });
    fireEvent.click(within(starters).getByRole('button', { name: PROJECT_METHODS_LAUNCH }));
    expect(onMakeConsistent).toHaveBeenCalledTimes(1);
  });

  it('shows no set starting points without a set, during set review, or after a request', async () => {
    const view = noSource();
    const mounted = render(<AskExperience {...props({ view })} />);
    expect(mounted.container.querySelector('[data-ask-set-starters]')).toBeNull();
    mounted.rerender(<AskExperience {...props({ view })} canAdmitProjectSet />);
    await waitFor(() => expect(mounted.container.querySelector('[data-ask-set-starters]')).not.toBeNull());
    mounted.rerender(<AskExperience {...props({ view })} canAdmitProjectSet setReviewOpen />);
    expect(mounted.container.querySelector('[data-ask-set-starters]')).toBeNull();
    mounted.rerender(<AskExperience {...props({ view, messages: [{ id: 'm', role: 'user', text: 'warmer' }] })} canAdmitProjectSet />);
    expect(mounted.container.querySelector('[data-ask-set-starters]')).toBeNull();
  });

  it.each(ASK_SET_STARTERS.slice(1).map(starter => [starter.label, starter.text]))('reads “%s” as direct on-device set adjustments', (_label, text) => {
    const compiled = readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 5 });
    expect(compiled?.directAdjustmentWords).toBeTruthy();
    expect(compiled?.engineStepWords).toBeNull();
  });

  it('reads the white-background starting point as an on-device background for every photo in the set', () => {
    const compiled = readAskSetRequest(ASK_SET_STARTERS[0]!.text, { hasOpenDocument: false, availableSetCount: 5 });
    expect(compiled).toMatchObject({ subjectFilter: 'all', backgroundFill: { hex: '#ffffff', transparent: false } });
    expect(compiled?.engineStepWords).toBeNull();
  });

  it('submits every shop set starter directly as an on-device set request', async () => {
    const onInput = vi.fn();
    const ids = ['s0', 's1', 's2', 's3'];
    useLibraryStore.setState({ hubProjectId: 'shop-starters', projects: [{ id: 'shop-starters', name: 'Shop', createdAt: 1, updatedAt: 1,
      documents: ids.map(id => ({
        id, title: id, width: 1000, height: 1000, source: { kind: 'snapshot', tileDocumentId: id },
        photoMeasurements: {
          sourceKey: id, fileKey: id,
          evidence: {
            version: 1, width: 100, height: 100, sharpness: 100, sharpnessRegion: 'subject',
            exposure: { mean: 0.5, median: 0.5, shadowsClipped: 0, highlightsClipped: 0 },
            noise: 1, colourCast: { red: 0, green: 0, blue: 0, strength: 0 }, hash: '0'.repeat(16),
            subject: { area: 0.4, x: 0.5, y: 0.5, method: 'plain-background' },
          },
        },
      })) }] as never });
    rememberProjectPhotoSelection('shop-starters', ids);
    const mounted = render(<AskExperience {...props({ view: noSource(), onInput })} canAdmitProjectSet onMakeConsistent={vi.fn()} />);
    const starters = await waitFor(() => {
      const found = mounted.container.querySelector('[data-ask-set-starters="true"]');
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    for (const starter of ASK_SHOP_SET_STARTERS) {
      fireEvent.click(within(starters).getByRole('button', { name: starter.label }));
      expect(onInput).toHaveBeenLastCalledWith({ type: 'submit', text: starter.text, context: null });
    }
  });
});


describe('starting point honesty', () => {
  it('treats words ending open as open-ended and complete requests as complete', () => {
    for (const text of ['Remove ', 'Recolor the product to ', 'Make it blue…', 'Change it to']) expect(isOpenEndedStarter(text), text).toBe(true);
    for (const text of ['Add a soft, natural contact shadow under the product.', 'Colour pop']) expect(isOpenEndedStarter(text), text).toBe(false);
  });

  it('puts the caret at the end of an open-ended starter and never sends it', async () => {
    const onDraftChange = vi.fn(), onSendToEngine = vi.fn(), onOpenEngineStarter = vi.fn(), onInput = vi.fn();
    const view = creativeAssignmentViewFixtureV1({ brief: null });
    const mounted = render(<AskExperience {...props({ view, engineConnected: true, onOpenEngineStarter, onSendToEngine, onDraftChange, onInput })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Recolor…' }));
    expect(onDraftChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: 'Recolor the product to ' }));
    mounted.rerender(<AskExperience {...props({ view, engineConnected: true, onOpenEngineStarter, onSendToEngine, onDraftChange, onInput, draft: { text: 'Recolor the product to ', context: view.inputContext } })} />);
    await new Promise(resolve => window.requestAnimationFrame(() => resolve(null)));
    const box = document.activeElement as HTMLTextAreaElement;
    expect(box.value).toBe('Recolor the product to ');
    expect(box.selectionStart).toBe(box.value.length);
    expect(onInput).not.toHaveBeenCalled();
    expect(onSendToEngine).not.toHaveBeenCalled();
    expect(onOpenEngineStarter).not.toHaveBeenCalled();
  });

  it('marks engine chips with a glyph and paid ones with a badge, and shows no label twice', () => {
    const view = creativeAssignmentViewFixtureV1({ brief: null });
    render(<AskExperience {...props({ view, engineConnected: true, onOpenEngineStarter: vi.fn(), onSendToEngine: vi.fn(), imageRouteAvailable: true })} />);
    const chips = Array.from(document.querySelectorAll<HTMLElement>('[data-ask-starter]'));
    const engine = chips.filter(chip => chip.getAttribute('data-ask-starter') === 'engine');
    expect(engine.length).toBeGreaterThan(0);
    for (const chip of engine) {
      expect(chip.querySelector('[data-ask-glyph]')).not.toBeNull();
      expect(chip.querySelector('[data-ask-glyph-spark]')?.getAttribute('fill')).toBe('var(--ask)');
    }
    for (const chip of chips.filter(chip => chip.getAttribute('data-ask-starter') === 'on-device')) expect(chip.querySelector('[data-ask-glyph-spark]')?.getAttribute('fill') ?? '').not.toBe('var(--ask)');
    expect(document.querySelectorAll('[data-ask-starter-paid]')).toHaveLength(ASK_ENGINE_STARTERS.length + ASK_IMAGE_STARTERS.length);
    for (const id of ['white-background', 'contact-shadow', 'recolor']) {
      const chip = engine.find(c => c.textContent?.includes(ASK_ENGINE_STARTERS.find(s => s.id === id)!.label));
      expect(chip?.querySelector('[data-ask-starter-paid]')).not.toBeNull();
      expect(chip?.getAttribute('title')).toBe(ASK_COPY.starterMayUsePaid);
    }
    expect(engine.find(c => c.textContent?.includes('Remove'))?.getAttribute('title')).toBe('Uses paid image generation');
    const labels = chips.map(chip => chip.textContent?.replace(/Paid$/u, '').trim().toLowerCase());
    expect(new Set(labels).size).toBe(labels.length);
  });
});

it('shows no Paid badge on engine chips when the image route is unknown or blocked', () => {
  for (const imageRouteAvailable of [undefined, false]) {
    const view = creativeAssignmentViewFixtureV1({ brief: null });
    const { unmount } = render(<AskExperience {...props({ view, engineConnected: true, onOpenEngineStarter: vi.fn(), onSendToEngine: vi.fn(), imageRouteAvailable })} />);
    const engine = Array.from(document.querySelectorAll<HTMLElement>('[data-ask-starter="engine"]'));
    expect(engine.length).toBeGreaterThan(0);
    for (const chip of engine) expect(chip.querySelector('[data-ask-glyph]')).not.toBeNull();
    expect(document.querySelectorAll('[data-ask-starter-paid]')).toHaveLength(0);
    unmount();
  }
});

it('says what the engine does next and Docker before setup, as a secondary button', () => {
  expect(ASK_COPY.connectEngine).toContain('Docker');
  expect(ASK_COPY.enginePromptForRequest('Add a red balloon')).toMatch(/“Add a red balloon”.*few minutes/u);
  render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ refusal: 'unsupported', reply: { kind: 'hint', reason: 'not-understood', text: 'x' } }),
    messages: [{ id: 'one', role: 'user', text: 'Add a red balloon' }], onConnectEngine: vi.fn() })} />);
  const button = screen.getByRole('button', { name: ASK_COPY.connectEngine });
  expect(button.className).not.toContain('bg-ask-action');
});

describe('Ask starting points while typing and on Send', () => {
  function StageHarness() {
    const [view, setView] = useState(creativeAssignmentViewFixtureV1({ brief: null }));
    const [draft, setDraft] = useState<AskDraft>({ text: '', context: null });
    const [messages, setMessages] = useState<readonly AskMessage[]>([]);
    return <AskExperience {...props({ view, draft, messages, onDraftChange: setDraft, onInput: input => {
      if (input.type !== 'submit' && input.type !== 'steer') return;
      setMessages(current => [...current, { id: String(current.length), role: 'user', text: input.text }]);
      setDraft({ text: '', context: null });
      setView(creativeAssignmentViewFixtureV1());
    } })} />;
  }
  const stage = () => document.querySelector('[data-ask-starters]')?.closest<HTMLElement>('[data-ask-stage]') ?? null;
  afterEach(() => { vi.unstubAllGlobals(); });

  it('dims the starters while words are in the box, restores the same block when emptied, and folds it after Send', async () => {
    render(<StageHarness />);
    const block = stage()!;
    expect(block.dataset.askStage).toBe('rest');
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'w' } });
    expect(stage()).toBe(block);
    expect(block.dataset.askStage).toBe('typing');
    // Dimmed, not disabled: the looks are still buttons a person can reach.
    expect(within(block).getByRole('button', { name: ASK_STARTERS[0]!.label })).toBeTruthy();
    fireEvent.change(field, { target: { value: '' } });
    expect(stage()).toBe(block);
    expect(block.dataset.askStage).toBe('rest');
    fireEvent.change(field, { target: { value: 'warmer' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(block.dataset.askStage).toBe('folding');
    expect(block.hasAttribute('inert')).toBe(true);
    expect(block.getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByRole('button', { name: ASK_STARTERS[0]!.label })).toBeNull();
    // No transitionend in jsdom: the timeout fallback unmounts the folded copy.
    await waitFor(() => expect(document.querySelector('[data-ask-starters]')).toBeNull());
  });

  it('unmounts the starters at once on Send under reduced motion', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
    render(<StageHarness />);
    await act(async () => {});
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'warmer' } });
    expect(stage()?.dataset.askStage).toBe('typing');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(document.querySelector('[data-ask-starters]')).toBeNull();
    expect(document.querySelector('[data-ask-stage]')).toBeNull();
  });

  it('removes the starters at once when they leave without a send', () => {
    const mounted = render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ brief: null }) })} />);
    expect(stage()).not.toBeNull();
    mounted.rerender(<AskExperience {...props({ view: noSource() })} />);
    expect(document.querySelector('[data-ask-stage]')).toBeNull();
  });
});
