import { createBlankDocument } from '@/model/Document';
import { askOnDeviceGraphV1 } from './askOnDevice';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskStartingPoints, askStarterAvailableInArea, askSubjectStartersEligible, type AskStarterTileRoom } from './AskStartingPoints';
import { ASK_COPY, ASK_ENGINE_STARTERS, ASK_MORE_MOODS, ASK_STARTERS, ASK_SUBJECT_STARTERS, type AskStarter } from './askCopy';
import { SUBJECT_BACKGROUND_REFUSAL_COPY } from '@/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy';
import { CREATIVE_ASSIGNMENT_STEPS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1, creativeAssignmentLookV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';

afterEach(cleanup);
const button = (starter: AskStarter) => <button key={starter.id} type="button">{starter.label}</button>;

describe('Ask starting point groups', () => {
  it('starts with three photo looks and reveals the alternatives only by disclosure', () => {
    render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} />);
    expect(screen.getAllByRole('button')[0]!.textContent).toBe(ASK_STARTERS[0]!.label);
    expect(document.querySelector('[data-ask-starter-tiles="recommended"]')?.childElementCount).toBe(3);
    const disclosure = screen.getByText(ASK_COPY.moreMoods).closest('details')!;
    expect(disclosure.open).toBe(false);
    fireEvent.click(screen.getByText(ASK_COPY.moreMoods));
    expect(disclosure.open).toBe(true);
    for (const starter of ASK_MORE_MOODS) expect(screen.getByRole('button', { name: starter.label })).toBeTruthy();
  });

  it('asks the planner table which operations fit a region and omits whole-photo and engine suggestions there', () => {
    const mounted = render(<AskStartingPoints area engineStarters={ASK_ENGINE_STARTERS} renderStarter={button} />);
    expect(screen.getByText(ASK_COPY.areaStarters)).toBeTruthy();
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
    expect(screen.queryByText(ASK_COPY.areaStarters)).toBeNull();
    fireEvent.click(screen.getByText(ASK_COPY.moreMoods));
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
  expect(screen.getByText(ASK_COPY.firstScreen)).toBeTruthy();
  const group = screen.getByRole('group', { name: ASK_COPY.subjectBackground });
  expect([...group.querySelectorAll('button')].map(el => el.textContent)).toEqual(ASK_SUBJECT_STARTERS.map(s => s.label));
  expect(screen.queryByRole('group', { name: ASK_COPY.withEngine })).toBeNull();

  mounted.rerender(<AskStartingPoints area={false} subjectBackground engineStarters={[]} renderStarter={button} ranked={ranked} />);
  expect([...group.querySelectorAll('button')].map(el => el.textContent)).toEqual(ASK_SUBJECT_STARTERS.map(s => s.label));

  mounted.rerender(<AskStartingPoints area subjectBackground engineStarters={ASK_ENGINE_STARTERS} renderStarter={button} ranked={ranked} />);
  expect(screen.getByText(ASK_COPY.areaStarters)).toBeTruthy();
  expect(screen.queryByText(ASK_COPY.firstScreen)).toBeNull();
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
  expect(screen.queryByText(ASK_COPY.firstScreen)).toBeNull();
  expect(screen.getByRole('button', { name: ASK_STARTERS[0]!.label })).toBeTruthy();
});

it('renders one three-column photo row with alternatives and engine actions as text choices', () => {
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

  expect(document.querySelector('[data-ask-starter-tiles="recommended"]')?.className).toContain('grid-cols-3');
  expect(document.querySelector('[data-ask-starter-tiles="recommended"]')?.childElementCount).toBe(3);
  expect(rooms.get('golden-hour')).toBe('featured');
  expect(rooms.get('enhance')).toBe('featured');
  expect(rooms.get('vignette')).toBe('featured');

  const disclosure = screen.getByText(ASK_COPY.moreMoods).closest('details')!;
  disclosure.open = true;
  fireEvent(disclosure, new Event('toggle'));
  expect(onMoreMoodsOpenChange).toHaveBeenLastCalledWith(true);
  expect(document.querySelector('[data-ask-starter-tiles="more-moods"]')?.className).toContain('grid-cols-3');
  for (const starter of ASK_MORE_MOODS) {
    expect(rooms.get(starter.id)).toBe('featured');
  }

  expect(screen.getByRole('group', { name: ASK_COPY.subjectBackground })).toBeTruthy();
  for (const starter of ASK_ENGINE_STARTERS) expect(screen.getByRole('button', { name: starter.label }).getAttribute('data-tile-room')).toBeNull();
  expect(screen.getByRole('group', { name: ASK_COPY.withEngine }).className).not.toContain('border-t');


});


it('uses the photo ranking for the visible row and puts only distinct alternatives in the disclosure', () => {
  const order = [ASK_STARTERS[3]!, ASK_STARTERS[5]!, ASK_STARTERS[8]!, ASK_STARTERS[4]!];
  render(<AskStartingPoints area={false} subjectBackground engineStarters={[]} renderStarter={button}
    renderTileStarter={button} ranked={order.map(starter => starter.text)} />);
  const row = document.querySelector('[data-ask-starter-tiles="recommended"]')!;
  expect([...row.querySelectorAll('button')].map(element => element.textContent)).toEqual(order.slice(0, 3).map(starter => starter.label));
  const alternatives = document.querySelector('[data-ask-starter-tiles="more-moods"]')!;
  expect(alternatives.querySelector('button')?.textContent).toBe(order[3]!.label);
  expect(alternatives.textContent).not.toContain(order[0]!.label);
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
