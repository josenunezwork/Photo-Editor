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
    refusal: null,
    first: list[0] ? { ...list[0], resultUrl: 'blob:first-result', shown: true } : null,
    cameBack: 0,
    failed: 0,
    notSent: list.length,
    spentMicros: null,
    stop: null,
    ...overrides,
  };
}

function mount(view: GroupEngineCardView) {
  const handlers = { onApprove: vi.fn(), onRelease: vi.fn(), onFirstShown: vi.fn(), onStop: vi.fn(), onNotNow: vi.fn(), onOpenFirst: vi.fn(),
    onOpenEngine: vi.fn() } satisfies Omit<GroupEngineCardProps, 'view'>;
  const mounted = render(<GroupEngineCard view={view} {...handlers} />);
  return { ...mounted, handlers };
}

const primaries = () => screen.queryAllByRole('button').filter(button => button.className === ASK_PRIMARY_CLASS);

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
    expect(screen.getByText('Up to $1.40.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try It' })).toBeTruthy();
    expect(screen.queryByText('You see the first one before the rest.')).toBeNull();
    expect(screen.queryByText(/for all/)).toBeNull();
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
    ['approve', {}, 'Try the same on these 12 photos?“remove the price sticker”+6Show NamesGoes to: openai.Photo previews up to 512 px on the longest edge may be sent to the model.The image service may receive the photos for editing.Up to $1.40 for all 12.You see the first one before the rest.Try It on 12Not Now'],
    ['approve, one photo', { members: members(1) }, 'Try the same on this photo?“remove the price sticker”Show NamesGoes to: openai.Photo previews up to 512 px on the longest edge may be sent to the model.The image service may receive the photos for editing.Up to $1.40.Try ItNot Now'],
    ['connect first', { recipients: null }, 'Try the same on these 12 photos?“remove the price sticker”+6Show NamesOpen the image engine to see who receives these and the most it can cost.Review in Image Engine…Not Now'],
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
    await user.click(screen.getByRole('button', { name: 'Stop Here' }));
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
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Try Showing It Again', 'Stop Here']);
    fireEvent.click(screen.getByRole('button', { name: 'Try Showing It Again' }));
    const again = screen.getByRole('img', { name: 'Dark mug' });
    expect(again.getAttribute('src')).toBe('blob:first-result');
    fireEvent.load(again);
    expect(handlers.onFirstShown.mock.calls).toEqual([['blob:first-result']]);
    expect(handlers.onRelease).not.toHaveBeenCalled();
  });

  it('a result with no picture yet says so and offers only Stop Here, even if a stale shown flag came with it', () => {
    const first = members(12)[0]!;
    const { handlers } = mount(makeView({ phase: 'first-shown', cameBack: 1, notSent: 11, first: { ...first, resultUrl: null, shown: true } }));
    expect(screen.getByRole('status').textContent).toBe('The first one is back: Dark mug. Its picture is not ready to show yet.');
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Stop Here']);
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

  it('ends by saying how many were made, what was spent, and opens the first', () => {
    const { handlers } = mount(makeView({ phase: 'done', cameBack: 12, notSent: 0, spentMicros: 840_000 }));
    expect(screen.getByRole('group', { name: 'Made by the image engine · 12. Open each to keep it. $0.84 spent.' })).toBeTruthy();
    const open = screen.getByRole('button', { name: 'Open the First' });
    expect(primaries()).toEqual([open]);
    fireEvent.click(open);
    expect(handlers.onOpenFirst).toHaveBeenCalledTimes(1);
    cleanup();
    mount(makeView({ phase: 'done', cameBack: 10, failed: 2, notSent: 0, spentMicros: null }));
    expect(screen.getByRole('group', { name: 'Made by the image engine · 10. Open each to keep it. 2 did not come back.' })).toBeTruthy();
    cleanup();
    mount(makeView({ phase: 'done', members: members(1), cameBack: 1, notSent: 0, spentMicros: 70_000 }));
    expect(screen.getByRole('group', { name: 'Made by the image engine · 1. Open it to keep it. $0.07 spent.' })).toBeTruthy();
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
      'react',
    ]);
    expect(source).toMatch(/import type \{[^}]+\} from '@\/lib\/automation\/project\/groupEngine'/);
    expect(source).not.toMatch(/\bimport\(/);
  });
});
