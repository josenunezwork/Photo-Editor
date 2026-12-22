// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { ASK_ENTER_KEEP_GUARD_MS } from '@/lib/shell/askKeys';
import { ASK_SHORTCUT_HINTS } from '@/lib/shell/askShortcutHints';
import { useGlobalKeymap } from '@/lib/shell/keymap';
import { detectShortcutContext } from '@/lib/shell/shortcutContexts';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_COPY } from './askCopy';
import type { AskBeforeImage, AskMessage, AskPhotoPorts } from './askPresentationTypes';

let workspace: HTMLDivElement;
const initialEditor = useEditorStore.getState();
const messages: readonly AskMessage[] = [{ id: 'm1', role: 'user', text: 'Make it warmer', requestOrdinal: 1 }];

function beforeImage(): AskBeforeImage {
  return { image: { close: vi.fn() } as unknown as ImageBitmap, width: 9, height: 5, placement: { left: 10, top: 20, width: 90, height: 50 }, isCurrent: () => true };
}
function ports(overrides: Partial<AskPhotoPorts> = {}): AskPhotoPorts {
  return { audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn(async () => beforeImage()), ...overrides };
}
function props(view: CreativeAssignmentViewV1, overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view, draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(), presentation: 'column',
    activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages, photo: ports(), ...overrides };
}

const bar = () => workspace.querySelector<HTMLElement>('[data-ask-draft-bar="true"]')!;
const composer = () => document.querySelector<HTMLTextAreaElement>('[data-ask-composer="true"]')!;
// A panel control that is not the text box (the follow-up chips it used to be are gone).
const chip = () => document.querySelector<HTMLButtonElement>('[data-ask-composer-ideas]')!;

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  // More Options' view switcher, Latest Request and Keys list are Pro's; Essentials keeps three rows (options test).
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo'), experienceMode: 'pro' }));
});
afterEach(() => { cleanup(); workspace.remove(); vi.restoreAllMocks(); act(() => useEditorStore.setState(initialEditor)); });

function EditorKeymap({ toggleShortcuts = vi.fn() }: { toggleShortcuts?: () => void } = {}) {
  useGlobalKeymap(null, {
    toggleCommandPalette: vi.fn(),
    toggleShortcuts,
    openNewDocument: vi.fn(),
    openNewLayer: vi.fn(),
    openExport: vi.fn(),
    openMergeDown: vi.fn(),
    copyEditorHandoffPack: vi.fn(),
  });
  return null;
}

describe('editor commands during Ask review', () => {
  it.each(['photo draft', 'progressive preview', 'set review'] as const)('protects the underlying document from column controls during %s', async review => {
    const editor = useEditorStore.getState();
    const source = createBlankDocument(9, 5, 'Photo');
    act(() => {
      editor.setDocument(source);
      editor.setLayerName(source.activeLayerId!, 'Renamed');
      useEditorStore.setState({ hubOpen: false });
    });
    const before = useEditorStore.getState();
    expect(before.history.undoStack).toHaveLength(1);
    const idle = creativeAssignmentViewFixtureV1();
    const draft = review === 'photo draft' ? await creativeAssignmentCheckedViewFixtureV1() : idle;
    const progressive = review === 'progressive preview'
      ? { displayId: 'display-1', branchId: 'branch-1', graphDigest: 'draft' } : null;
    const ask = (reviewing: boolean) => <>
      <EditorKeymap />
      <AskExperience {...props(reviewing ? draft : idle, {
        progressive: reviewing ? progressive : null,
        setReviewOpen: reviewing && review === 'set review',
      })} />
    </>;
    const rendered = render(ask(true));
    if (review !== 'set review') expect(bar()).not.toBeNull();
    const control = screen.getByText(ASK_COPY.moreOptions).closest('summary')!;
    control.focus();
    expect(document.activeElement).toBe(control);

    const unclaimed = ['z', 'j', 'i', 't'].map(key => fireEvent.keyDown(control, { key, metaKey: true }));
    expect(unclaimed).toEqual([true, true, true, true]);
    const after = useEditorStore.getState();
    expect(after.document).toBe(before.document);
    expect(after.history).toBe(before.history);
    expect(after.activeTool).toBe(before.activeTool);

    rendered.rerender(ask(false));
    expect(document.activeElement).toBe(control);
    expect(fireEvent.keyDown(control, { key: 'z', ctrlKey: true })).toBe(false);
    expect(useEditorStore.getState().document?.layers[0]?.name).toBe(source.layers[0]?.name);
  });

  it.each(['photo draft', 'progressive preview', 'set review', 'engine task'] as const)('opens Keyboard Shortcuts on ? and F1 during %s without typing into the composer', async state => {
    // Enable AskComposer's live document-level keydown path in jsdom (which guards on non-empty client rects).
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue({ length: 1 } as unknown as DOMRectList);
    const toggleShortcuts = vi.fn();
    const onDraftChange = vi.fn();
    act(() => useEditorStore.setState({ hubOpen: false }));
    const idle = creativeAssignmentViewFixtureV1();
    const draft = state === 'photo draft' ? await creativeAssignmentCheckedViewFixtureV1() : idle;
    const progressive = state === 'progressive preview'
      ? { displayId: 'display-1', branchId: 'branch-1', graphDigest: 'draft' } : null;
    render(<>
      <EditorKeymap toggleShortcuts={toggleShortcuts} />
      <AskExperience {...props(draft, {
        onDraftChange,
        progressive,
        setReviewOpen: state === 'set review',
        taskWorkspaceActive: state === 'engine task',
      })} />
    </>);

    const control = screen.getByText(ASK_COPY.moreOptions).closest('summary')!;
    control.focus();
    expect(fireEvent.keyDown(control, { key: '?', shiftKey: true })).toBe(false);
    expect(fireEvent.keyDown(control, { key: 'F1' })).toBe(false);
    expect(toggleShortcuts).toHaveBeenCalledTimes(2);
    expect(onDraftChange).not.toHaveBeenCalled();

    if (state === 'photo draft' || state === 'progressive preview') {
      expect(fireEvent.keyDown(bar(), { key: '?', shiftKey: true })).toBe(false);
      expect(fireEvent.keyDown(workspace, { key: '?', shiftKey: true })).toBe(false);
      expect(toggleShortcuts).toHaveBeenCalledTimes(4);
      expect(onDraftChange).not.toHaveBeenCalled();
    }

    if (state !== 'engine task') {
      composer().focus();
      expect(fireEvent.keyDown(composer(), { key: '?', shiftKey: true })).toBe(true);
      expect(fireEvent.keyDown(composer(), { key: 'F1' })).toBe(true);
      expect(toggleShortcuts).toHaveBeenCalledTimes(state === 'photo draft' || state === 'progressive preview' ? 4 : 2);
    }
  });

  it('detects the Ask shortcut context when focus is inside Ask over a project page', () => {
    act(() => useEditorStore.setState({ hubOpen: true }));
    render(<>
      <div data-project-detail="p1"><button type="button">Project tile</button></div>
      <AskExperience {...props(creativeAssignmentViewFixtureV1())} />
    </>);

    screen.getByRole('button', { name: 'Project tile' }).focus();
    expect(detectShortcutContext(document, true)).toBe('project');

    const control = screen.getByText(ASK_COPY.moreOptions).closest('summary')!;
    control.focus();
    expect(detectShortcutContext(document, true)).toBe('ask');
  });
});

describe('Ask review keys', () => {
  it('K keeps the draft on the photo from the bar or the panel, and never from the text box', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onKeep = vi.fn();
    render(<AskExperience {...props(checked, { onKeep })} />);
    fireEvent.keyDown(composer(), { key: 'k' });
    expect(onKeep).not.toHaveBeenCalled();
    fireEvent.keyDown(chip(), { key: 'k', metaKey: true });
    expect(onKeep).not.toHaveBeenCalled();
    fireEvent.keyDown(bar(), { key: 'k' });
    expect(onKeep).toHaveBeenCalledExactlyOnceWith(checked.publicationReview);
    // The same pending Keep: a second press is not a second Keep.
    fireEvent.keyDown(chip(), { key: 'K' });
    expect(onKeep).toHaveBeenCalledTimes(1);
  });

  it('submitting a Keep confirmation uses the displayed review and leaves ordinary requests in the planner', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onKeep = vi.fn();
    const onInput = vi.fn();
    const renderWords = (text: string) => <AskExperience {...props(checked, {
      onKeep, onInput, draft: { text, context: checked.inputContext },
    })} />;
    const rendered = render(renderWords('keep it warm'));
    fireEvent.keyDown(composer(), { key: 'Enter', ctrlKey: true });
    expect(onInput).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: 'keep it warm' }));
    expect(onKeep).not.toHaveBeenCalled();
    rendered.rerender(renderWords('keep it'));
    fireEvent.keyDown(composer(), { key: 'Enter', ctrlKey: true });
    expect(onKeep).toHaveBeenCalledExactlyOnceWith(checked.publicationReview);
    expect(onInput).toHaveBeenCalledTimes(1);
  });

  it('cannot Keep by typing while an audition covers the reviewed draft', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onKeep = vi.fn(), onInput = vi.fn();
    render(<AskExperience {...props(checked, {
      onKeep, onInput, photo: ports({ auditioning: true }), draft: { text: 'Keep it.', context: checked.inputContext },
    })} />);
    fireEvent.keyDown(composer(), { key: 'Enter', ctrlKey: true });
    expect(onKeep).not.toHaveBeenCalled();
    expect(onInput).not.toHaveBeenCalled();
  });

  it('K does nothing, and is not consumed, while Keep is unavailable or there is no draft', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onKeep = vi.fn();
    const checking: CreativeAssignmentViewV1 = { ...checked, execution: 'evaluating', publicationReview: null,
      actions: { ...checked.actions, keep: { enabled: false, reason: 'proof-unavailable' } } };
    const rendered = render(<AskExperience {...props(checking, { onKeep })} />);
    fireEvent.keyDown(bar(), { key: 'k' });
    expect(onKeep).not.toHaveBeenCalled();
    rendered.rerender(<AskExperience {...props(creativeAssignmentViewFixtureV1(), { onKeep })} />);
    expect(document.querySelector('[data-ask-draft-bar="true"]')).toBeNull();
    // Not consumed: the event keeps its default when Ask has nothing to act on.
    expect(fireEvent.keyDown(screen.getByText(ASK_COPY.moreOptions).closest('summary')!, { key: 'k' })).toBe(true);
    expect(fireEvent.keyDown(screen.getByText(ASK_COPY.moreOptions).closest('summary')!, { key: 'Escape' })).toBe(true);
    expect(onKeep).not.toHaveBeenCalled();
  });

  it('Esc clears the words, then leaves the box for the draft bar, and a separate press there discards the photo draft', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onInput = vi.fn();
    const onDraftChange = vi.fn();
    const mounted = render(<AskExperience {...props(checked, { onInput, onDraftChange, draft: { text: 'cooler', context: checked.inputContext } })} />);
    composer().focus();
    fireEvent.keyDown(composer(), { key: 'Escape' });
    expect(onDraftChange).toHaveBeenCalledExactlyOnceWith({ text: '', context: null });
    expect(document.activeElement).toBe(composer());
    mounted.rerender(<AskExperience {...props(checked, { onInput, onDraftChange, draft: { text: '', context: null } })} />);
    fireEvent.keyDown(composer(), { key: 'Escape' });
    expect(onDraftChange).toHaveBeenCalledOnce();
    expect(onInput).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(bar());
    expect(fireEvent.keyDown(bar(), { key: 'Escape', repeat: true })).toBe(false);
    expect(onInput).not.toHaveBeenCalled();
    fireEvent.keyDown(bar(), { key: 'Escape' });
    expect(onInput).toHaveBeenCalledExactlyOnceWith({ type: 'dismiss-preview' });
    expect(document.activeElement).toBe(composer());
  });

  it.each(['', 'Preserve the original shadows\nand texture.'])('Esc returns the keyboard to the canvas, after clearing unsent text %j', (text) => {
    workspace.tabIndex = -1;
    const onInput = vi.fn();
    const onDraftChange = vi.fn();
    const mounted = render(<AskExperience {...props(creativeAssignmentViewFixtureV1(), { onInput, onDraftChange, draft: { text, context: null } })} />);
    composer().focus();
    if (text) {
      expect(fireEvent.keyDown(composer(), { key: 'Escape' })).toBe(false);
      expect(document.activeElement).toBe(composer());
      expect(onDraftChange).toHaveBeenCalledExactlyOnceWith({ text: '', context: null });
      mounted.rerender(<AskExperience {...props(creativeAssignmentViewFixtureV1(), { onInput, onDraftChange, draft: { text: '', context: null } })} />);
    }
    expect(fireEvent.keyDown(composer(), { key: 'Escape' })).toBe(false);
    expect(document.activeElement).toBe(workspace);
    expect(onDraftChange).toHaveBeenCalledTimes(text ? 1 : 0);
    expect(onInput).not.toHaveBeenCalled();
  });

  it.each(['column', 'sheet-review'] as const)('Esc on an idle Ask control respects the %s focus boundary', (presentation) => {
    workspace.tabIndex = -1;
    const onInput = vi.fn();
    render(<AskExperience {...props(creativeAssignmentViewFixtureV1(), { presentation, onInput })} />);
    const control = screen.getByText(ASK_COPY.moreOptions).closest('summary')!;
    control.focus();
    const inColumn = presentation === 'column';
    expect(fireEvent.keyDown(control, { key: 'Escape' })).toBe(!inColumn);
    expect(document.activeElement).toBe(inColumn ? workspace : control);
    expect(onInput).not.toHaveBeenCalled();
  });

  it('Esc inside an open More Options closes it rather than discarding', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onInput = vi.fn();
    render(<AskExperience {...props(checked, { onInput })} />);
    const options = document.querySelector<HTMLDetailsElement>('[data-ask-advanced="true"]')!;
    options.open = true; fireEvent(options, new Event('toggle'));
    const keys = options.querySelector<HTMLElement>('[data-ask-keys] summary')!;
    keys.focus();
    fireEvent.keyDown(keys, { key: 'Escape' });
    expect(options.open).toBe(false);
    expect(onInput).not.toHaveBeenCalled();
  });

  it.each([false, true])('Esc closes an open More Options from its summary and from inside it (set review %s)', setReviewOpen => {
    const onInput = vi.fn();
    render(<AskExperience {...props(creativeAssignmentViewFixtureV1(), { onInput, setReviewOpen })} />);
    const options = document.querySelector<HTMLDetailsElement>('[data-ask-advanced="true"]')!;
    const summary = options.querySelector('summary')!;
    for (const from of [() => summary, () => within(options).getByRole('radio', { name: ASK_COPY.context })]) {
      options.open = true; fireEvent(options, new Event('toggle'));
      const target = from(); target.focus();
      expect(fireEvent.keyDown(target, { key: 'Escape' })).toBe(false);
      expect(options.open).toBe(false);
      expect(document.activeElement).toBe(summary);
    }
    expect(onInput).not.toHaveBeenCalled();
  });

  it('a view picked in More Options closes it onto that view; an arrow step leaves it open', () => {
    const onBodyChange = vi.fn();
    render(<AskExperience {...props(creativeAssignmentViewFixtureV1(), { onBodyChange })} />);
    const options = document.querySelector<HTMLDetailsElement>('[data-ask-advanced="true"]')!;
    options.open = true; fireEvent(options, new Event('toggle'));
    const conversation = within(options).getByRole('radio', { name: ASK_COPY.conversation });
    conversation.focus();
    fireEvent.keyDown(conversation, { key: 'ArrowRight' });
    expect(onBodyChange).toHaveBeenLastCalledWith('context');
    expect(options.open).toBe(true);
    fireEvent.pointerDown(within(options).getByRole('radio', { name: ASK_COPY.activity }));
    fireEvent.click(within(options).getByRole('radio', { name: ASK_COPY.activity }));
    expect(onBodyChange).toHaveBeenLastCalledWith('activity');
    expect(options.open).toBe(false);
    expect(document.activeElement).toBe(options.querySelector('summary'));
  });

  it('lists no Stop in More Options for a settled request, and its rows lead with a drawing', () => {
    render(<AskExperience {...props(creativeAssignmentViewFixtureV1())} />);
    const popover = document.querySelector<HTMLElement>('[data-ask-options-popover="true"]')!;
    expect(within(popover).queryByRole('button', { name: /^Stop\b/ })).toBeNull();
    expect(within(popover).getByRole('button', { name: ASK_COPY.latestRequest }).querySelector('[data-ask-option-glyph="latest-request"]')).not.toBeNull();
    const summary = document.querySelector('[data-ask-advanced="true"] > summary')!;
    expect(summary.querySelector('[data-ask-option-glyph="more-options"]')).not.toBeNull();
    expect(summary.querySelector('.lucide')).toBeNull();
  });

  it('H shows Before while held and its release ends it; Keep waits meanwhile', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onKeep = vi.fn();
    render(<AskExperience {...props(checked, { onKeep })} />);
    const hold = within(bar()).getByRole('button', { name: ASK_COPY.before }) as HTMLButtonElement;
    await waitFor(() => expect(hold.getAttribute('aria-disabled')).toBeNull());
    fireEvent.keyDown(chip(), { key: 'h' });
    expect(hold.getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(chip(), { key: 'k' });
    expect(onKeep).not.toHaveBeenCalled();
    fireEvent.keyUp(window, { key: 'h' });
    expect(hold.getAttribute('aria-pressed')).toBe('false');
    fireEvent.keyDown(bar(), { key: 'h' });
    expect(hold.getAttribute('aria-pressed')).toBe('true');
    act(() => { window.dispatchEvent(new Event('blur')); });
    expect(hold.getAttribute('aria-pressed')).toBe('false');
  });

  it('keeps the editor keymap off the bar, and names each key in a tooltip and in the Keys list', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    render(<AskExperience {...props(checked)} />);
    expect(bar().getAttribute('data-automation-workspace-host')).toBe('true');
    const keep = within(bar()).getByRole('button', { name: ASK_COPY.keep });
    expect(keep.getAttribute('title')).toBeNull();
    expect(keep.getAttribute('aria-keyshortcuts')).toBe('K');
    expect(within(bar()).getByRole('button', { name: ASK_COPY.discard }).getAttribute('aria-keyshortcuts')).toBe('Escape');
    expect(within(bar()).getByRole('button', { name: ASK_COPY.before }).getAttribute('aria-keyshortcuts')).toBe('H');
    const list = document.querySelector('[data-ask-keys="true"]')!;
    expect(within(list as HTMLElement).getByText(ASK_COPY.keys)).not.toBeNull();
    for (const hint of ASK_SHORTCUT_HINTS) expect(within(list as HTMLElement).getByText(hint.action)).not.toBeNull();
    // The merged Keep key ("K · Enter in the empty request box") wraps in a capped column, so actions keep ~140px of the 320px popover.
    expect(list.querySelector('dl')?.className).toContain('grid-cols-[fit-content(7.5rem)_minmax(0,1fr)]');
  });

  it('Cmd/Ctrl+Enter sends from the box, and the send control names its keys', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    for (const chord of [{ metaKey: true }, { ctrlKey: true }]) {
      const onInput = vi.fn();
      const rendered = render(<AskExperience {...props(checked, { onInput, draft: { text: 'cooler', context: checked.inputContext } })} />);
      fireEvent.keyDown(composer(), { key: 'Enter', ...chord });
      expect(onInput).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: 'cooler' }));
      expect(document.querySelector('button[type="submit"]')?.getAttribute('aria-keyshortcuts')).toContain('Meta+Enter');
      rendered.unmount();
    }
  });

  it('] and [ step through the job list, auditioning a row that previews', () => {
    const audition = vi.fn();
    const ranked = ['golden hour', 'enhance', 'vignette'];
    const looks = Object.fromEntries(ranked.map(text => [text, `data:image/jpeg;base64,${encodeURIComponent(text)}`]));
    render(<AskExperience {...props(creativeAssignmentViewFixtureV1({ brief: null }), { messages: [],
      photo: ports({ audition, starterThumbnails: { plainUrl: 'data:image/jpeg;base64,plain', looks, ranked } }) })} />);
    const tiles = [...document.querySelectorAll<HTMLButtonElement>('[data-ask-job-row]')];
    expect(tiles.length).toBeGreaterThan(1);
    tiles[0]!.focus();
    audition.mockClear();
    fireEvent.keyDown(tiles[0]!, { key: ']' });
    expect(document.activeElement).toBe(tiles[1]);
    fireEvent.keyDown(tiles[1]!, { key: '[' });
    expect(document.activeElement).toBe(tiles[0]);
    // From the text box the brackets are typing.
    composer().focus();
    fireEvent.keyDown(composer(), { key: ']' });
    expect(document.activeElement).toBe(composer());
  });

  it('Esc clears the words at once when every matching job was filtered out by recent edits', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const keptWarm: CreativeAssignmentViewV1 = { ...checked, publication: 'committed' };
    const onDraftChange = vi.fn();
    render(<AskExperience {...props(keptWarm, {
      onDraftChange,
      messages: [{ id: 'm1', role: 'user', text: 'Make it warmer', unkept: false }],
      draft: { text: 'warmer', context: keptWarm.inputContext },
    })} />);
    expect(document.querySelector('[data-ask-job-list]')).toBeNull();
    expect(document.querySelector('[data-ask-job-list-seat]')?.className).toBe('contents');
    expect(chip().getAttribute('aria-expanded')).toBe('false');
    composer().focus();
    fireEvent.keyDown(composer(), { key: 'Escape' });
    expect(onDraftChange).toHaveBeenCalledExactlyOnceWith({ text: '', context: null });
  });

  it('names Enter in Keep\'s keys (never a keycap) when the empty composer is focused over a keepable draft, and drops it when typing or blurring', async () => {
    vi.useFakeTimers();
    try {
      const checked = await creativeAssignmentCheckedViewFixtureV1();
      const renderWithText = (text: string) => (
        <AskExperience {...props(checked, { draft: { text, context: text ? checked.inputContext : null } })} />
      );
      const rendered = render(renderWithText(''));

      const keepKeys = () => within(bar()).getByRole('button', { name: ASK_COPY.keep }).getAttribute('aria-keyshortcuts');
      expect(keepKeys()).toBe('K');

      fireEvent.focus(composer());
      act(() => { vi.advanceTimersByTime(ASK_ENTER_KEEP_GUARD_MS + 10); });
      expect(keepKeys()).toBe('K Enter');
      expect(bar().querySelector('[data-ask-result-enter-cap="true"]')).toBeNull();

      // Typing into the box: Enter sends, so Keep no longer names it.
      rendered.rerender(renderWithText('brighter'));
      expect(keepKeys()).toBe('K');

      // Clearing the text while focused names it again; blurring drops it.
      rendered.rerender(renderWithText(''));
      expect(keepKeys()).toBe('K Enter');
      fireEvent.blur(composer());
      expect(keepKeys()).toBe('K');
    } finally {
      vi.useRealTimers();
    }
  });
});
