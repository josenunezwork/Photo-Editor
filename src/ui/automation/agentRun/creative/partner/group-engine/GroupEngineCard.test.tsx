// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GroupApprovalRefusal, GroupEngineCardView, GroupRunPhase } from '@/lib/automation/project/groupEngine';
import { ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
import { GroupEngineCard, type GroupEngineCardProps } from './GroupEngineCard';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const NAMES = ['Dark mug', 'Blue mug', 'Red mug', 'Tall vase', 'Small vase', 'Oak tray', 'Pine tray', 'Lamp', 'Clock', 'Bowl', 'Plate', 'Jug'];

function members(count: number): GroupEngineCardView['members'] {
  return Array.from({ length: count }, (_, index) => ({
    refId: `ref-${index.toString()}`,
    tileId: `tile-${index.toString()}`,
    name: NAMES[index] ?? `Photo ${(index + 1).toString()}`,
    thumbUrl: index % 2 === 0 ? `blob:thumb-${index.toString()}` : null,
  }));
}

function makeView(overrides: Partial<GroupEngineCardView> = {}): GroupEngineCardView {
  const list = overrides.members ?? members(12);
  return {
    phase: 'offered',
    words: 'remove the price sticker',
    members: list,
    recipients: 'openai',
    sharePreviews: true,
    wholePhotos: true,
    mostMicros: 1_400_000,
    limitMicros: 1_400_000,
    refusal: null,
    first: list[0] ? { ...list[0], resultUrl: 'blob:first-result', shown: true } : null,
    cameBack: 0,
    failed: 0,
    stoppedWithEngine: 0,
    notSent: list.length,
    spentMicros: null,
    stop: null,
    ...overrides,
  };
}

const spies = () => ({ onApprove: vi.fn(), onChooseFirst: vi.fn(), onWords: vi.fn(), onWrong: vi.fn(), onCorrect: vi.fn(), onRelease: vi.fn(),
  onFirstShown: vi.fn(), onStop: vi.fn(), onNotNow: vi.fn(), onOpenFirst: vi.fn(), onOpenEngine: vi.fn() } satisfies Omit<GroupEngineCardProps, 'view' | 'hideSpent'>);

function mount(view: GroupEngineCardView, extra: Partial<Omit<GroupEngineCardProps, 'view'>> = {}) {
  const handlers = spies();
  const mounted = render(<GroupEngineCard view={view} {...handlers} {...extra} />);
  return { ...mounted, handlers };
}

const primaries = () => screen.queryAllByRole('button').filter(button => button.className === ASK_PRIMARY_CLASS);

describe('GroupEngineCard: the stand-in engine', () => {
  const PHASES: readonly GroupRunPhase[] = ['offered', 'first-sending', 'first-shown', 'rest-sending', 'done', 'stopped'];
  it.each(PHASES)('says nothing is made or charged in the %s phase when the engine is the stand-in', phase => {
    mount(makeView({ phase, cameBack: 1, notSent: 3 }), { standIn: true });
    expect(screen.getByText('Stand-in engine: nothing is made or charged.')).toBeTruthy();
  });
});

describe('GroupEngineCard: the offer', () => {
  it('says what its press does now: one photo at that photo’s price; the others only as what a later yes can cost', () => {
    const { handlers } = mount(makeView({ aboutMicros: 40_000 }));
    const card = screen.getByRole('group', { name: 'Try the same on these 12 photos?' });
    expect(within(card).getByRole('heading', { name: 'Try the same on these 12 photos?' })).toBeTruthy();
    expect(within(card).getByText('“remove the price sticker”')).toBeTruthy();
    expect(within(card).getByText('Goes to: openai.')).toBeTruthy();
    expect(within(card).getByText('Only the first photo is sent now. About $0.04, never more than $1.40, your spending limit.')).toBeTruthy();
    expect(within(card).getByText('The other 11 go only if you say yes after you see it, up to $1.40 for all 12.')).toBeTruthy();
    const approve = within(card).getByRole('button', { name: 'Try It on the First Photo' });
    expect(primaries()).toEqual([approve]);
    fireEvent.click(approve);
    expect(handlers.onApprove.mock.calls).toEqual([[members(12).map(member => member.refId)]]);
    fireEvent.click(within(card).getByRole('button', { name: 'Not Now' }));
    expect(handlers.onNotNow).toHaveBeenCalledTimes(1);
    expect(handlers.onRelease).not.toHaveBeenCalled();
    for (const button of within(card).getAllByRole('button')) {
      expect(button.getAttribute('type')).toBe('button');
      expect(button.hasAttribute('disabled')).toBe(false);
    }
  });

  it.each<[string, Partial<GroupEngineCardView>, string, string]>([
    ['no estimate', { aboutMicros: null }, 'Try It on the First Photo', 'Only the first photo is sent now. Never more than $1.40, your spending limit.'],
    ['an estimate above what is left', { aboutMicros: 1_500_000, mostMicros: 960_000 }, 'Try It on the First Photo', 'Only the first photo is sent now. Never more than $0.96, what is left of your spending limit.'],
    ['one photo', { aboutMicros: 40_000, members: members(1) }, 'Try It', 'Only this photo is sent. About $0.04, never more than $1.40, your spending limit.'],
  ])('names that photo’s price with %s, and never a number of photos the press does not send', (_, overrides, button, price) => {
    mount(makeView(overrides));
    expect(screen.getByText(price)).toBeTruthy();
    expect(primaries().map(item => item.textContent)).toEqual([button]);
  });

  it.each([
    [true, false, [ASK_SET_REVIEW_COPY.enginePreviewSharing], [ASK_SET_REVIEW_COPY.engineNoPreviewSharing, ASK_SET_REVIEW_COPY.engineImageSharing]],
    [true, true, [ASK_SET_REVIEW_COPY.enginePreviewSharing, ASK_SET_REVIEW_COPY.engineImageSharing], [ASK_SET_REVIEW_COPY.engineNoPreviewSharing]],
    [false, true, [ASK_SET_REVIEW_COPY.engineNoPreviewSharing, ASK_SET_REVIEW_COPY.engineImageSharing], [ASK_SET_REVIEW_COPY.enginePreviewSharing]],
    [false, false, [ASK_SET_REVIEW_COPY.engineNoPreviewSharing], [ASK_SET_REVIEW_COPY.enginePreviewSharing, ASK_SET_REVIEW_COPY.engineImageSharing]],
  ] as const)('says what is sent in the set review’s own sentences (previews %s, whole photos %s)', (sharePreviews, wholePhotos, shown, absent) => {
    mount(makeView({ sharePreviews, wholePhotos }));
    for (const sentence of shown) expect(screen.getByText(sentence)).toBeTruthy();
    for (const sentence of absent) expect(screen.queryByText(sentence)).toBeNull();
  });

  it('reaches every photo’s name: six thumbnails by name, then all twelve after Show Names', () => {
    mount(makeView());
    const pictures = screen.getAllByRole('img');
    expect(pictures.map(picture => picture.getAttribute('alt') ?? picture.getAttribute('aria-label'))).toEqual(NAMES.slice(0, 6));
    expect(screen.getByText('+6')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    const show = screen.getByRole('button', { name: 'Show Names' });
    expect(show.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(show);
    expect(within(screen.getByRole('list')).getAllByRole('listitem').map(item => item.textContent)).toEqual(NAMES);
    const hide = screen.getByRole('button', { name: 'Hide Names' });
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    expect(hide.getAttribute('aria-controls')).toBe(screen.getByRole('list').id);
    fireEvent.click(hide);
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('shows a long request whole, with no clamp', () => {
    const words = 'remove the price sticker and the tape '.repeat(20).trim();
    mount(makeView({ words }));
    const line = document.querySelector('[data-group-engine-words]')!;
    expect(line.textContent).toBe(`“${words}”`);
    expect(line.getAttribute('title')).toBe(words);
    expect(document.body.innerHTML).not.toContain('line-clamp');
    expect(document.body.innerHTML).not.toContain('truncate');
  });

  it.each<[string, Partial<GroupEngineCardView>]>([
    ['no recipients', { recipients: null }],
    ['blank recipients', { recipients: '  ' }],
    ['no limit', { mostMicros: null }],
    ['refusal no-recipient', { refusal: 'no-recipient' }],
    ['refusal no-limit', { refusal: 'no-limit' }],
    ['refusal no-consent-key', { refusal: 'no-consent-key' }],
  ])('offers no approval with %s: the sentence says why and the engine button opens the engine', (_, overrides) => {
    const { handlers } = mount(makeView(overrides));
    expect(screen.getByText('Open the image engine to see who receives these and the most it can cost.')).toBeTruthy();
    expect(primaries()).toEqual([]);
    expect(screen.queryByRole('button', { name: /^Try It/ })).toBeNull();
    expect(screen.queryByText(/^Goes to:/)).toBeNull();
    expect(screen.queryByText(/never more than/i)).toBeNull();
    expect(screen.queryByText(ASK_SET_REVIEW_COPY.enginePreviewSharing)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton }));
    expect(handlers.onOpenEngine).toHaveBeenCalledTimes(1);
    for (const button of screen.getAllByRole('button')) fireEvent.click(button);
    expect(handlers.onApprove).not.toHaveBeenCalled();
    expect(handlers.onRelease).not.toHaveBeenCalled();
  });

  it.each<[GroupApprovalRefusal, string]>([
    ['too-many-members', 'More than 256 photos. Leave some out first.'],
    ['duplicate-member', 'These photos can’t be sent together as they are. Nothing was sent.'],
    ['no-words', 'These photos can’t be sent together as they are. Nothing was sent.'],
  ])('refuses %s with its sentence and no way to approve', (refusal, sentence) => {
    const { handlers } = mount(makeView({ refusal }));
    expect(screen.getByText(sentence)).toBeTruthy();
    expect(primaries()).toEqual([]);
    expect(screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton })).toBeNull();
    for (const button of screen.getAllByRole('button')) fireEvent.click(button);
    expect(handlers.onApprove).not.toHaveBeenCalled();
    expect(handlers.onNotNow).toHaveBeenCalledTimes(1);
  });

  it('is not drawn without photos', () => {
    expect(mount(makeView({ refusal: 'no-members' })).container.innerHTML).toBe('');
    cleanup();
    expect(mount(makeView({ members: [] })).container.innerHTML).toBe('');
  });
});

describe('GroupEngineCard: the first one, then the rest', () => {

  it('shows the first result, says the others have not been sent, and releases them once per press', async () => {
    const user = userEvent.setup();
    const { handlers } = mount(makeView({ phase: 'first-shown', cameBack: 1, notSent: 11 }));
    expect(screen.getByRole('group', { name: 'Here is the first one: Dark mug.' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Dark mug' }).getAttribute('src')).toBe('blob:first-result');
    expect(screen.getByText('The other 11 have not been sent.')).toBeTruthy();
    const release = screen.getByRole('button', { name: 'Send the Other 11' });
    expect(primaries()).toEqual([release]);
    await user.click(release);
    expect(handlers.onRelease).toHaveBeenCalledTimes(1);
    release.focus();
    await user.keyboard('{Enter}');
    expect(handlers.onRelease).toHaveBeenCalledTimes(2);
    await user.keyboard(' ');
    expect(handlers.onRelease).toHaveBeenCalledTimes(3);
    await user.click(screen.getByRole('button', { name: 'Stop the Rest' }));
    expect(handlers.onStop.mock.calls).toEqual([['not-right']]);
    await user.click(screen.getByRole('button', { name: 'Open at Full Size' }));
    expect(handlers.onOpenFirst).toHaveBeenCalledTimes(1);
    expect(handlers.onRelease).toHaveBeenCalledTimes(3);
    expect(handlers.onApprove).not.toHaveBeenCalled();
  });

  it('a result that exists is not a picture shown: no Send the Other N until the picture loaded and the driver took it', () => {
    const first = members(12)[0]!;
    const { handlers, rerender } = mount(makeView({ phase: 'first-shown', cameBack: 1, notSent: 11,
      first: { ...first, resultUrl: 'blob:first-result', shown: false } }));
    expect(screen.queryByRole('button', { name: /^Send the Other/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open at Full Size' })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('The first one is back: Dark mug. Showing it…');
    fireEvent.load(screen.getByRole('img', { name: 'Dark mug' }));
    expect(handlers.onFirstShown.mock.calls).toEqual([['blob:first-result']]);
    // Loaded, but until the driver has taken the report the rest still cannot be released from here.
    expect(screen.queryByRole('button', { name: /^Send the Other/ })).toBeNull();
    rerender(<GroupEngineCard view={makeView({ phase: 'first-shown', cameBack: 1, notSent: 11,
      first: { ...first, resultUrl: 'blob:first-result', shown: true } })} {...handlers} />);
    expect(screen.getByRole('button', { name: 'Send the Other 11' })).toBeTruthy();
  });

  it('a picture that fails to load says so and offers only to show it again or to stop', () => {
    const first = members(12)[0]!;
    const { handlers } = mount(makeView({ phase: 'first-shown', cameBack: 1, notSent: 11,
      first: { ...first, resultUrl: 'blob:first-result', shown: false } }));
    fireEvent.error(screen.getByRole('img', { name: 'Dark mug' }));
    expect(screen.getByRole('status').textContent).toBe('The first one is back: Dark mug. Its picture could not be shown.');
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Try Showing It Again', 'Stop the Rest']);
    fireEvent.click(screen.getByRole('button', { name: 'Try Showing It Again' }));
    const again = screen.getByRole('img', { name: 'Dark mug' });
    expect(again.getAttribute('src')).toBe('blob:first-result');
    fireEvent.load(again);
    expect(handlers.onFirstShown.mock.calls).toEqual([['blob:first-result']]);
    expect(handlers.onRelease).not.toHaveBeenCalled();
  });

  it.each<[GroupRunPhase, Partial<GroupEngineCardView>]>([
    ['offered', {}],
    ['offered', { recipients: null }],
    ['offered', { refusal: 'too-many-members' }],
    ['first-sending', { notSent: 11 }],
    ['first-shown', { cameBack: 1, notSent: 11, first: { ...members(12)[0]!, resultUrl: 'blob:first-result', shown: false } }],
    ['first-shown', { cameBack: 1, notSent: 11, first: { ...members(12)[0]!, resultUrl: null, shown: false } }],
    ['rest-sending', { cameBack: 5, notSent: 5, spentMicros: 420_000 }],
    ['done', { cameBack: 12, notSent: 0, spentMicros: 840_000 }],
    ['stopped', { cameBack: 3, notSent: 9, stop: { cause: 'not-right' } }],
    ['stopped', { cameBack: 0, notSent: 11, stop: { cause: 'first-failed' } }],
  ])('has no control that sends the rest in %s', (phase, overrides) => {
    const { handlers } = mount(makeView({ phase, ...overrides }));
    fireEvent.click(screen.queryByRole('button', { name: 'Show Names' }) ?? document.body);
    for (const button of screen.queryAllByRole('button')) {
      expect(button.textContent).not.toMatch(/^Send the Other/);
      fireEvent.click(button);
      fireEvent.keyDown(button, { key: 'Enter' });
      fireEvent.keyUp(button, { key: 'Enter' });
    }
    expect(handlers.onRelease).not.toHaveBeenCalled();
  });

  it('counts what is back while the rest are sent, with what was spent only when it is known', () => {
    const { handlers } = mount(makeView({ phase: 'rest-sending', cameBack: 5, notSent: 5, spentMicros: 420_000 }));
    expect(screen.getByRole('group', { name: '5 of 12 are back. $0.42 spent so far.' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop the Rest' }));
    expect(handlers.onStop.mock.calls).toEqual([['not-right']]);
    cleanup();
    mount(makeView({ phase: 'rest-sending', cameBack: 1, notSent: 9, spentMicros: null }));
    expect(screen.getByRole('group', { name: '1 of 12 is back.' })).toBeTruthy();
    expect(screen.queryByText(/spent/)).toBeNull();
  });

  it('in first-sending, pauses the working mark and offers a jump when the first photo is waiting on your answer', () => {
    const onJumpToTile = vi.fn();
    const target = { refId: 'ref-2', tileId: 'tile-2', ordinal: 3, name: 'Red mug' };
    const { handlers } = mount(makeView({ phase: 'first-sending', notSent: 11, needsAnswer: [target] }), { onJumpToTile });
    expect(screen.getByRole('group', { name: '1 waiting on your answer: #3 Red mug.' })).toBeTruthy();
    expect(document.querySelectorAll('[data-energy-mark]')).toHaveLength(0);
    expect(screen.getByRole('status').className.split(' ')).toContain('numeric');
    const jump = screen.getByRole('button', { name: 'Go to #3' });
    expect(jump.hasAttribute('data-group-engine-hold')).toBe(false);
    expect(screen.getByRole('button', { name: 'Stop' }).hasAttribute('data-group-engine-hold')).toBe(true);
    fireEvent.click(jump);
    expect(onJumpToTile.mock.calls).toEqual([['tile-2', 3]]);
    expect(handlers.onApprove).not.toHaveBeenCalled();
    expect(handlers.onRelease).not.toHaveBeenCalled();
    expect(handlers.onStop).not.toHaveBeenCalled();
  });

  it('in rest-sending, names photos waiting on your answer, keeps the mark only while another photo is still working, and jumps to each tile', () => {
    const onJumpToTile = vi.fn();
    const firstQ = { refId: 'ref-1', tileId: 'tile-1', ordinal: 2, name: 'Blue mug' };
    const secondQ = { refId: 'ref-4', tileId: 'tile-4', ordinal: 5, name: 'Small vase' };
    // 1 back, 2 in flight (9 not sent): 1 waiting on answer and 1 still working -> mark stays turning.
    mount(makeView({ phase: 'rest-sending', cameBack: 1, notSent: 9, needsAnswer: [firstQ] }), { onJumpToTile });
    expect(screen.getByRole('group', { name: '1 of 12 is back. 1 waiting on your answer.' })).toBeTruthy();
    expect(document.querySelectorAll('[data-energy-mark]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Go to #2' }));
    expect(onJumpToTile.mock.calls).toEqual([['tile-1', 2]]);
    cleanup();
    // 1 back, 2 in flight (9 not sent): both waiting on your answer -> mark stops turning.
    onJumpToTile.mockClear();
    mount(makeView({ phase: 'rest-sending', cameBack: 1, notSent: 9, spentMicros: 140_000, needsAnswer: [firstQ, secondQ] }), { onJumpToTile });
    expect(screen.getByRole('group', { name: '1 of 12 is back. 2 waiting on your answer. $0.14 spent so far.' })).toBeTruthy();
    expect(document.querySelectorAll('[data-energy-mark]')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Go to #5' }));
    expect(onJumpToTile.mock.calls).toEqual([['tile-4', 5]]);
  });

  it('default jump scrolls the matching tile into view and focuses its answer input or whole-photo button', () => {
    const scrollIntoView = vi.fn();
    const target = { refId: 'ref-2', tileId: 'tile-2', ordinal: 3, name: 'Red mug' };
    const handlers = spies();
    const { container, rerender } = render(
      <section data-ask-set-review="true">
        <GroupEngineCard view={makeView({ phase: 'first-sending', notSent: 11, needsAnswer: [target] })} {...handlers} />
        <div data-ask-set-grid="true">
          <article data-ask-set-tile="3">
            <form><input name="answer" aria-label="Answer for this photo" /><button type="submit">Send Answer</button></form>
          </article>
        </div>
      </section>,
    );
    const article = container.querySelector<HTMLElement>('[data-ask-set-tile="3"]')!;
    article.scrollIntoView = scrollIntoView;
    fireEvent.click(screen.getByRole('button', { name: 'Go to #3' }));
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    expect(document.activeElement).toBe(article.querySelector('input[name="answer"]'));

    // For a whole-photo question with no text input, jump skips any inspect button and focuses the authorization button.
    scrollIntoView.mockClear();
    rerender(
      <section data-ask-set-review="true">
        <GroupEngineCard view={makeView({ phase: 'first-sending', notSent: 11, needsAnswer: [target] })} {...handlers} />
        <div data-ask-set-grid="true">
          <article data-ask-set-tile="3">
            <button type="button" data-ask-set-inspect="3">100%</button>
            <button type="button">Allow Editing This Whole Photo</button>
          </article>
        </div>
      </section>,
    );
    const updatedArticle = container.querySelector<HTMLElement>('[data-ask-set-tile="3"]')!;
    updatedArticle.scrollIntoView = scrollIntoView;
    fireEvent.click(screen.getByRole('button', { name: 'Go to #3' }));
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Allow Editing This Whole Photo' }));
  });

  it('hands focus to Stop if a focused jump button leaves when the question clears', () => {
    const target = { refId: 'ref-2', tileId: 'tile-2', ordinal: 3, name: 'Red mug' };
    const { handlers, rerender } = mount(makeView({ phase: 'first-sending', notSent: 11, needsAnswer: [target] }));
    const jump = screen.getByRole('button', { name: 'Go to #3' });
    jump.focus();
    expect(document.activeElement).toBe(jump);
    rerender(<GroupEngineCard view={makeView({ phase: 'first-sending', notSent: 11, needsAnswer: [] })} {...handlers} />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Stop' }));
  });

  it('ends by saying how many were made, what was spent, and opens the next', () => {
    const { handlers } = mount(makeView({ phase: 'done', cameBack: 12, notSent: 0, spentMicros: 840_000 }));
    expect(screen.getByRole('group', { name: 'Made by the image engine · 12 of 12 left to keep. $0.84 spent.' })).toBeTruthy();
    const open = screen.getByRole('button', { name: 'Open the Next' });
    expect(primaries()).toEqual([open]);
    fireEvent.click(open);
    expect(handlers.onOpenFirst).toHaveBeenCalledTimes(1);
    cleanup();
    mount(makeView({ phase: 'done', cameBack: 10, failed: 2, notSent: 0, spentMicros: null }));
    expect(screen.getByRole('group', { name: 'Made by the image engine · 10 of 12 left to keep. 2 did not come back.' })).toBeTruthy();
    cleanup();
    mount(makeView({ phase: 'done', members: members(1), cameBack: 1, notSent: 0, spentMicros: 70_000 }));
    expect(screen.getByRole('group', { name: 'Made by the image engine · 1 left to keep. $0.07 spent.' })).toBeTruthy();
  });

  it('counts down drafts left to keep, ends cleanly when all are kept, and reports skipped or failed drafts quietly', () => {
    const { handlers, rerender } = mount(makeView({ phase: 'done', members: members(5), cameBack: 5, kept: 2, leftToKeep: 3, notKept: 0, notSent: 0, spentMicros: null }));
    expect(screen.getByRole('group', { name: 'Made by the image engine · 3 of 5 left to keep.' })).toBeTruthy();
    const open = screen.getByRole('button', { name: 'Open the Next' });
    expect(primaries()).toEqual([open]);
    fireEvent.click(open);
    expect(handlers.onOpenFirst).toHaveBeenCalledTimes(1);

    rerender(<GroupEngineCard view={makeView({ phase: 'done', members: members(5), cameBack: 5, kept: 5, leftToKeep: 0, notKept: 0, notSent: 0, spentMicros: null })} {...handlers} />);
    expect(screen.getByRole('group', { name: 'Made by the image engine · all 5 kept.' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();

    rerender(<GroupEngineCard view={makeView({ phase: 'done', members: members(5), cameBack: 5, kept: 2, leftToKeep: 0, notKept: 3, notSent: 0, spentMicros: null })} {...handlers} />);
    expect(screen.getByRole('group', { name: 'Made by the image engine · 2 kept · 3 not kept.' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    const status = screen.getByRole('status');
    expect(status.className).toContain('numeric');
    expect(status.className).not.toMatch(/warn|danger|error/i);
    expect(document.querySelectorAll('[data-energy-mark]')).toHaveLength(0);

    rerender(<GroupEngineCard view={makeView({ phase: 'done', members: members(5), cameBack: 2, failed: 3, kept: 2, leftToKeep: 0, notKept: 3, notSent: 0, spentMicros: null })} {...handlers} />);
    expect(screen.getByRole('group', { name: 'Made by the image engine · 2 kept · 3 not kept.' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();

    rerender(<GroupEngineCard view={makeView({ phase: 'done', members: members(1), cameBack: 1, kept: 1, leftToKeep: 0, notKept: 0, notSent: 0, spentMicros: null })} {...handlers} />);
    expect(screen.getByRole('group', { name: 'Made by the image engine · 1 kept.' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();

    rerender(<GroupEngineCard view={makeView({ phase: 'done', members: members(1), cameBack: 1, kept: 0, leftToKeep: 0, notKept: 1, notSent: 0, spentMicros: null })} {...handlers} />);
    expect(screen.getByRole('group', { name: 'Made by the image engine · 0 kept · 1 not kept.' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('GroupEngineCard: judging and correcting the first one', () => {
  const CORRECTION: NonNullable<GroupEngineCardView['correction']> = { send: 'open', aboutMicros: 42_000, mostMicros: 960_000, last: null };
  const back = (overrides: Partial<GroupEngineCardView> = {}) => makeView({ phase: 'first-shown', cameBack: 1, notSent: 11, mostMicros: 960_000, correction: CORRECTION, ...overrides });
  const release = () => screen.queryByRole('button', { name: 'Send the Other 11' });
  const openForm = () => { fireEvent.click(screen.getByRole('button', { name: 'Say What’s Wrong' })); };
  const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Say what’s wrong' });

  it('stands beside its original, with the engine’s own note only when it asked for a check', () => {
    mount(back({ first: { ...members(12)[0]!, resultUrl: 'blob:first-result', shown: true, toCheck: 'The handle may be cut.' } }));
    expect(screen.getAllByRole('img').map(picture => [picture.getAttribute('alt'), picture.getAttribute('src')]))
      .toEqual([['Before: Dark mug', 'blob:thumb-0'], ['Dark mug', 'blob:first-result']]);
    expect(screen.getByText('The image engine says to check this one: “The handle may be cut.”')).toBeTruthy();
    cleanup();
    mount(back());
    expect(screen.queryByText(/says to check/)).toBeNull();
  });

  it('the yes for the rest shows the words it sends and what it can cost, and those words can be changed', () => {
    const { handlers, rerender } = mount(back({ words: 'remove the price sticker\nkeep the shadow' }));
    const words = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Words sent with the other 11' });
    expect(words.value).toBe('remove the price sticker\nkeep the shadow');
    expect(screen.getByText('Goes to: openai.')).toBeTruthy();
    expect(screen.getByText('Up to $0.96 for the other 11 (what is left of the limit).')).toBeTruthy();
    fireEvent.change(words, { target: { value: 'remove the tape' } });
    expect(handlers.onWords.mock.calls).toEqual([['remove the tape']]);
    // Enter writes a new line, held down or not.
    expect(fireEvent.keyDown(words, { key: 'Enter', repeat: true })).toBe(true);
    for (const refused of ['  ', 'x'.repeat(4001)]) {
      rerender(<GroupEngineCard view={back({ words: refused })} {...handlers} />);
      expect(release()!.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(release()!);
    }
    expect(handlers.onRelease).not.toHaveBeenCalled();
  });

  it('while the person says what is wrong nothing on the card can send the rest, and one press sends the correction', () => {
    vi.useFakeTimers();
    const { handlers, rerender } = mount(back());
    openForm();
    expect(document.activeElement).toBe(field());
    expect(release()).toBeNull();
    expect(screen.queryByRole('textbox', { name: /^Words sent/ })).toBeNull();
    const send = () => screen.getByRole('button', { name: 'Send Correction' });
    expect(screen.getByText('Only this photo is sent. About $0.042, never more than $0.96, what is left of your spending limit.')).toBeTruthy();
    fireEvent.click(send());
    expect(handlers.onCorrect).not.toHaveBeenCalled();
    fireEvent.change(field(), { target: { value: 'the left edge is rough' } });
    expect(handlers.onWrong).toHaveBeenLastCalledWith('the left edge is rough');
    rerender(<GroupEngineCard view={back({ wrong: 'the left edge is rough' })} {...handlers} />);
    // No form around it, so Enter in the field never presses Send; and a late second press on what opened it is held.
    expect(field().form).toBeNull();
    fireEvent.click(send());
    expect(handlers.onCorrect).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(700); });
    fireEvent.click(send());
    expect(handlers.onCorrect.mock.calls).toEqual([['open']]);
    expect(handlers.onRelease).not.toHaveBeenCalled();
  });

  it('leaving the form takes the words out of the run’s way and brings them back with it; Escape leaves only the form', () => {
    const outer = vi.fn();
    const handlers = spies();
    const card = (wrong: string) => <div onKeyDown={outer}><GroupEngineCard view={back({ wrong })} {...handlers} /></div>;
    const { rerender } = render(card(''));
    openForm();
    rerender(card('the left edge is rough'));
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(outer).not.toHaveBeenCalled();
    expect(handlers.onWrong).toHaveBeenLastCalledWith('');
    rerender(card(''));
    expect(release()).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Say What’s Wrong' }));
    openForm();
    expect(handlers.onWrong).toHaveBeenLastCalledWith('the left edge is rough');
  });

  it('a correction that gave nothing new comes back with its words, says so, and still holds the rest', () => {
    mount(back({ wrong: 'the left edge is rough', correction: { ...CORRECTION, last: 'unchanged' } }));
    expect(field().value).toBe('the left edge is rough');
    expect(screen.getByRole('status').textContent).toBe('That correction gave no new result, so this is still the one from before. It may have been charged.');
    expect(release()).toBeNull();
  });

  it('once its task is over the button says the photo goes again from the start, quotes every word, and sends that', () => {
    const { handlers, rerender } = mount(back({ wrong: 'the left edge is rough' }));
    // The offer changes under the finger: the new meaning is held for a moment.
    rerender(<GroupEngineCard view={back({ wrong: 'the left edge is rough', correction: { ...CORRECTION, send: 'closed', last: 'closed' } })} {...handlers} />);
    expect(screen.queryByRole('button', { name: 'Send Correction' })).toBeNull();
    const send = screen.getByRole('button', { name: 'Send It Again from the Start' });
    expect(screen.getByRole('status').textContent).toBe('Nothing was sent.');
    expect(screen.getByText(/sent again from the start with “remove the price sticker” and what you write here/)).toBeTruthy();
    expect(send.getAttribute('data-swap-held')).toBe('true');
    fireEvent.click(send);
    expect(handlers.onCorrect).not.toHaveBeenCalled();
    cleanup();
    const again = mount(back({ wrong: 'the left edge is rough', correction: { ...CORRECTION, send: 'closed' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Send It Again from the Start' }));
    expect(again.handlers.onCorrect.mock.calls).toEqual([['closed']]);
  });

  it('a press that found the photo changed shows the new Before, and the second press of a double click does not send that one unseen', () => {
    vi.useFakeTimers();
    const closed = { ...CORRECTION, send: 'closed' as const };
    const { handlers, rerender } = mount(back({ wrong: 'the left edge is rough', correction: closed }));
    const send = () => { fireEvent.click(screen.getByRole('button', { name: 'Send It Again from the Start' })); };
    send();
    expect(handlers.onCorrect).toHaveBeenCalledTimes(1);
    rerender(<GroupEngineCard view={back({ wrong: 'the left edge is rough', correction: { ...closed, closedBy: 'photo', last: 'changed' },
      first: { ...members(12)[0]!, thumbUrl: 'blob:as-it-is-now', resultUrl: 'blob:first-result', shown: true, photoChanged: true } })} {...handlers} />);
    expect(screen.getByRole('img', { name: 'Before: Dark mug' }).getAttribute('src')).toBe('blob:as-it-is-now');
    send();
    expect(handlers.onCorrect).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(700); });
    send();
    expect(handlers.onCorrect).toHaveBeenCalledTimes(2);
  });

  it('what the press sends, and that it replaces the result, belongs to the field and its button, and is announced when it changes under the person', () => {
    const { handlers, rerender } = mount(back({ wrong: 'the left edge is rough' }));
    const said = (control: HTMLElement) => (control.getAttribute('aria-describedby') ?? '').split(' ').map(id => document.getElementById(id)?.textContent ?? '').join(' ');
    // A screen reader says only what changes in a live region it already knows, so the region is there while corrections are open.
    const region = document.querySelector<HTMLElement>('[data-group-engine-correction] [aria-live="polite"]');
    expect(region).not.toBeNull();
    expect(region!.textContent).toContain('“remove the price sticker”');
    expect(region!.textContent).not.toContain('replaced');
    rerender(<GroupEngineCard view={back({ wrong: 'the left edge is rough', correction: { ...CORRECTION, send: 'closed' } })} {...handlers} />);
    expect(region!.isConnected).toBe(true);
    expect(region!.textContent).toContain('and this result is replaced.');
    for (const control of [field(), screen.getByRole('button', { name: 'Send It Again from the Start' })]) {
      expect(said(control)).toContain('and this result is replaced.');
      expect(said(control)).toContain('never more than $0.96');
    }
  });

  it('with no money left it offers neither a correction nor the rest', () => {
    mount(back({ mostMicros: 0, wrong: 'the left edge is rough', correction: { ...CORRECTION, mostMicros: null } }));
    expect(screen.getByText('What is left of your spending limit cannot cover another photo.')).toBeTruthy();
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Open at Full Size', 'Before', 'Cancel', 'Stop the Rest']);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(release()).toBeNull();
  });

  it.each<[string, Partial<GroupEngineCardView>]>([
    ['the offer', { phase: 'offered', notSent: 12, nothingLeft: 'short' }],
    ['the offer, with nothing at all left', { phase: 'offered', notSent: 12, mostMicros: 0 }],
    // The first result's own price already says it: one more send of that photo is not covered.
    ['the first result', { correction: { ...CORRECTION, mostMicros: null } }],
    ['the first result, once kept', { correction: null, nothingLeft: 'short' }],
    ['a stopped run', { phase: 'stopped', stop: { cause: 'not-right' }, nothingLeft: 'short' }],
  ])('what is left does not cover one more photo: %s says so and opens the engine, and nothing on it sends', (_, overrides) => {
    const onOfferAgain = vi.fn();
    const { handlers } = mount(back({ mostMicros: 20_000, ...overrides }), { onOfferAgain });
    expect(screen.getByText('What is left of your spending limit cannot cover another photo.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(Try It|Send the Other)/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton }));
    expect(handlers.onOpenEngine).toHaveBeenCalledTimes(1);
    for (const button of screen.getAllByRole('button')) { fireEvent.click(button); }
    for (const sends of [handlers.onApprove, handlers.onRelease, handlers.onCorrect, onOfferAgain]) expect(sends).not.toHaveBeenCalled();
  });

  it('a first one the person already kept takes no correction', () => {
    mount(back({ correction: null }));
    expect(screen.queryByRole('button', { name: 'Say What’s Wrong' })).toBeNull();
    expect(release()).toBeTruthy();
  });

  it('shows in the offer which photo goes first, and the person can choose another from the keyboard', () => {
    const list = members(12).map((member, index) => ({ ...member, ordinal: index + 1, ...(index === 10 ? { name: 'Dark mug' } : {}) }));
    const { handlers } = mount(makeView({ members: list, goesFirst: 'ref-9' }));
    // Drawn first, so it is not one of the photos behind "+6".
    expect(screen.getAllByRole('img').map(picture => picture.getAttribute('alt') ?? picture.getAttribute('aria-label'))).toEqual(['Bowl', ...NAMES.slice(0, 5)]);
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Photo to send first' }), { key: 'Enter' });
    // Two photos with one name are told apart by their number.
    fireEvent.keyDown(screen.getByRole('option', { name: '#11 Dark mug' }), { key: 'Enter' });
    expect(handlers.onChooseFirst.mock.calls).toEqual([['ref-10']]);
    expect(handlers.onApprove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Try It on the First Photo' }));
    expect(handlers.onApprove.mock.calls).toEqual([[list.map(member => member.refId)]]);
  });

  it('an offer made again shows the corrected words in a field, and blank ones cannot be approved', () => {
    const { handlers, rerender } = mount(makeView({ words: 'remove the price sticker\nthe left edge is rough', wordsEditable: true }));
    const words = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Words sent with these photos' });
    expect(words.value).toBe('remove the price sticker\nthe left edge is rough');
    rerender(<GroupEngineCard view={makeView({ words: ' ', wordsEditable: true })} {...handlers} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try It on the First Photo' }));
    expect(handlers.onApprove).not.toHaveBeenCalled();
  });

  it('counts the results the engine says to check, in every phase that counts results', () => {
    for (const phase of ['rest-sending', 'done', 'stopped'] as const) {
      mount(makeView({ phase, cameBack: 3, notSent: 0, toCheck: 2, stop: phase === 'stopped' ? { cause: 'person' } : null }));
      expect(screen.getByRole('group').textContent).toContain('The image engine says to check 2 of them.');
      cleanup();
    }
  });
});

describe('GroupEngineCard: stopped', () => {
  it.each<[NonNullable<GroupEngineCardView['stop']>, number, string]>([
    [{ cause: 'two-failures' }, 9, 'Stopped: two in a row did not come back. 9 photos were not sent.'],
    [{ cause: 'two-failures' }, 0, 'Stopped: two in a row did not come back.'],
    [{ cause: 'first-failed' }, 11, 'The first one did not come back. Nothing else was sent.'],
    [{ cause: 'person' }, 9, 'Stopped. 9 photos were not sent.'],
    [{ cause: 'not-right' }, 9, 'Stopped. 9 photos were not sent.'],
    [{ cause: 'not-right' }, 1, 'Stopped. 1 photo was not sent.'],
    [{ cause: 'approval-void' }, 9, 'Stopped: something changed after you said yes. Nothing more was sent.'],
  ])('says why for %o with %i not sent', (stop, notSent, sentence) => {
    mount(makeView({ phase: 'stopped', stop, notSent }));
    expect(screen.getByRole('group', { name: sentence })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('adds what came back, what was spent and Open the First when some did', () => {
    const { handlers } = mount(makeView({ phase: 'stopped', stop: { cause: 'not-right' }, cameBack: 3, notSent: 9, spentMicros: 210_000 }));
    expect(screen.getByText('3 came back. Open each to keep it.')).toBeTruthy();
    expect(screen.getByText('$0.21 spent.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open the First' }));
    expect(handlers.onOpenFirst).toHaveBeenCalledTimes(1);
    cleanup();
    mount(makeView({ phase: 'stopped', stop: { cause: 'person' }, cameBack: 1, notSent: 11 }));
    expect(screen.getByText('1 came back. Open it to keep it.')).toBeTruthy();
    expect(screen.queryByText(/spent/)).toBeNull();
  });

  it('omits its spent sentence when hideSpent is true so it does not conflict with the set spend line below', () => {
    mount(makeView({ phase: 'rest-sending', cameBack: 5, notSent: 5, spentMicros: 420_000 }), { hideSpent: true });
    expect(screen.getByRole('group', { name: '5 of 12 are back.' })).toBeTruthy();
    expect(screen.queryByText(/spent/)).toBeNull();
    cleanup();
    mount(makeView({ phase: 'done', cameBack: 12, notSent: 0, spentMicros: 840_000 }), { hideSpent: true });
    expect(screen.getByRole('group', { name: 'Made by the image engine · 12 of 12 left to keep.' })).toBeTruthy();
    expect(screen.queryByText(/spent/)).toBeNull();
    cleanup();
    mount(makeView({ phase: 'stopped', stop: { cause: 'not-right' }, cameBack: 3, notSent: 9, spentMicros: 210_000 }), { hideSpent: true });
    expect(screen.getByText('3 came back. Open each to keep it.')).toBeTruthy();
    expect(screen.queryByText(/spent/)).toBeNull();
  });
});

describe('GroupEngineCard: marks and motion around the words', () => {
  const first = members(12)[0]!;
  const PHASES: readonly [GroupRunPhase, Partial<GroupEngineCardView>][] = [
    ['offered', {}],
    ['first-sending', { notSent: 11 }],
    ['first-shown', { cameBack: 1, notSent: 11 }],
    ['rest-sending', { cameBack: 3, notSent: 0, spentMicros: 210_000 }],
    ['done', { cameBack: 12, notSent: 0, spentMicros: 840_000 }],
    ['stopped', { cameBack: 3, notSent: 9, spentMicros: 210_000, stop: { cause: 'not-right' } }],
  ];
  const cardElement = () => document.querySelector<HTMLElement>('[data-group-engine-card]')!;
  const phaseElement = () => document.querySelector<HTMLElement>('[data-group-engine-phase]')!;
  const marks = () => document.querySelectorAll('[data-energy-mark]');

  it.each(PHASES)('a mark turns only while the image engine works: %s', (phase, overrides) => {
    mount(makeView({ phase, ...overrides }));
    const working = phase === 'first-sending' || phase === 'rest-sending';
    expect(marks()).toHaveLength(working ? 1 : 0);
    if (!working) return;
    const mark = marks()[0]!;
    expect(mark.getAttribute('data-energy-mark')).toBe('working');
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    // The mark sits beside the sentence, not in it: the status keeps its own words and the card's name.
    const status = screen.getByRole('status');
    expect(status.contains(mark)).toBe(false);
    expect(status.parentElement).toBe(mark.parentElement);
    expect(cardElement().getAttribute('aria-labelledby')).toBe(status.id);
  });

  it('the ring fills only by results that came back', () => {
    mount(makeView({ phase: 'first-sending', notSent: 11 }));
    expect(marks()[0]!.hasAttribute('data-energy-progress')).toBe(false);
    cleanup();
    mount(makeView({ phase: 'rest-sending', cameBack: 0, notSent: 0 }));
    expect(marks()[0]!.hasAttribute('data-energy-progress')).toBe(false);
    cleanup();
    mount(makeView({ phase: 'rest-sending', cameBack: 3, notSent: 0 }));
    expect(marks()[0]!.getAttribute('data-energy-progress')).toBe('known');
    expect(document.querySelector<HTMLElement>('[data-energy-mark]')!.style.getPropertyValue('--energy-arc')).toBe('0.25');
  });

  it('each phase arrives once as a whole block; the card itself stays', () => {
    const { handlers, rerender } = mount(makeView());
    const card = cardElement();
    let block = phaseElement();
    expect(card.children).toHaveLength(1);
    expect(block.className.split(' ')).toContain('mo-reveal');
    for (const [phase, overrides] of PHASES.slice(1)) {
      rerender(<GroupEngineCard view={makeView({ phase, ...overrides })} {...handlers} />);
      expect(cardElement()).toBe(card);
      expect(phaseElement()).not.toBe(block);
      block = phaseElement();
      expect(block.getAttribute('data-group-engine-phase')).toBe(phase);
      expect(block.className.split(' ')).toContain('mo-reveal');
      expect(block.style.getPropertyValue('--mo-i')).toBe('0');
    }
  });

  it('nothing arrives twice inside a phase: the first picture is not drawn again when it is counted as shown', () => {
    const view = (shown: boolean) => makeView({ phase: 'first-shown', cameBack: 1, notSent: 11, first: { ...first, resultUrl: 'blob:first-result', shown } });
    const { handlers, rerender } = mount(view(false));
    const block = phaseElement();
    const picture = screen.getByRole('img', { name: 'Dark mug' });
    fireEvent.load(picture);
    rerender(<GroupEngineCard view={view(true)} {...handlers} />);
    expect(phaseElement()).toBe(block);
    expect(screen.getByRole('img', { name: 'Dark mug' })).toBe(picture);
    expect(handlers.onFirstShown).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Partial<GroupEngineCardView>]>([
    ['twelve photos', {}],
    ['one photo', { members: members(1) }],
  ])('no sentence or button of the approval waits its turn: %s', (_, overrides) => {
    mount(makeView(overrides));
    expect(phaseElement().style.getPropertyValue('--mo-i')).toBe('0');
    const parts = [...cardElement().querySelectorAll<HTMLElement>('h3, p, button, button *')];
    expect(parts.filter(part => part.tagName === 'P').length).toBeGreaterThanOrEqual(4);
    for (const part of parts) {
      expect(part.className.split(' ')).not.toContain('mo-reveal');
      expect(part.style.getPropertyValue('--mo-i')).toBe('');
      expect(part.hasAttribute('disabled')).toBe(false);
      expect(part.hasAttribute('aria-disabled')).toBe(false);
    }
  });

  it('thumbnails arrive one after another, and a photo with no thumbnail keeps its bordered square', () => {
    mount(makeView());
    const thumbnails = screen.getAllByRole('img');
    expect(thumbnails).toHaveLength(6);
    thumbnails.forEach((thumbnail, index) => {
      expect(thumbnail.className.split(' ')).toContain('mo-reveal');
      expect(thumbnail.style.getPropertyValue('--mo-i')).toBe(index.toString());
    });
    expect(thumbnails[1]!.tagName).toBe('SPAN');
    expect(thumbnails[1]!.className.split(' ')).toEqual(expect.arrayContaining(['border', 'border-border', 'h-10', 'w-10']));
  });

  it('the first picture and its original have the same box, and have it before their pixels', () => {
    mount(makeView({ phase: 'first-shown', cameBack: 1, notSent: 11, first: { ...first, resultUrl: 'blob:first-result', shown: false } }));
    const [before, after] = screen.getAllByRole('img');
    expect(after!.className.split(' ')).toEqual(expect.arrayContaining(['mo-reveal', 'aspect-square', 'w-full', 'object-contain', 'bg-input']));
    expect(before!.className).toBe(after!.className);
  });

  it('Show Names and Hide Names keep one width, and the names arrive', () => {
    mount(makeView());
    const label = () => screen.getByRole('button', { name: /Names$/ }).firstElementChild as HTMLElement;
    expect(label().getAttribute('data-reserve')).toBe('Show Names');
    expect(label().className.split(' ')).toEqual(expect.arrayContaining(['inline-grid', 'after:invisible', 'after:h-0', 'after:overflow-hidden', 'after:content-[attr(data-reserve)]']));
    fireEvent.click(screen.getByRole('button', { name: 'Show Names' }));
    expect(label().textContent).toBe('Hide Names');
    expect(label().getAttribute('data-reserve')).toBe('Show Names');
    expect(screen.getByRole('list').className.split(' ')).toContain('mo-reveal');
  });

  it('accounts for photos stopped while with the image engine separately from unsent and came back', () => {
    mount(makeView({
      phase: 'stopped',
      stop: { cause: 'not-right' },
      cameBack: 1,
      stoppedWithEngine: 2,
      notSent: 1,
      spentMicros: 0,
    }));
    const statement = screen.getByRole('status').parentElement!;
    expect([...statement.children].map(line => line.textContent)).toEqual([
      'Stopped. 2 photos were stopped while with the image engine. 1 photo was not sent.',
      '1 came back. Open it to keep it.',
      '$0.00 spent.',
    ]);
    cleanup();
    mount(makeView({
      phase: 'stopped',
      stop: { cause: 'person' },
      cameBack: 0,
      stoppedWithEngine: 1,
      notSent: 0,
    }));
    expect(screen.getByRole('status').textContent).toBe('Stopped. 1 photo was stopped while with the image engine.');
    cleanup();
    mount(makeView({
      phase: 'stopped',
      stop: { cause: 'approval-void', why: 'recipients-changed' },
      cameBack: 1,
      stoppedWithEngine: 2,
      notSent: 1,
    }));
    expect(screen.getByRole('status').textContent).toBe(
      'Stopped: who receives them changed after you said yes. 2 photos were stopped while with the image engine. 1 photo was not sent.',
    );
    cleanup();
    mount(makeView({
      phase: 'stopped',
      stop: { cause: 'not-right' },
      cameBack: 1,
      failed: 1,
      stoppedWithEngine: 2,
      notSent: 1,
    }));
    expect([...screen.getByRole('status').parentElement!.children].map(line => line.textContent)).toEqual([
      'Stopped. 2 photos were stopped while with the image engine. 1 photo was not sent.',
      '1 came back. Open it to keep it.',
      '1 did not come back.',
    ]);
  });
});

describe('GroupEngineCard: a stopped group offers the unsent photos again', () => {
  it('draws one filled "Send the Other N" that only calls onOfferAgain, with Open the First beside it', () => {
    const onOfferAgain = vi.fn();
    const { handlers } = mount(makeView({ phase: 'stopped', stop: { cause: 'not-right' }, cameBack: 3, stoppedWithEngine: 1, notSent: 4 }), { onOfferAgain });
    const send = screen.getByRole('button', { name: 'Send the Other 4' });
    expect(primaries()).toEqual([send]);
    expect(send.hasAttribute('data-group-engine-hold')).toBe(false);
    expect(screen.getByRole('button', { name: 'Open the First' }).hasAttribute('data-group-engine-hold')).toBe(true);
    fireEvent.click(send);
    expect(onOfferAgain).toHaveBeenCalledTimes(1);
    expect(handlers.onApprove).not.toHaveBeenCalled();
    expect(handlers.onRelease).not.toHaveBeenCalled();
  });

  it('offers no send when nothing is unsent or the run cannot offer again yet', () => {
    mount(makeView({ phase: 'stopped', stop: { cause: 'not-right' }, cameBack: 2, stoppedWithEngine: 1, notSent: 0 }), { onOfferAgain: vi.fn() });
    expect(screen.queryByRole('button', { name: /^Send the Other/ })).toBeNull();
    cleanup();
    mount(makeView({ phase: 'stopped', stop: { cause: 'not-right' }, cameBack: 2, notSent: 3 }));
    expect(screen.queryByRole('button', { name: /^Send the Other/ })).toBeNull();
    expect(primaries().map(button => button.textContent)).toEqual(['Open the First']);
  });
});

describe('GroupEngineCard: the keyboard keeps its place', () => {
  const first = members(12)[0]!;
  const sending = makeView({ phase: 'first-sending', notSent: 11 });
  const back = (shown: boolean) => makeView({ phase: 'first-shown', cameBack: 1, notSent: 11, first: { ...first, resultUrl: 'blob:first-result', shown } });
  const focused = () => document.activeElement?.textContent;

  it('hands focus from the pressed button to the stop that took its place, through every phase', () => {
    const { handlers, rerender } = mount(makeView());
    const show = (view: GroupEngineCardView) => { rerender(<GroupEngineCard view={view} {...handlers} />); };
    screen.getByRole('button', { name: 'Try It on the First Photo' }).focus();
    show(sending);
    expect(focused()).toBe('Stop');
    show(back(false));
    expect(focused()).toBe('Stop the Rest');
    // Send the Other 11 arriving does not take focus: nothing the card does puts a send under the person's finger.
    show(back(true));
    expect(screen.getByRole('button', { name: 'Send the Other 11' })).toBeTruthy();
    expect(focused()).toBe('Stop the Rest');
    screen.getByRole('button', { name: 'Send the Other 11' }).focus();
    show(makeView({ phase: 'rest-sending', cameBack: 1, notSent: 0 }));
    expect(focused()).toBe('Stop the Rest');
    show(makeView({ phase: 'done', cameBack: 12, notSent: 0 }));
    expect(focused()).toBe('Open the Next');
    expect(handlers.onStop).not.toHaveBeenCalled();
    expect(handlers.onRelease).not.toHaveBeenCalled();
    expect(handlers.onOpenFirst).not.toHaveBeenCalled();
  });

  it('takes no focus the person did not have in the card', () => {
    const { handlers, rerender } = mount(makeView());
    rerender(<GroupEngineCard view={sending} {...handlers} />);
    expect(document.activeElement).toBe(document.body);
    // Focus that the person moved out of the card stays where they put it.
    const outside = document.body.appendChild(document.createElement('button'));
    screen.getByRole('button', { name: 'Stop' }).focus();
    outside.focus();
    rerender(<GroupEngineCard view={back(false)} {...handlers} />);
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('keeps the place when Try Showing It Again leaves, and when a stopped run has nothing to open leaves focus alone', () => {
    const { handlers, rerender } = mount(back(false));
    fireEvent.error(screen.getByRole('img', { name: 'Dark mug' }));
    const again = screen.getByRole('button', { name: 'Try Showing It Again' });
    again.focus();
    fireEvent.click(again);
    expect(screen.queryByRole('button', { name: 'Try Showing It Again' })).toBeNull();
    expect(focused()).toBe('Stop the Rest');
    rerender(<GroupEngineCard view={makeView({ phase: 'stopped', stop: { cause: 'not-right' }, cameBack: 0, notSent: 11 })} {...handlers} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('when Send the Other N leaves because the picture changed, focus is not moved onto a stop', () => {
    const { handlers, rerender } = mount(back(true));
    screen.getByRole('button', { name: 'Send the Other 11' }).focus();
    rerender(<GroupEngineCard view={makeView({ phase: 'first-shown', cameBack: 1, notSent: 11, first: { ...first, resultUrl: 'blob:second-result', shown: false } })} {...handlers} />);
    expect(screen.queryByRole('button', { name: /^Send the Other/ })).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it.each<[string, GroupEngineCardView]>([
    ['offered', makeView()],
    ['offered, connect first', makeView({ recipients: null })],
    ['first-sending', sending],
    ['first-shown, loading', back(false)],
    ['first-shown', back(true)],
    ['rest-sending', makeView({ phase: 'rest-sending', cameBack: 3, notSent: 0 })],
    ['done', makeView({ phase: 'done', cameBack: 12, notSent: 0 })],
    ['stopped', makeView({ phase: 'stopped', stop: { cause: 'person' }, cameBack: 2, notSent: 10 })],
  ])('only a stop, Open the First or Open the Next can be handed focus, never a button that approves or sends: %s', (_, view) => {
    mount(view);
    const holds = [...document.querySelectorAll('[data-group-engine-hold]')].map(button => button.textContent);
    expect(holds.length).toBeLessThanOrEqual(1);
    for (const label of holds) expect(['Stop', 'Stop the Rest', 'Open the First', 'Open the Next']).toContain(label);
    for (const button of screen.getAllByRole('button')) {
      if (/^(Try It|Send the Other)/.test(button.textContent)) expect(button.hasAttribute('data-group-engine-hold')).toBe(false);
    }
  });

  it('a held Enter is one press: its repeats do not reach the button that just took focus', () => {
    mount(sending);
    const stop = screen.getByRole('button', { name: 'Stop' });
    // fireEvent answers false when the event's default (pressing the button) was prevented.
    expect(fireEvent.keyDown(stop, { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(stop, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(stop, { key: ' ', repeat: true })).toBe(true);
    expect(fireEvent.keyDown(stop, { key: 'Tab', repeat: true })).toBe(true);
  });
});

describe('GroupEngineCard: props in, callbacks out', () => {
  it('imports no controller, store or engine runtime', () => {
    const source = readFileSync('src/ui/automation/agentRun/creative/partner/group-engine/GroupEngineCard.tsx', 'utf8');
    const imports = [...source.matchAll(/from '([^']+)'/g)].map(match => match[1]);
    expect(imports.sort()).toEqual([
      './groupEngineCopy',
      './groupEngineFacts',
      './groupEngineSetPort',
      '@/lib/automation/project/groupEngine',
      '@/lib/shell/copyFormat',
      '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface',
      '@/ui/automation/agentRun/creative/partner/askCopy',
      '@/ui/automation/agentRun/creative/partner/askSetReviewCopy',
      '@/ui/automation/agentRun/creative/partner/askSetTypes',
      '@/ui/automation/agentRun/generalImage/generalImageMoney',
      '@/ui/hooks/useBeforePress',
      '@/ui/primitives/Select',
      '@/ui/primitives/busyRefusal',
      '@/ui/primitives/buttonStyles',
      '@/ui/primitives/energy',
      '@/ui/primitives/energyMark',
      '@/ui/primitives/startHeldAfterStop',
      '@/ui/primitives/textFieldClass',
      'react',
    ]);
    // Of the set itself only its types: the grid's correction reaches it through what `AskSetTileCorrections` is given.
    for (const from of ['@/lib/automation/project/groupEngine', '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface', '@/ui/automation/agentRun/creative/partner/askSetTypes', './groupEngineSetPort']) {
      expect(source.split('\n').find(line => line.endsWith(`from '${from}';`)), from).toMatch(/^import type /);
    }
    expect(source).not.toMatch(/\bimport\(/);
  });
});
