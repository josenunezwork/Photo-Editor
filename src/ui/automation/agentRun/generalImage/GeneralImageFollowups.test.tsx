// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { GeneralImageFollowupFailureCause, GeneralImageFollowups as Followups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { GENERAL_IMAGE_FOLLOWUP_COPY as COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { ASK_IMAGE_ROUTE_BLOCKED_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GeneralImageFollowups } from './GeneralImageFollowups';
import { GENERAL_IMAGE_FOLLOWUP_CAUSE_COPY as CAUSE_COPY, generalImageFollowupCauseLine } from './generalImageFollowupCauseCopy';

afterEach(cleanup);
it.each([COPY.kept, COPY.closed])('after Undo, retires only the historical kept notice (%s)', notice => {
  const session: Followups = { snapshot: () => ({ count: 1, selected: 1, strength: 1, busy: false, notice, goal: 'Make it warmer', remainingModelCostMicros: 700_000, remainingImageCostMicros: 300_000, imageRouteAvailable: true }), preview: () => null, pixels: () => null, send: vi.fn(async () => {}), select: vi.fn(), strength: vi.fn(), discard: vi.fn() };
  const rendered = render(<GeneralImageFollowups session={session} />);
  expect(screen.getByText(notice)).toBeTruthy();
  expect(screen.getByText(COPY.cost('$0.70', '$0.30'))).toBeTruthy();
  rendered.rerender(<GeneralImageFollowups session={session} keptUndone />);
  if (notice === COPY.kept) expect(screen.queryByText(COPY.kept)).toBeNull();
  else expect(screen.getByText(COPY.closed)).toBeTruthy();
});

it.each([
  ['Remove the hanging paper tag and loop from the red shoes', COPY.removal],
  ['Add shafts of soft morning sunlight from the upper left through the forest fog', COPY.lighting],
  ['Replace the background with a sunlit kitchen; preserve the bottle and lettering', COPY.background],
  ['Make the red shoes look polished', COPY.detail],
])('suggests a refinement of the edit for %s', (goal, suggestion) => {
  const send = vi.fn(async () => {});
  const session: Followups = { snapshot: () => ({ count: 1, selected: 1, strength: 1, busy: false, notice: null, goal, remainingModelCostMicros: 700_000, remainingImageCostMicros: 300_000, imageRouteAvailable: true }), preview: () => null, pixels: () => null, send, select: vi.fn(), strength: vi.fn(), discard: vi.fn() };
  render(<GeneralImageFollowups session={session} />);
  fireEvent.click(screen.getByRole('button', { name: suggestion }));
  expect(send).toHaveBeenCalledWith(suggestion);
});

it('keeps textual refinement available and hides unsupported strength for a retained frame', () => {
  const send = vi.fn(async () => {});
  const session: Followups = { snapshot: () => ({ count: 1, selected: 1, strength: 1, busy: false, notice: null, goal: 'Frame the subject', remainingModelCostMicros: 0, remainingImageCostMicros: 0, imageRouteAvailable: true }), preview: () => null, pixels: () => null, send, select: vi.fn(), strength: vi.fn(), discard: vi.fn() };
  render(<GeneralImageFollowups session={session} framed />);
  expect(screen.queryByRole('slider')).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.less })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.detail }));
  expect(send).toHaveBeenCalledWith(COPY.detail);
});

function steps(count: number, selected: number, overrides: Partial<Followups> = {}): Followups {
  return { snapshot: () => ({ count, selected, strength: 1, busy: false, notice: null, goal: 'Make the red shoes look polished', remainingModelCostMicros: 700_000, remainingImageCostMicros: 300_000, imageRouteAvailable: true }), preview: () => null, pixels: () => null, send: vi.fn(async () => {}), select: vi.fn(), strength: vi.fn(), discard: vi.fn(), ...overrides };
}

it('hides the step strip and Undo on a lone first step and keeps the paid-hold line before the remaining chips', () => {
  render(<GeneralImageFollowups session={steps(1, 1)} paidHoldSummary="1 image · up to $1.50 held" />);
  expect(screen.queryByRole('group', { name: COPY.steps })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.original })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.step(1) })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.undo })).toBeNull();
  const section = document.querySelector('[data-general-image-followups="true"]')!;
  const retry = screen.getByRole('button', { name: COPY.retry });
  expect(screen.getByRole('button', { name: COPY.detail })).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.less })).toBeTruthy();
  const disclosure = section.querySelector('[data-general-image-paid-hold="followup-chips"]');
  expect(disclosure).not.toBeNull();
  expect(section.contains(retry)).toBe(true);
  expect(disclosure!.compareDocumentPosition(retry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('offers Step 1 back after an undo moves a lone first step to the original', () => {
  const select = vi.fn();
  const rendered = render(<GeneralImageFollowups session={steps(1, 1, { select })} />);
  expect(screen.queryByRole('group', { name: COPY.steps })).toBeNull();
  rendered.rerender(<GeneralImageFollowups session={steps(1, 0, { select })} />);
  const group = screen.getByRole('group', { name: COPY.steps });
  expect(within(group).getByRole('button', { name: COPY.original }).getAttribute('aria-pressed')).toBe('true');
  const step = within(group).getByRole('button', { name: COPY.step(1) });
  expect(step.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(step);
  expect(select).toHaveBeenCalledExactlyOnceWith(1);
});

it('keeps the step strip and Undo once there are two steps', () => {
  const select = vi.fn();
  const send = vi.fn(async () => {});
  render(<GeneralImageFollowups session={steps(2, 2, { select, send })} />);
  const group = screen.getByRole('group', { name: COPY.steps });
  expect(within(group).getAllByRole('button').map(button => button.textContent)).toEqual([COPY.original, COPY.step(1), COPY.step(2)]);
  expect(within(group).getByRole('button', { name: COPY.step(2) }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(within(group).getByRole('button', { name: COPY.step(1) }));
  expect(select).toHaveBeenCalledExactlyOnceWith(1);
  fireEvent.click(screen.getByRole('button', { name: COPY.undo }));
  expect(send).toHaveBeenCalledExactlyOnceWith(COPY.undo);
});

it('says why a refinement gave nothing keepable and what to try next', () => {
  const session: Followups = { snapshot: () => ({ count: 1, selected: 1, strength: 1, busy: false, notice: COPY.unsupported, goal: 'Make it warmer', remainingModelCostMicros: 0, remainingImageCostMicros: 0 }), preview: () => null, pixels: () => null, send: vi.fn(async () => {}), select: vi.fn(), strength: vi.fn(), discard: vi.fn() };
  const reason = 'This request used all of its model calls.';
  const rendered = render(<GeneralImageFollowups session={session} failureReason={reason} />);
  expect(screen.getByRole('status').textContent).toBe(`${reason} ${COPY.unsupportedNext}`);
  expect(screen.queryByText(/I couldn’t make that change/)).toBeNull();
  rendered.rerender(<GeneralImageFollowups session={session} />);
  expect(screen.getByRole('status').textContent).toBe(COPY.unsupported);
  expect(COPY.unsupported).toContain(COPY.unsupportedNext.split('. ')[1]!);
});

it.each([[0, 'nothing charged yet'], [120_000, '$0.12 charged so far']])('says what was actually charged beside the image budget (%i)', (spent, phrase) => {
  const session: Followups = { snapshot: () => ({ count: 1, selected: 1, strength: 1, busy: false, notice: null, goal: 'Make it warmer', remainingModelCostMicros: 700_000, remainingImageCostMicros: 300_000, imageRouteAvailable: true }), preview: () => null, pixels: () => null, send: vi.fn(async () => {}), select: vi.fn(), strength: vi.fn(), discard: vi.fn() };
  const { container } = render(<GeneralImageFollowups session={session} imageSpentMicros={spent} />);
  expect(container.querySelector('[data-general-image-spent]')?.textContent).toContain(phrase);
  expect(screen.getByText(COPY.cost('$0.70', '$0.30'))).toBeTruthy();
});

it.each([
  ['absent', undefined],
  ['false', false],
] as const)('shows no image-service fix offer while the engine route signal is %s', (_label, imageRouteAvailable) => {
  const snapshot = { count: 2, selected: 2, strength: 1, busy: false, notice: null, goal: 'Remove the tag', remainingModelCostMicros: 700_000, remainingImageCostMicros: 300_000, ...imageRouteAvailable === undefined ? {} : { imageRouteAvailable } };
  render(<GeneralImageFollowups session={steps(2, 2, { snapshot: () => snapshot })} paidHoldSummary="1 image · up to $0.50 held" />);
  for (const chip of [COPY.removal, COPY.less, COPY.retry, COPY.undo]) expect(screen.queryByRole('button', { name: chip })).toBeNull();
  expect(document.querySelector('[data-general-image-paid-hold="followup-chips"]')).toBeNull();
  expect(screen.queryByText(/If the image service runs/u)).toBeNull();
  expect(screen.getByRole('group', { name: COPY.steps })).toBeTruthy();
});

it('offers the image-service fixes once the engine says the route is available', () => {
  const snapshot = { count: 2, selected: 2, strength: 1, busy: false, notice: null, goal: 'Remove the tag', remainingModelCostMicros: 700_000, remainingImageCostMicros: 300_000, imageRouteAvailable: true };
  render(<GeneralImageFollowups session={steps(2, 2, { snapshot: () => snapshot })} paidHoldSummary="1 image · up to $0.50 held" />);
  expect(screen.getByRole('button', { name: COPY.removal })).toBeTruthy();
  expect(screen.getByText(/If the image service runs/u)).toBeTruthy();
});

function failed(failureCause: GeneralImageFollowupFailureCause | null | undefined, notice: string = COPY.unsupported): Followups {
  return steps(2, 2, { snapshot: () => ({ count: 2, selected: 2, strength: 1, busy: false, notice, goal: 'Remove the tag', remainingModelCostMicros: 700_000, remainingImageCostMicros: 300_000, imageRouteAvailable: false, ...failureCause === undefined ? {} : { failureCause } }) });
}

it.each([
  ['consent-off', `${ASK_IMAGE_ROUTE_BLOCKED_COPY['consent-off']} ${CAUSE_COPY.stillHere}`],
  ['service-unavailable', `${ASK_IMAGE_ROUTE_BLOCKED_COPY['service-unavailable']} ${CAUSE_COPY.stillHere}`],
  ['provider-error', `${ASK_IMAGE_ROUTE_BLOCKED_COPY['provider-error']} ${CAUSE_COPY.stillHere}`],
  ['no-headroom', `${ASK_IMAGE_ROUTE_BLOCKED_COPY['no-headroom']} ${CAUSE_COPY.stillHere}`],
  ['scope-refused', `${CAUSE_COPY.scopeRefused} ${COPY.unsupportedNext}`],
  ['planner-cannot', `${CAUSE_COPY.plannerCannot} ${COPY.unsupportedNext}`],
] as const)('words a failed pass from the engine cause %s, not from the view', (cause, wording) => {
  // The view-derived reason disagrees on purpose: the snapshot's cause wins.
  render(<GeneralImageFollowups session={failed(cause)} failureReason="This request used all of its model calls." />);
  const status = screen.getByRole('status');
  expect(status.textContent).toBe(wording);
  expect(status.textContent).not.toContain('model calls');
  expect(status.querySelector('button')).toBeNull();
  for (const chip of [COPY.removal, COPY.less, COPY.retry, COPY.undo]) expect(screen.queryByRole('button', { name: chip })).toBeNull();
});

it.each([['unknown'], [null]] as const)('adds no reason line when the engine cause is %s', cause => {
  render(<GeneralImageFollowups session={failed(cause)} failureReason="This request used all of its model calls." />);
  const status = screen.getByRole('status');
  expect(status.textContent).toBe(COPY.unsupported);
  expect(status.querySelector('button')).toBeNull();
});

it('lets the limit notice stand as its own reason', () => {
  render(<GeneralImageFollowups session={failed('limit', COPY.limit)} failureReason="This request used all of its model calls." />);
  expect(screen.getByRole('status').textContent).toBe(COPY.limit);
});

it('gives every engine cause a wording or a deliberate silence', () => {
  const causes: Record<GeneralImageFollowupFailureCause, true> = { 'consent-off': true, 'service-unavailable': true, 'provider-error': true, 'no-headroom': true, 'scope-refused': true, 'planner-cannot': true, limit: true, unknown: true };
  for (const cause of Object.keys(causes) as GeneralImageFollowupFailureCause[]) {
    const line = generalImageFollowupCauseLine(cause);
    if (cause === 'limit' || cause === 'unknown') expect(line).toBeNull();
    else { expect(line).toMatch(/^[A-Z][^\n]+\.$/u); expect(line!.length).toBeLessThanOrEqual(200); }
  }
  expect(generalImageFollowupCauseLine(null)).toBeNull();
});
