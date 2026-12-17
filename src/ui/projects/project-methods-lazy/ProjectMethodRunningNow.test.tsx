// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { PROJECT_METHOD_RUNNING_COPY as COPY } from './projectMethodRunningCopy';
import { ProjectMethodRunningNow, RUN_NOW_DONE_SLOTS, type RunNowPhoto } from './ProjectMethodRunningNow';
import { projectRunNowPhotoIds } from './useProjectRunNowPhotos';

const making = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock('./useProjectRunNowPhotos', async importOriginal => ({
  ...await importOriginal<typeof import('./useProjectRunNowPhotos')>(),
  useProjectRunNowPhotos: () => making.ids,
}));

const animate = vi.fn(() => ({ onfinish: null }));
let reduced = false;

beforeEach(() => {
  making.ids = [];
  reduced = false;
  animate.mockClear();
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), addEventListener() {}, removeEventListener() {} }));
  // Lay slots out as the row does: making group from 0, finished group after the divider, 68 px apart.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const group = this.parentElement?.getAttribute('data-project-run-now-group');
    const left = group ? (group === 'done' ? 220 : 0) + [...this.parentElement!.children].indexOf(this) * 68 : 0;
    return { left, top: 0, right: left + 64, bottom: 64, width: 64, height: 64, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (Element.prototype as { animate?: unknown }).animate;
});

const photo = (id: string, state?: RunNowPhoto['state']): RunNowPhoto => ({ id, title: `Photo ${id}`, thumbnail: null, state });
const photoOf = (id: string) => ({ title: `Photo ${id}`, thumbnail: null });

it('lights each photo being made with the tile edge and names it under the row', () => {
  making.ids = ['a'];
  const { container } = render(<ProjectMethodRunningNow jobId="job" photoOf={photoOf} projectId="p" recent={[]} />);
  const group = screen.getByRole('list', { name: COPY.makingHeading });
  const slot = group.querySelector<HTMLElement>('[data-project-run-now-slot="a"]')!;
  expect(slot.title).toBe(COPY.slotMaking('Photo a'));
  const edge = slot.querySelector('.energy-edge')!;
  expect(edge.getAttribute('data-energy-live')).toBe('true');
  expect(edge.getAttribute('data-energy-size')).toBe('small');
  expect(container.querySelector('[data-project-run-now-making]')!.textContent).toBe(COPY.making(['Photo a']));
});

it('shows held photos in the finished group with the needs-a-check badge, ready ones with the tick', () => {
  render(<ProjectMethodRunningNow recent={[photo('h', 'held'), photo('r', 'ready')]} />);
  const done = screen.getByRole('list', { name: COPY.recentHeading });
  const held = done.querySelector<HTMLElement>('[data-project-run-now-slot="h"]')!;
  expect(held.title).toBe(COPY.slotHeld('Photo h'));
  expect(held.textContent).toContain(COPY.slotHeld('Photo h'));
  expect(held.querySelector('[data-project-run-now-badge="held"] svg')!.getAttribute('class')).toContain('text-warn');
  const ready = done.querySelector<HTMLElement>('[data-project-run-now-slot="r"]')!;
  expect(ready.title).toBe(COPY.slotReady('Photo r'));
  expect(ready.textContent).toContain(COPY.slotReady('Photo r'));
  expect(ready.querySelector('[data-project-run-now-badge="ready"] svg')!.getAttribute('class')).toContain('text-success');
  expect(done.children).toHaveLength(RUN_NOW_DONE_SLOTS);
});

it('slides a settled photo from the left group to the head of the right one and draws its tick', () => {
  making.ids = ['a'];
  const { rerender } = render(<ProjectMethodRunningNow jobId="job" photoOf={photoOf} projectId="p" recent={[photo('old')]} />);
  expect(animate).not.toHaveBeenCalled();
  making.ids = [];
  rerender(<ProjectMethodRunningNow jobId="job" photoOf={photoOf} projectId="p" recent={[photo('a'), photo('old')]} />);
  const done = screen.getByRole('list', { name: COPY.recentHeading });
  expect(done.firstElementChild!.getAttribute('data-project-run-now-slot')).toBe('a');
  const frames = animate.mock.calls.map(call => (call as unknown as [Keyframe[]])[0][0]);
  // The settled photo travels from the making slot (0) to the head of the finished group (220).
  expect(frames).toContainEqual({ transform: 'translate(-220px, 0px)' });
  expect(frames).toContainEqual({ strokeDashoffset: 1 });
});

it('under reduced motion settles with no travel and no drawing, the badge simply there', () => {
  reduced = true;
  making.ids = ['a'];
  const { rerender } = render(<ProjectMethodRunningNow jobId="job" photoOf={photoOf} projectId="p" recent={[photo('old')]} />);
  making.ids = [];
  rerender(<ProjectMethodRunningNow jobId="job" photoOf={photoOf} projectId="p" recent={[photo('a', 'held'), photo('b'), photo('old')]} />);
  expect(animate).not.toHaveBeenCalled();
  const done = screen.getByRole('list', { name: COPY.recentHeading });
  expect(done.querySelector('[data-project-run-now-slot="a"] [data-project-run-now-badge="held"]')).toBeTruthy();
  expect(done.querySelector('[data-project-run-now-slot="b"] [data-project-run-now-glyph="ready"] path')!.getAttribute('stroke-dasharray')).toBe('1');
  expect(document.querySelector('.energy-edge')).toBeNull();
});

it('reads the photos being made in target order from the in-flight ordinals, else the next to commit', () => {
  const job = (patch: Partial<AutomationJobRecord> = {}) => ({
    id: 'job', status: 'running', lease: null,
    plan: { kind: 'project-method-v1', target: { kind: 'project', projectId: 'p' }, projectMethod: { targets: ['a', 'b', 'c', 'd'].map(documentRefId => ({ documentRefId })) } },
    batchSummary: { nextOrdinal: 1, activeOrdinal: null }, ...patch,
  }) as unknown as AutomationJobRecord;
  expect(projectRunNowPhotoIds([job()], 'p', 'job', () => ({ nextOrdinal: 1, ordinals: [3, 1] }))).toEqual(['b', 'd']);
  expect(projectRunNowPhotoIds([job()], 'p', 'job', () => undefined)).toEqual(['b']);
  expect(projectRunNowPhotoIds([job()], 'other', 'job', () => undefined)).toEqual([]);
  expect(projectRunNowPhotoIds([job({ status: 'succeeded' })], 'p', 'job', () => undefined)).toEqual([]);
});
