// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GroupApprovalRefusal, GroupApprovalVoid, GroupEngineCardView, GroupRunPhase } from '@/lib/automation/project/groupEngine';
import { ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
import { GroupEngineCard, type GroupEngineCardProps } from './GroupEngineCard';

afterEach(cleanup);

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

function mount(view: GroupEngineCardView, extra: Partial<Omit<GroupEngineCardProps, 'view'>> = {}) {
  const handlers = { onApprove: vi.fn(), onRelease: vi.fn(), onFirstShown: vi.fn(), onStop: vi.fn(), onNotNow: vi.fn(), onOpenFirst: vi.fn(),
    onOpenEngine: vi.fn() } satisfies Omit<GroupEngineCardProps, 'view' | 'hideSpent'>;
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
  it.each(PHASES)('shows no stand-in line in the %s phase for a real engine, by default or when false', phase => {
    mount(makeView({ phase, cameBack: 1, notSent: 3 }));
    cleanup();
    mount(makeView({ phase, cameBack: 1, notSent: 3 }), { standIn: false });
    expect(document.querySelector('[data-group-engine-stand-in]')).toBeNull();
    expect(document.body.textContent).not.toContain('Stand-in');
  });
});

describe('GroupEngineCard: the offer', () => {
  it('names the photos, who receives them, what is sent, the most it can cost and the first-before-the-rest promise', () => {
    const { handlers } = mount(makeView());
    const card = screen.getByRole('group', { name: 'Try the same on these 12 photos?' });
    expect(within(card).getByRole('heading', { name: 'Try the same on these 12 photos?' })).toBeTruthy();
    expect(within(card).getByText('“remove the price sticker”')).toBeTruthy();
    expect(within(card).getByText('Goes to: openai.')).toBeTruthy();
    expect(within(card).getByText('Up to $1.40 for all 12.')).toBeTruthy();
    expect(within(card).getByText('You see the first one before the rest.')).toBeTruthy();
    const approve = within(card).getByRole('button', { name: 'Try It on 12' });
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

  it('shows no count of hidden photos when all fit', () => {
    mount(makeView({ members: members(6) }));
    expect(screen.getAllByRole('img')).toHaveLength(6);
    expect(screen.queryByText(/^\+/)).toBeNull();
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

  it('uses the singular for one photo and makes no promise about a first one', () => {
    mount(makeView({ members: members(1) }));
    expect(screen.getByRole('group', { name: 'Try the same on this photo?' })).toBeTruthy();
    expect(screen.getByText('Up to $1.40 for the whole run (your spending limit).')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try It' })).toBeTruthy();
    expect(screen.queryByText('You see the first one before the rest.')).toBeNull();
    expect(screen.queryByText(/for all/)).toBeNull();
    expect(screen.queryByText(/per photo/i)).toBeNull();
  });

  it('says what is left of the limit when the one-photo ceiling is below the limit, and stays neutral if the limit is unknown', () => {
    mount(makeView({ members: members(1), mostMicros: 400_000, limitMicros: 1_400_000 }));
    expect(screen.getByText('Up to $0.40 for the whole run (what is left of the limit).')).toBeTruthy();
    expect(screen.queryByText(/your spending limit/i)).toBeNull();
    expect(screen.queryByText(/per photo/i)).toBeNull();
    cleanup();
    mount(makeView({ members: members(1), mostMicros: 400_000, limitMicros: undefined }));
    expect(screen.getByText('Up to $0.40 for the whole run.')).toBeTruthy();
    expect(screen.queryByText(/your spending limit/i)).toBeNull();
    expect(screen.queryByText(/what is left/i)).toBeNull();
  });

  it.each<[string, Partial<GroupEngineCardView>]>([
    ['no recipients', { recipients: null }],
    ['blank recipients', { recipients: '  ' }],
    ['no limit', { mostMicros: null }],
    ['nothing left of the limit', { mostMicros: 0 }],
    ['refusal no-recipient', { refusal: 'no-recipient' }],
    ['refusal no-limit', { refusal: 'no-limit' }],
    ['refusal no-consent-key', { refusal: 'no-consent-key' }],
  ])('offers no approval with %s: the sentence says why and the engine button opens the engine', (_, overrides) => {
    const { handlers } = mount(makeView(overrides));
    expect(screen.getByText('Open the image engine to see who receives these and the most it can cost.')).toBeTruthy();
    expect(primaries()).toEqual([]);
    expect(screen.queryByRole('button', { name: /^Try It/ })).toBeNull();
    expect(screen.queryByText(/^Goes to:/)).toBeNull();
    expect(screen.queryByText(/^Up to/)).toBeNull();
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

describe('GroupEngineCard: the words are fixed', () => {
  // Pinned from the card before any mark or motion was added: this card is the approval to send photos and spend
  // money, so finish work around it must leave every word where it was.
  it.each<[string, Partial<GroupEngineCardView>, string]>([
    ['approve', {}, 'Try the same on these 12 photos?“remove the price sticker”+6Show NamesGoes to: openai.The model may get your words, photo sizes, the names, places and colours of things in each photo, and previews and close-ups of it.The image service may receive the photos or crops of them, sometimes with an outline of where to edit, and a written instruction based on your words. To remove something, the instruction can name it and up to three things near it.Up to $1.40 for all 12.You see the first one before the rest.Try It on 12Not Now'],
    ['approve, one photo', { members: members(1) }, 'Try the same on this photo?“remove the price sticker”Show NamesGoes to: openai.The model may get your words, photo sizes, the names, places and colours of things in each photo, and previews and close-ups of it.The image service may receive the photos or crops of them, sometimes with an outline of where to edit, and a written instruction based on your words. To remove something, the instruction can name it and up to three things near it.Up to $1.40 for the whole run (your spending limit).Try ItNot Now'],
    ['approve, one photo below limit', { members: members(1), mostMicros: 400_000, limitMicros: 1_400_000 }, 'Try the same on this photo?“remove the price sticker”Show NamesGoes to: openai.The model may get your words, photo sizes, the names, places and colours of things in each photo, and previews and close-ups of it.The image service may receive the photos or crops of them, sometimes with an outline of where to edit, and a written instruction based on your words. To remove something, the instruction can name it and up to three things near it.Up to $0.40 for the whole run (what is left of the limit).Try ItNot Now'],
    ['connect first', { recipients: null }, 'Try the same on these 12 photos?“remove the price sticker”+6Show NamesOpen the image engine to see who receives these and the most it can cost.Review and Send…Not Now'],
    ['too many', { refusal: 'too-many-members' }, 'Try the same on these 12 photos?“remove the price sticker”+6Show NamesMore than 256 photos. Leave some out first.Not Now'],
    ['cannot send', { refusal: 'no-words' }, 'Try the same on these 12 photos?“remove the price sticker”+6Show NamesThese photos can’t be sent together as they are. Nothing was sent.Not Now'],
  ])('the offer card reads the same, byte for byte: %s', (_, overrides, text) => {
    mount(makeView(overrides));
    expect(screen.getByRole('group').textContent).toBe(text);
  });
});

describe('GroupEngineCard: the first one, then the rest', () => {
  it('says which photo is being worked on, and Stop is the person’s stop', () => {
    const { handlers } = mount(makeView({ phase: 'first-sending', notSent: 11 }));
    expect(screen.getByRole('group', { name: 'Working on the first one: Dark mug.' })).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(handlers.onStop.mock.calls).toEqual([['person']]);
  });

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

  it('a result with no picture yet says so and offers only Stop the Rest, even if a stale shown flag came with it', () => {
    const first = members(12)[0]!;
    const { handlers } = mount(makeView({ phase: 'first-shown', cameBack: 1, notSent: 11, first: { ...first, resultUrl: null, shown: true } }));
    expect(screen.getByRole('status').textContent).toBe('The first one is back: Dark mug. Its picture is not ready to show yet.');
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Stop the Rest']);
    expect(handlers.onRelease).not.toHaveBeenCalled();
  });

  it('uses the singular when one other photo is left', () => {
    mount(makeView({ phase: 'first-shown', members: members(2), cameBack: 1, notSent: 1 }));
    expect(screen.getByText('The other one has not been sent.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send the Other One' })).toBeTruthy();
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
    const handlers = { onApprove: vi.fn(), onRelease: vi.fn(), onFirstShown: vi.fn(), onStop: vi.fn(), onNotNow: vi.fn(), onOpenFirst: vi.fn(), onOpenEngine: vi.fn() };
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

  it.each<[GroupApprovalVoid, string]>([
    ['members-changed', 'the photos'],
    ['recipients-changed', 'who receives them'],
    ['sent-changed', 'what is sent'],
    ['limit-changed', 'the spending limit'],
    ['connection-changed', 'the image engine connection'],
    ['words-changed', 'the request'],
    ['run-changed', 'the run'],
  ])('names what changed after the yes: %s', (why, what) => {
    mount(makeView({ phase: 'stopped', stop: { cause: 'approval-void', why }, notSent: 9 }));
    expect(screen.getByRole('group', { name: `Stopped: ${what} changed after you said yes. Nothing more was sent.` })).toBeTruthy();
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

  it.each(PHASES)('leaves the fill, the rule and the inset to the strip it is seated in: %s', (phase, overrides) => {
    mount(makeView({ phase, ...overrides }));
    const classes = cardElement().className.split(' ');
    // A second frame inside the strip's own showed as a doubled margin and two rules; full width lets the sentences wrap.
    expect(classes).toEqual(expect.arrayContaining(['w-full', 'min-w-0']));
    expect(classes.filter(name => /^(bg-|border|p[xy]?-|shrink-0$)/.test(name))).toEqual([]);
  });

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

  it('the first picture has its box before its pixels', () => {
    mount(makeView({ phase: 'first-shown', cameBack: 1, notSent: 11, first: { ...first, resultUrl: 'blob:first-result', shown: false } }));
    expect(screen.getByRole('img', { name: 'Dark mug' }).className.split(' '))
      .toEqual(expect.arrayContaining(['mo-reveal', 'aspect-square', 'w-60', 'max-w-full', 'object-contain', 'bg-input']));
  });

  it('counts hold still: tabular figures on every sentence that counts', () => {
    mount(makeView());
    expect(screen.getByText('Up to $1.40 for all 12.').className.split(' ')).toContain('numeric');
    for (const [phase, overrides] of PHASES.slice(3)) {
      cleanup();
      mount(makeView({ phase, ...overrides }));
      expect(screen.getByRole('status').closest('.numeric')).not.toBeNull();
    }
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

  it('a stopped run reads as one statement of up to three lines', () => {
    mount(makeView({ phase: 'stopped', stop: { cause: 'not-right' }, cameBack: 3, notSent: 9, spentMicros: 210_000 }));
    const statement = screen.getByRole('status').parentElement!;
    expect(statement.className.split(' ')).toEqual(expect.arrayContaining(['grid', 'gap-0.5']));
    expect([...statement.children].map(line => line.textContent)).toEqual(['Stopped. 9 photos were not sent.', '3 came back. Open each to keep it.', '$0.21 spent.']);
    expect(within(statement).queryByRole('button')).toBeNull();
    cleanup();
    mount(makeView({ phase: 'stopped', stop: { cause: 'first-failed' }, cameBack: 0, notSent: 11 }));
    expect(screen.getByRole('status').parentElement!.children).toHaveLength(1);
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
    screen.getByRole('button', { name: 'Try It on 12' }).focus();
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
      '@/lib/automation/project/groupEngine',
      '@/ui/automation/agentRun/creative/partner/askCopy',
      '@/ui/automation/agentRun/generalImage/generalImageMoney',
      '@/ui/primitives/energy',
      '@/ui/primitives/energyEdge',
      'react',
    ]);
    expect(source).toMatch(/import type \{[^}]+\} from '@\/lib\/automation\/project\/groupEngine'/);
    expect(source).not.toMatch(/\bimport\(/);
  });
});
