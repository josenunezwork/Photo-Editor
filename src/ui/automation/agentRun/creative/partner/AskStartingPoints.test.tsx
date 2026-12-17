import { createBlankDocument } from '@/model/Document';
import { askOnDeviceGraphV1 } from './askOnDevice';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASK_STARTER_RANKING_WAIT_MS, ASK_STARTER_TILE_CLASS, AskStarterTileFace, AskStartingPoints, askStarterAvailableInArea, askStarterPlainUrl, askSubjectStartersEligible, withAskStarterPlainUrl, type AskStarterTileRoom } from './AskStartingPoints';
import { ASK_COPY, ASK_ENGINE_STARTERS, ASK_MORE_MOODS, ASK_STARTERS, ASK_SUBJECT_STARTERS, type AskStarter } from './askCopy';
import { ASK_STARTING_POINTS_COPY } from './askStartingPointsCopy';
import { SUBJECT_BACKGROUND_REFUSAL_COPY } from '@/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy';
import { CREATIVE_ASSIGNMENT_STEPS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1, creativeAssignmentLookV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';

afterEach(cleanup);
const button = (starter: AskStarter) => <button key={starter.id} type="button">{starter.label}</button>;
const more = () => screen.getByRole('button', { name: ASK_STARTING_POINTS_COPY.moreStartingPoints });
const tileLabels = () => [...document.querySelectorAll('[data-ask-starter-tiles="recommended"] button')].map(element => element.textContent);

describe('Ask starting point groups', () => {
  it('starts with six photo looks and extends the same grid in place from a chevron row', () => {
    render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} />);
    expect(screen.getAllByRole('button')[0]!.textContent).toBe(ASK_STARTERS[0]!.label);
    expect(tileLabels()).toHaveLength(6);
    expect(document.querySelector('details')).toBeNull();
    expect(more().getAttribute('aria-expanded')).toBe('false');
    for (const starter of ASK_MORE_MOODS) expect(screen.queryByRole('button', { name: starter.label })).toBeNull();
    fireEvent.click(more());
    const toggle = screen.getByRole('button', { name: ASK_STARTING_POINTS_COPY.fewerStartingPoints });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-controls')).toBe(document.querySelector('[data-ask-starter-tiles="recommended"]')!.id);
    // The extra looks join the recommended grid itself; nothing opens below it.
    expect(tileLabels()).toHaveLength(ASK_STARTERS.length + ASK_MORE_MOODS.length);
    for (const starter of ASK_MORE_MOODS) expect(screen.getByRole('button', { name: starter.label })).toBeTruthy();
  });

  it('asks the planner table which operations fit a region and omits whole-photo and engine suggestions there', () => {
    const mounted = render(<AskStartingPoints area engineStarters={ASK_ENGINE_STARTERS} renderStarter={button} />);
    expect(screen.getByText(ASK_STARTING_POINTS_COPY.areaIntro)).toBeTruthy();
    if (screen.queryByRole('button', { name: ASK_STARTING_POINTS_COPY.moreStartingPoints })) fireEvent.click(more());
    for (const starter of [...ASK_STARTERS, ...ASK_MORE_MOODS]) {
      const kinds = starter.property
        ? CREATIVE_ASSIGNMENT_STEPS_V1[starter.property].steps.map(([kind]) => kind)
        : starter.look
          ? creativeAssignmentLookV1(starter.look)?.operations?.map(operation => operation.kind)
          : null;
      const expected = !!kinds?.length && kinds.every(kind =>
        (CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1 as readonly string[]).includes(kind));
      expect(askStarterAvailableInArea(starter), starter.id).toBe(expected);
      expect(screen.queryByRole('button', { name: starter.label, hidden: true }) !== null, starter.id).toBe(expected);
    }
    expect(screen.queryByRole('button', { name: ASK_ENGINE_STARTERS[0]!.label })).toBeNull();
    expect(askStarterAvailableInArea({ id: 'unknown', label: 'Unknown', text: 'unknown' })).toBe(false);
    mounted.rerender(<AskStartingPoints area={false} engineStarters={ASK_ENGINE_STARTERS} renderStarter={button} />);
    expect(screen.queryByText(ASK_STARTING_POINTS_COPY.areaIntro)).toBeNull();
    // The grid stays extended across the rerender.
    expect(document.querySelector('[data-ask-starters-more]')?.getAttribute('aria-expanded')).toBe('true');
    for (const starter of [...ASK_STARTERS, ...ASK_ENGINE_STARTERS]) expect(screen.getByRole('button', { name: starter.label })).toBeTruthy();
  });
});

it('offers Enhance for a measured regional correction, and hides unsupported or missing corrections', () => {
  const pixels = new Uint8Array(400).fill(45);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  const graph = askOnDeviceGraphV1('enhance', { documentId: 'photo', width: 10, height: 10 }, analysePhotoStatistics(pixels))!;
  const mounted = render(<AskStartingPoints area engineStarters={[]} renderStarter={button} measuredEnhance={graph} />);
  expect(screen.getByRole('button', { name: ASK_STARTERS[0]!.label })).toBeTruthy();
  const unsupported = { ...graph, operations: [{ kind: 'vignette' as const, vignettePermille: -100, instanceId: 'vignette', scope: { kind: 'whole-photo' as const } }] };
  mounted.rerender(<AskStartingPoints area engineStarters={[]} renderStarter={button} measuredEnhance={unsupported} />);
  expect(screen.queryByRole('button', { name: ASK_STARTERS[0]!.label })).toBeNull();
  mounted.rerender(<AskStartingPoints area engineStarters={[]} renderStarter={button} />);
  expect(screen.queryByRole('button', { name: ASK_STARTERS[0]!.label })).toBeNull();
});

it('offers the subject and background group from first paint only for an eligible whole photo, with no engine teaser', () => {
  const ranked = [...ASK_SUBJECT_STARTERS, ASK_STARTERS[0]!].map(starter => starter.text);
  // Before ranking arrives (or if it never arrives), background buttons are already present.
  const mounted = render(<AskStartingPoints area={false} subjectBackground engineStarters={[]} renderStarter={button} />);
  expect(screen.getByText(ASK_STARTING_POINTS_COPY.intro)).toBeTruthy();
  const group = screen.getByRole('group', { name: ASK_COPY.subjectBackground });
  expect([...group.querySelectorAll('button')].map(el => el.textContent)).toEqual(ASK_SUBJECT_STARTERS.map(s => s.label));
  expect(screen.queryByRole('group', { name: ASK_COPY.withEngine })).toBeNull();

  mounted.rerender(<AskStartingPoints area={false} subjectBackground engineStarters={[]} renderStarter={button} ranked={ranked} />);
  expect([...group.querySelectorAll('button')].map(el => el.textContent)).toEqual(ASK_SUBJECT_STARTERS.map(s => s.label));

  mounted.rerender(<AskStartingPoints area subjectBackground engineStarters={ASK_ENGINE_STARTERS} renderStarter={button} ranked={ranked} />);
  expect(screen.getByText(ASK_STARTING_POINTS_COPY.areaIntro)).toBeTruthy();
  expect(screen.queryByText(ASK_STARTING_POINTS_COPY.intro)).toBeNull();
  for (const starter of ASK_SUBJECT_STARTERS) expect(screen.queryByRole('button', { name: starter.label, hidden: true })).toBeNull();
  expect(screen.queryByRole('group', { name: ASK_COPY.subjectBackground })).toBeNull();
  expect(screen.queryByRole('group', { name: ASK_COPY.withEngine })).toBeNull();

  mounted.rerender(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} ranked={ranked} />);
  expect(screen.queryByRole('group', { name: ASK_COPY.subjectBackground })).toBeNull();
  for (const starter of ASK_SUBJECT_STARTERS) expect(screen.queryByRole('button', { name: starter.label, hidden: true })).toBeNull();
});

it('admits single-photo shapes at any resolution above three megapixels while rejecting unsupported stacks', () => {
  const photo = { ...createBlankDocument(1, 1), width: 2000, height: 1500 };
  expect(askSubjectStartersEligible(photo)).toBe(true);
  expect(askSubjectStartersEligible({ ...photo, height: 1501 })).toBe(true);
  expect(askSubjectStartersEligible({ ...photo, width: 4000, height: 3000 })).toBe(true);
  expect(askSubjectStartersEligible({ ...photo, width: 6000, height: 4000 })).toBe(true);
  expect(askSubjectStartersEligible({ ...photo, width: 8000, height: 6000 })).toBe(true);
  expect(askSubjectStartersEligible(null)).toBe(false);
  expect(askSubjectStartersEligible({ ...photo, width: 0 })).toBe(false);
  expect(askSubjectStartersEligible({ ...photo, layers: [] })).toBe(false);
  expect(askSubjectStartersEligible({ ...photo, layers: [...photo.layers, ...photo.layers] })).toBe(false);
  expect(askSubjectStartersEligible({ ...photo, layers: [{ ...photo.layers[0]!, type: 'group' }] })).toBe(false);
});

it('omits the invitation when returning starting points after a request', () => {
  render(<AskStartingPoints area={false} introduced={false} engineStarters={[]} renderStarter={button} />);
  expect(screen.queryByText(ASK_STARTING_POINTS_COPY.intro)).toBeNull();
  expect(screen.getByRole('button', { name: ASK_STARTERS[0]!.label })).toBeTruthy();
});

it('renders one three-column grid of photo tiles, extends it in place, and keeps text starters as chips', () => {
  const rooms = new Map<string, AskStarterTileRoom>();
  const tileButton = (starter: AskStarter, room: AskStarterTileRoom) => {
    rooms.set(starter.id, room);
    return <button key={starter.id} type="button" data-tile-room={room}>{starter.label}</button>;
  };
  const onMoreMoodsOpenChange = vi.fn();

  render(
    <AskStartingPoints
      area={false}
      subjectBackground
      engineStarters={ASK_ENGINE_STARTERS}
      onMoreMoodsOpenChange={onMoreMoodsOpenChange}
      renderStarter={button}
      renderTileStarter={tileButton}
    />,
  );

  const grid = document.querySelector('[data-ask-starter-tiles="recommended"]')!;
  // Three fluid columns fill the panel; two fixed 128 px columns left a dead strip beside them.
  expect(grid.className).toContain('grid-cols-3');
  expect(grid.childElementCount).toBe(6);
  // One of each kind leads, then the catalogue order fills the six.
  expect(tileLabels().slice(0, 3)).toEqual(['enhance', 'golden-hour', 'vignette'].map(id => ASK_STARTERS.find(starter => starter.id === id)!.label));
  expect(rooms.get('golden-hour')).toBe('featured');

  fireEvent.click(more());
  expect(onMoreMoodsOpenChange).toHaveBeenLastCalledWith(true);
  const extension = grid.querySelector('[data-ask-starter-tiles="more-moods"]')!;
  expect(extension.className).toBe('contents');
  for (const starter of ASK_MORE_MOODS) expect(rooms.get(starter.id)).toBe('featured');
  fireEvent.click(screen.getByRole('button', { name: ASK_STARTING_POINTS_COPY.fewerStartingPoints }));
  expect(onMoreMoodsOpenChange).toHaveBeenLastCalledWith(false);
  expect(grid.querySelector('[data-ask-starter-tiles="more-moods"]')).toBeNull();

  expect(screen.getByRole('group', { name: ASK_COPY.subjectBackground })).toBeTruthy();
  for (const starter of ASK_ENGINE_STARTERS) expect(screen.getByRole('button', { name: starter.label }).getAttribute('data-tile-room')).toBeNull();
  // Keyboard order: tiles, then subject chips, then engine starters, then the More row.
  const order = screen.getAllByRole('button').map(element => element.textContent);
  expect(order.indexOf(ASK_SUBJECT_STARTERS[0]!.label)).toBeGreaterThan(order.indexOf(tileLabels().at(-1)!));
  expect(order.at(-1)).toBe(ASK_STARTING_POINTS_COPY.moreStartingPoints);
});

it('shows the same six tiles in a short window, because two rows of three fit at 1280 x 720', () => {
  const matchMedia = vi.fn((query: string) => ({ matches: query.includes('max-height'), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('matchMedia', matchMedia);
  try {
    render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} />);
    expect(tileLabels()).toHaveLength(6);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('fills each tile edge to edge with the look and sizes it from its column', () => {
  render(<><AskStarterTileFace label="Golden hour" lookUrl="data:image/jpeg;base64,GOLDEN" /><button type="button" className={ASK_STARTER_TILE_CLASS}>x</button></>);
  const thumb = document.querySelector('[data-ask-starter-thumb="ready"]')!;
  expect(thumb.className).toContain('aspect-square');
  expect(thumb.className).toContain('w-full');
  expect(thumb.querySelector('img')!.className).toContain('object-cover');
  expect(screen.getByRole('button', { name: 'x' }).className).toContain('w-full');
  expect(screen.getByText('Golden hour').className).toContain('truncate');
});

it('leaves out looks that cannot preview, and on a blank canvas shows only the sentence and what Ask can do', () => {
  const looks = Object.fromEntries(ASK_STARTERS.map((starter, index) => [starter.text, index === 1 ? null : `data:${starter.id}`]));
  const mounted = render(<AskStartingPoints area={false} subjectBackground engineStarters={ASK_ENGINE_STARTERS} renderStarter={button} looks={looks} />);
  expect(tileLabels()).toHaveLength(6);
  expect(tileLabels()).not.toContain(ASK_STARTERS[1]!.label);

  const blank = Object.fromEntries(ASK_STARTERS.map(starter => [starter.text, null]));
  mounted.rerender(<AskStartingPoints area={false} subjectBackground engineStarters={ASK_ENGINE_STARTERS} renderStarter={button} looks={blank} />);
  const group = screen.getByRole('group', { name: ASK_COPY.starters });
  expect(group.getAttribute('data-ask-starters-blank')).toBe('true');
  expect(screen.getByText(ASK_STARTING_POINTS_COPY.blankIntro)).toBeTruthy();
  expect(screen.getByText(ASK_STARTING_POINTS_COPY.blankLine)).toBeTruthy();
  expect(screen.queryAllByRole('button')).toHaveLength(0);
});

it('uses the photo ranking for the visible tiles and puts only distinct alternatives behind More', () => {
  const order = [ASK_STARTERS[3]!, ASK_STARTERS[5]!, ASK_STARTERS[8]!, ASK_STARTERS[4]!];
  render(<AskStartingPoints area={false} subjectBackground engineStarters={[]} renderStarter={button}
    renderTileStarter={button} ranked={order.map(starter => starter.text)} />);
  expect(tileLabels()).toEqual(order.map(starter => starter.label));
  fireEvent.click(more());
  const alternatives = document.querySelector('[data-ask-starter-tiles="more-moods"]')!;
  expect([...alternatives.querySelectorAll('button')].map(element => element.textContent)).toEqual(ASK_MORE_MOODS.map(starter => starter.label));
  expect(screen.queryByRole('button', { name: ASK_STARTERS[0]!.label, hidden: true })).toBeNull();
  expect(screen.getByRole('group', { name: ASK_COPY.subjectBackground })).toBeTruthy();
});

it('keeps background starters in their own fixed group without reordering the leading whole-photo row', () => {
  const order = [
    ASK_SUBJECT_STARTERS[0]!,
    ASK_SUBJECT_STARTERS[1]!,
    ASK_STARTERS[0]!,
    ASK_STARTERS[4]!,
    ASK_STARTERS[8]!,
    ASK_SUBJECT_STARTERS[2]!,
  ];
  const mounted = render(
    <AskStartingPoints
      area={false}
      subjectBackground
      engineStarters={[]}
      renderStarter={button}
      renderTileStarter={button}
      ranked={order.map(starter => starter.text)}
    />,
  );
  const row = document.querySelector('[data-ask-starter-tiles="recommended"]')!;
  expect([...row.querySelectorAll('button')].map(element => element.textContent)).toEqual([
    ASK_STARTERS[0]!.label,
    ASK_STARTERS[4]!.label,
    ASK_STARTERS[8]!.label,
  ]);
  const backgroundGroup = screen.getByRole('group', { name: ASK_COPY.subjectBackground });
  expect([...backgroundGroup.querySelectorAll('button')].map(element => element.textContent)).toEqual(
    ASK_SUBJECT_STARTERS.map(starter => starter.label),
  );

  // Late arrival of subjectStatus="ready" never reorders either row.
  mounted.rerender(
    <AskStartingPoints
      area={false}
      subjectBackground
      subjectStatus="ready"
      engineStarters={[]}
      renderStarter={button}
      renderTileStarter={button}
      ranked={order.map(starter => starter.text)}
    />,
  );
  expect([...row.querySelectorAll('button')].map(element => element.textContent)).toEqual([
    ASK_STARTERS[0]!.label,
    ASK_STARTERS[4]!.label,
    ASK_STARTERS[8]!.label,
  ]);
  expect([...backgroundGroup.querySelectorAll('button')].map(element => element.textContent)).toEqual(
    ASK_SUBJECT_STARTERS.map(starter => starter.label),
  );
});

it('marks background buttons aria-disabled and explains on hover or focus when no separable subject is found', () => {
  render(
    <AskStartingPoints
      area={false}
      subjectBackground
      subjectStatus="no-subject"
      engineStarters={[]}
      renderStarter={button}
    />,
  );
  const backgroundGroup = screen.getByRole('group', { name: ASK_COPY.subjectBackground });
  const buttons = [...backgroundGroup.querySelectorAll('button')];
  expect(buttons.map(element => element.textContent)).toEqual(ASK_SUBJECT_STARTERS.map(starter => starter.label));
  for (const btn of buttons) {
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.hasAttribute('disabled')).toBe(false);
    expect(btn.getAttribute('aria-describedby')).toBeTruthy();
  }
  const reason = document.querySelector('[data-ask-subject-reason="true"]')!;
  expect(reason.textContent).toBe(SUBJECT_BACKGROUND_REFUSAL_COPY['no-subject']);
  expect(reason.className).toContain('sr-only');

  fireEvent.focus(buttons[0]!);
  expect(reason.className).not.toContain('sr-only');
  fireEvent.blur(buttons[0]!);
  expect(reason.className).toContain('sr-only');

  fireEvent.pointerEnter(buttons[1]!);
  expect(reason.className).not.toContain('sr-only');
  fireEvent.pointerLeave(buttons[1]!);
  expect(reason.className).toContain('sr-only');
});

describe('one order, the photo first, looks developed in', () => {
  const tile = (starter: AskStarter) => <button key={starter.id} type="button" data-ask-starter-tile="featured">
    <AskStarterTileFace label={starter.label} lookUrl={null} /></button>;
  const lookTile = (looks: Readonly<Record<string, string | null>>) => (starter: AskStarter) =>
    <button key={starter.id} type="button" data-ask-starter-tile="featured"><AskStarterTileFace label={starter.label} lookUrl={looks[starter.text] ?? null} /></button>;
  const placeholders = () => document.querySelectorAll('[data-ask-starter-placeholder]');

  it('carries the plain photo on the looks record without changing its keys', () => {
    const looks = withAskStarterPlainUrl({ grain: null }, 'data:plain');
    expect(askStarterPlainUrl(looks)).toBe('data:plain');
    expect(Object.keys(looks)).toEqual(['grain']);
    expect({ ...looks }).toEqual({ grain: null });
    expect(askStarterPlainUrl({ ...looks })).toBeNull();
    expect(askStarterPlainUrl(undefined)).toBeNull();
  });

  it('shows the photo in unlabelled tiles until the ranking is known, then labels them once and keeps that order', () => {
    const pending = withAskStarterPlainUrl({}, 'data:plain');
    const mounted = render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} renderTileStarter={tile} looks={pending} />);
    expect(placeholders()).toHaveLength(6);
    expect(tileLabels()).toEqual([]);
    expect(document.querySelector('[data-ask-starter-tiles="recommended"]')?.getAttribute('aria-busy')).toBe('true');
    for (const image of document.querySelectorAll('[data-ask-starter-placeholder] img')) expect(image.getAttribute('src')).toBe('data:plain');
    expect(document.querySelector('.animate-pulse')).toBeNull();

    const first = ['golden hour', 'Make it brighter', 'vignette', 'noir', 'grain', 'enhance', 'glow'];
    const ready = withAskStarterPlainUrl(Object.fromEntries(first.map(text => [text, `data:${text}`])), 'data:plain');
    mounted.rerender(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} renderTileStarter={lookTile(ready)} looks={ready} ranked={first} />);
    expect(placeholders()).toHaveLength(0);
    const labels = tileLabels();
    expect(labels).toEqual(['Golden hour', 'Brighter', 'Vignette', 'Noir', 'Grain', 'Enhance']);
    // Plain photo under the look, look first so it stacks above.
    const thumb = document.querySelector('[data-ask-starter-thumb="ready"]')!;
    expect([...thumb.querySelectorAll('img')].map(image => image.getAttribute('src'))).toEqual(['data:golden hour', 'data:plain']);

    // A later ranking (More starting points) adds after the labels already shown; nothing moves.
    const reranked = ['enhance', 'vintage', 'grain', 'golden hour', 'Make it brighter', 'vignette', 'noir', 'glow'];
    const more = withAskStarterPlainUrl(Object.fromEntries(reranked.map(text => [text, `data:${text}`])), 'data:plain');
    mounted.rerender(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} renderTileStarter={lookTile(more)} looks={more} ranked={reranked} />);
    expect(tileLabels()).toEqual(labels);
  });

  it('keeps the labelled tiles mounted when the same photo is edited and its looks render again', () => {
    const ranked = ASK_STARTERS.slice(0, 6).map(starter => starter.text).reverse();
    const ready = withAskStarterPlainUrl(Object.fromEntries(ranked.map(text => [text, `data:${text}`])), 'data:plain');
    const mounted = render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} renderTileStarter={lookTile(ready)} looks={ready} ranked={ranked} />);
    const before = [...document.querySelectorAll('[data-ask-starter-tile="featured"]')];
    const labels = tileLabels();
    // The host's fresh batch after an edit: no looks yet, the previous ranking carried over.
    const edited = withAskStarterPlainUrl({}, 'data:plain');
    mounted.rerender(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} renderTileStarter={lookTile(edited)} looks={edited} ranked={ranked} />);
    expect(placeholders()).toHaveLength(0);
    expect(tileLabels()).toEqual(labels);
    expect([...document.querySelectorAll('[data-ask-starter-tile="featured"]')]).toEqual(before);
  });

  it('labels the tiles in catalogue order if no ranking arrives in time', () => {
    vi.useFakeTimers();
    try {
      const pending = withAskStarterPlainUrl({}, 'data:plain');
      render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} renderTileStarter={tile} looks={pending} />);
      expect(placeholders()).toHaveLength(6);
      act(() => { vi.advanceTimersByTime(ASK_STARTER_RANKING_WAIT_MS); });
      expect(placeholders()).toHaveLength(0);
      expect(tileLabels()).toHaveLength(6);
    } finally { vi.useRealTimers(); }
  });

  it('gives every look tile the shared description and wipes each look in, one after another', () => {
    const animate = vi.fn();
    const original = (HTMLElement.prototype as { animate?: unknown }).animate;
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, writable: true, value: animate });
    try {
      const pending = withAskStarterPlainUrl({}, 'data:plain');
      const mounted = render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} renderTileStarter={tile} looks={pending} />);
      const ranked = ASK_STARTERS.slice(0, 6).map(starter => starter.text);
      const ready = withAskStarterPlainUrl(Object.fromEntries(ranked.map(text => [text, `data:${text}`])), 'data:plain');
      mounted.rerender(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} renderTileStarter={lookTile(ready)} looks={ready} ranked={ranked} />);
      const wipes = animate.mock.calls.filter(call => 'clipPath' in (call[0] as Keyframe[])[0]!);
      expect(wipes).toHaveLength(6);
      expect(wipes.map(call => (call[1] as KeyframeAnimationOptions).delay)).toEqual([0, 60, 120, 180, 240, 300]);
      expect(wipes[0]![0]).toEqual([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)' }]);
      // Each arriving thumbnail also fades in and rises 4 px, 40 ms apart.
      const rises = animate.mock.calls.filter(call => 'transform' in (call[0] as Keyframe[])[0]!);
      expect(rises.map(call => (call[1] as KeyframeAnimationOptions).delay)).toEqual([0, 40, 80, 120, 160, 200]);
      expect(rises[0]![0]).toEqual([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }]);
      const description = screen.getByText(ASK_STARTING_POINTS_COPY.tileDescription);
      for (const element of document.querySelectorAll('[data-ask-starter-tile="featured"]')) {
        expect(element.getAttribute('aria-describedby')).toBe(description.id);
      }
      // The caption is only promised by a host that really previews on hover.
      expect(document.querySelector('[data-ask-starter-caption]')).toBeNull();
      // Back on the same looks later (no rendering phase seen by a fresh grid): no wipe replays.
      mounted.unmount();
      animate.mockClear();
      render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} renderTileStarter={lookTile(ready)} looks={ready} ranked={ranked} />);
      expect(animate).not.toHaveBeenCalled();
    } finally {
      if (original === undefined) delete (HTMLElement.prototype as { animate?: unknown }).animate;
      else Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, writable: true, value: original });
    }
  });
});

it('captions a look tile only when the host says hovering it previews the look', () => {
  const caption = () => document.querySelector('[data-ask-starter-caption]');
  const mounted = render(<AskStarterTileFace label="Noir" lookUrl="data:noir" previews />);
  expect(caption()?.getAttribute('data-ask-starter-caption')).toBe(ASK_STARTING_POINTS_COPY.tilePreviewCaption);
  expect(caption()?.className).toContain('truncate');
  mounted.rerender(<AskStarterTileFace label="Noir" lookUrl="data:noir" />);
  expect(caption()).toBeNull();
  mounted.rerender(<AskStarterTileFace label="Noir" lookUrl={null} previews />);
  expect(caption()).toBeNull();
});

describe('living previews', () => {
  const lookTile = (looks: Readonly<Record<string, string | null>>) => (starter: AskStarter) =>
    <button key={starter.id} type="button" data-ask-starter-tile="featured"><AskStarterTileFace label={starter.label} lookUrl={looks[starter.text] ?? null} /></button>;
  const ranked = ASK_STARTERS.slice(0, 6).map(starter => starter.text);
  const ready = () => withAskStarterPlainUrl(Object.fromEntries(ranked.map(text => [text, `data:${text}`])), 'data:plain');
  const setup = (looks = ready()) => render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} renderTileStarter={lookTile(looks)} looks={looks} ranked={ranked} />);

  it('lifts a hovered thumbnail and slides its label up over a scrim, still under reduced motion', () => {
    setup();
    const thumb = document.querySelector('[data-ask-starter-thumb="ready"]')!;
    expect(thumb.className).toContain('motion-safe:group-hover:-translate-y-0.5');
    expect(thumb.className).toContain('group-hover:shadow-lg');
    const scrim = thumb.querySelector('[data-ask-starter-scrim]')!;
    expect(scrim.getAttribute('data-ask-starter-scrim')).toBe(ASK_STARTERS[0]!.label);
    expect(scrim.className).toContain('motion-safe:translate-y-1');
    expect(scrim.className).toContain('group-hover:opacity-100');
    // The tile's text stays its label alone.
    expect(screen.getAllByRole('button', { name: ASK_STARTERS[0]!.label })).toHaveLength(1);
  });

  it('rings the chosen tile and gives it a spark badge', () => {
    setup();
    expect(document.querySelector('[data-ask-starter-chosen]')).toBeNull();
    const tiles = [...document.querySelectorAll<HTMLButtonElement>('[data-ask-starter-tile]')];
    fireEvent.click(tiles[2]!);
    const chosen = document.querySelectorAll('[data-ask-starter-chosen="true"]');
    expect(chosen).toHaveLength(1);
    expect(tiles[2]!.contains(chosen[0]!)).toBe(true);
    expect(chosen[0]!.className).toContain('var(--ask)');
    expect(chosen[0]!.querySelector('[data-ask-starter-badge]')!.querySelector('svg')).not.toBeNull();
    fireEvent.click(tiles[4]!);
    expect(document.querySelectorAll('[data-ask-starter-badge]')).toHaveLength(1);
    expect(tiles[4]!.querySelector('[data-ask-starter-badge]')).not.toBeNull();
  });

  it('shimmers the placeholders with a looping sheen, and holds them still under reduced motion', () => {
    const pending = withAskStarterPlainUrl({}, 'data:plain');
    const mounted = render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} looks={pending} />);
    const sweeps = [...document.querySelectorAll('[data-ask-starter-sheen] animate')];
    expect(sweeps).toHaveLength(6);
    expect(sweeps[0]!.getAttribute('repeatCount')).toBe('indefinite');
    // Each tile starts later than the last, so the grid ripples.
    expect(new Set(sweeps.map(sweep => sweep.getAttribute('begin'))).size).toBe(6);
    expect(document.querySelectorAll('[data-ask-starter-skeleton]')).toHaveLength(6);
    expect(document.querySelector('[data-ask-starter-placeholder] img')!.className).toContain('saturate-[0.7]');
    mounted.unmount();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query }));
    try {
      render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} looks={pending} />);
      expect(document.querySelectorAll('[data-ask-starter-sheen]')).toHaveLength(6);
      expect(document.querySelector('[data-ask-starter-sheen] animate')).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it('does no entrance motion at all under reduced motion', () => {
    const animate = vi.fn();
    const original = (HTMLElement.prototype as { animate?: unknown }).animate;
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, writable: true, value: animate });
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query }));
    try {
      const pending = withAskStarterPlainUrl({}, 'data:plain');
      const mounted = render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} renderTileStarter={lookTile(pending)} looks={pending} />);
      const looks = ready();
      mounted.rerender(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} renderTileStarter={lookTile(looks)} looks={looks} ranked={ranked} />);
      fireEvent.click(document.querySelector('[data-ask-starter-tile]')!);
      expect(animate).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      if (original === undefined) delete (HTMLElement.prototype as { animate?: unknown }).animate;
      else Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, writable: true, value: original });
    }
  });
});
