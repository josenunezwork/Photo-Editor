// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { createProjectMethodGroupDecisions } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { loadFixes } from '@/ui/projects/projectMethodFixes';
import { CATALOGUE_CHECK_STRIP_COPY as COPY } from './catalogueCheckStripCopy';

const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const engine = vi.hoisted(() => ({ phase: 'absent' }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: async () => null,
} }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: engine.phase }), subscribe: () => () => undefined,
} }));
vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
const { CatalogueCheckStrip, CARD_ARRIVAL_KEYFRAMES } = await import('./CatalogueCheckStrip');
const { resetPendingProjectMethodFixes } = await import('@/ui/projects/project-methods-lazy/ProjectMethodFixMenu');

const id = (ordinal: number) => `p${ordinal}`;
const head = (ordinal: number) => ({ headTileDocumentId: `t-${ordinal}`, revisionAtAdd: null, versionCount: 0 });
const check = (ordinal: number) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: id(ordinal),
  startedAt: 1, endedAt: 2, exportCount: 0, status: 'skipped', needsCheck: true, skipReason: 'x',
  methodFailureSourceHead: head(ordinal), methodFailureJson: JSON.stringify({ failures: ['cropped-at-source-frame'] }) });
const photo = (ordinal: number) => ({ id: id(ordinal), title: `Photo ${ordinal}`, width: 640, height: 640, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${ordinal}` } });

let project: LibraryProject;
const handlers = { onPosition: vi.fn(), onClose: vi.fn(), onOpenFullReview: vi.fn(), onOpenInAsk: vi.fn(() => true) };
async function setup(count: number, extra: Record<string, unknown> = {}) {
  project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: Array.from({ length: count }, (_, ordinal) => photo(ordinal)) } as unknown as LibraryProject;
  items.value = Array.from({ length: count }, (_, ordinal) => check(ordinal));
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
    plan: { projectMethod: { versionJson: JSON.stringify(await sampleTestVersion()), projectCreatedAt: 1,
      targets: Array.from({ length: count }, (_, ordinal) => ({ documentRefId: id(ordinal), ...head(ordinal) })) } } } as unknown as AutomationJobRecord] });
  render(<CatalogueCheckStrip project={project} jobId="job" {...handlers} {...extra} />);
  if (count) await screen.findByText(/^Check \d+ of \d+$/);
}
const strip = () => document.querySelector<HTMLElement>('[data-catalogue-check-strip]')!;
const press = (key: string, init: KeyboardEventInit = {}) => act(() => { fireEvent.keyDown(document.activeElement ?? strip(), { key, ...init }); });
const shown = () => document.querySelector('[data-catalogue-check-photo]')?.getAttribute('data-catalogue-check-photo');
const progress = () => document.querySelector('[data-catalogue-check-progress]')?.textContent;
const fixes = () => { const read = loadFixes(project); return read.ok ? read.fixes : null; };
const decisions = () => { const read = createProjectMethodGroupDecisions(project).load('job'); return read.ok ? [...read.records.values()] : null; };

beforeEach(() => { localStorage.clear(); resetPendingProjectMethodFixes(); engine.phase = 'absent'; for (const fn of Object.values(handlers)) fn.mockClear(); });
afterEach(() => { cleanup(); useAutomationJobsStore.setState({ jobs: [] }); });

describe('CatalogueCheckStrip: checks settled on the page, one key per photo', () => {
  it('takes focus when it opens, shows one photo with its reason and a visible key legend', async () => {
    await setup(3);
    expect(document.activeElement).toBe(strip());
    expect(strip().getAttribute('aria-label')).toMatch(/^Check 1 of 3: /);
    expect(document.querySelector('[data-catalogue-check-reason]')?.textContent).toBeTruthy();
    expect(shown()).toBe('p0');
    for (const key of ['O', 'L', '←', '→', 'U', 'Esc']) expect([...strip().querySelectorAll('kbd')].some(kbd => kbd.textContent === key)).toBe(true);
    expect(screen.getByRole('button', { name: new RegExp(`^${COPY.original}$`) })).toBeTruthy();
    expect(screen.getByRole('button', { name: new RegExp(COPY.leftOut) })).toBeTruthy();
  });

  it('O records what Review’s Use the Original records: the Fix ledger entry and the one-photo delivery decision', async () => {
    await setup(3);
    press('o');
    expect(fixes()).toMatchObject([{ jobId: 'job', ordinal: 0, documentRefId: 'p0', kind: 'original' }]);
    expect(decisions()).toMatchObject([{ ordinal: 0, documentRefId: 'p0', kind: 'original' }]);
    await waitFor(() => expect(progress()).toBe(COPY.progress(1, 2)));
    expect(shown()).toBe('p1');
    expect(document.querySelector('[data-catalogue-check-message]')?.textContent).toBe(COPY.decided('Photo 0', 'original'));
  });

  it('L leaves the photo out, U takes the last decision back in both places and returns to that photo', async () => {
    await setup(3);
    press('l');
    expect(fixes()).toMatchObject([{ ordinal: 0, kind: 'left-out' }]);
    expect(decisions()).toMatchObject([{ ordinal: 0, kind: 'omit' }]);
    await waitFor(() => expect(progress()).toBe(COPY.progress(1, 2)));
    press('u');
    expect(fixes()).toEqual([]);
    expect(decisions()).toEqual([]);
    await waitFor(() => expect(progress()).toBe(COPY.progress(1, 3)));
    expect(shown()).toBe('p0');
  });

  it('settles three photos with three keys, then stays on All checked with Undo Last until it goes by itself', async () => {
    await setup(3);
    press('o');
    await waitFor(() => expect(progress()).toBe(COPY.progress(1, 2)));
    press('l');
    await waitFor(() => expect(progress()).toBe(COPY.progress(1, 1)));
    expect(handlers.onClose).not.toHaveBeenCalled();
    const timers = vi.spyOn(window, 'setTimeout');
    press('o');
    await waitFor(() => expect(progress()).toBe(COPY.allChecked));
    expect(decisions()).toHaveLength(3);
    // Not closed: the last decision can still be taken back, with the strip's own keys.
    expect(handlers.onClose).not.toHaveBeenCalled();
    expect(strip().getAttribute('aria-label')).toBe(COPY.allChecked);
    expect(screen.getByRole('button', { name: new RegExp(COPY.undoLast) })).toBeTruthy();
    expect(document.activeElement).toBe(strip());
    const goes = timers.mock.calls.find(([, delay]) => delay === 10_000);
    expect(goes).toBeTruthy();
    act(() => (goes![0] as () => void)());
    expect(handlers.onClose).toHaveBeenCalledWith('settled');
  });

  it('Undo Last on the end state brings the last photo back, and Close ends it', async () => {
    await setup(1);
    press('o');
    await waitFor(() => expect(progress()).toBe(COPY.allChecked));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(COPY.undoLast) }));
    expect(decisions()).toEqual([]);
    expect(fixes()).toEqual([]);
    await waitFor(() => expect(progress()).toBe(COPY.progress(1, 1)));
    expect(handlers.onClose).not.toHaveBeenCalled();
    press('l');
    await waitFor(() => expect(progress()).toBe(COPY.allChecked));
    // The key works there too.
    press('u');
    await waitFor(() => expect(progress()).toBe(COPY.progress(1, 1)));
    press('o');
    await waitFor(() => expect(progress()).toBe(COPY.allChecked));
    fireEvent.click(screen.getByRole('button', { name: COPY.close }));
    expect(handlers.onClose).toHaveBeenCalledWith('closed');
  });

  it('moves with the arrow keys and J/K, wrapping, and tells the page where it is', async () => {
    await setup(3);
    press('ArrowRight');
    expect(shown()).toBe('p1');
    press('j');
    expect(shown()).toBe('p2');
    press('ArrowRight');
    expect(shown()).toBe('p0');
    press('k');
    expect(shown()).toBe('p2');
    press('ArrowLeft');
    expect(shown()).toBe('p1');
    expect(handlers.onPosition).toHaveBeenLastCalledWith('p1');
    expect(fixes()).toEqual([]);
  });

  it('leaves keys with a modifier alone, and stops the keys it uses from reaching the page', async () => {
    await setup(2);
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    press('o', { metaKey: true });
    press('l', { ctrlKey: true });
    expect(fixes()).toEqual([]);
    expect(outer).toHaveBeenCalledTimes(2);
    press('Escape');
    expect(outer).toHaveBeenCalledTimes(2);
    expect(handlers.onClose).toHaveBeenCalledWith('closed');
    window.removeEventListener('keydown', outer);
  });

  it('A opens Ask on that photo through the page’s opener and moves to the next photo', async () => {
    engine.phase = 'connected';
    await setup(3);
    press('a');
    expect(handlers.onOpenInAsk).toHaveBeenCalledWith('p0');
    // The page is told the next photo before Ask opens, so a remount returns there.
    expect(handlers.onPosition.mock.calls.some(([refId]) => refId === 'p1')).toBe(true);
    expect(shown()).toBe('p1');
    // Nothing is recorded until the photo has a new saved head, as from Review's menu.
    expect(fixes()).toEqual([]);
    expect(progress()).toBe(COPY.progress(2, 3));
  });

  it('does not open Ask while Ask is not connected, and says why', async () => {
    await setup(2);
    // The reason is on the page, not only in a tooltip, and the button points at it.
    const reason = strip().querySelector('[data-catalogue-check-ask-reason]')!;
    expect(reason.textContent).toBe(COPY.askNotConnected);
    expect(screen.getByRole('button', { name: new RegExp(COPY.ask) }).getAttribute('aria-describedby')).toBe(reason.id);
    press('a');
    expect(handlers.onOpenInAsk).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(COPY.askNotConnected);
  });

  it('shows no Ask reason once Ask is connected', async () => {
    engine.phase = 'connected';
    await setup(2);
    expect(strip().querySelector('[data-catalogue-check-ask-reason]')).toBeNull();
    expect(screen.getByRole('button', { name: new RegExp(COPY.ask) }).getAttribute('aria-describedby')).toBeNull();
  });

  it('starts on the photo the page remembered', async () => {
    await setup(3, { initialRefId: 'p2' });
    await waitFor(() => expect(progress()).toBe(COPY.progress(3, 3)));
    expect(shown()).toBe('p2');
  });

  it('keeps the full Review one button away, and hands over when it opens with nothing left to check', async () => {
    await setup(2);
    fireEvent.click(screen.getByRole('button', { name: COPY.fullReview }));
    expect(handlers.onOpenFullReview).toHaveBeenCalledTimes(1);
    cleanup();
    handlers.onClose.mockClear();
    await setup(0);
    await waitFor(() => expect(handlers.onClose).toHaveBeenCalledWith('nothing-here'));
  });

  describe('tactile motion and pager', () => {
    let animate: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      animate = vi.fn();
      Object.defineProperty(Element.prototype, 'animate', { configurable: true, writable: true, value: animate });
    });
    afterEach(() => { delete (Element.prototype as { animate?: unknown }).animate; vi.unstubAllGlobals(); vi.stubGlobal('__AGENTIC_PROVIDERS__', true); });
    const reduce = (on: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: on && query.includes('reduce'), addEventListener() {}, removeEventListener() {} }));
    const keyframesOf = (call: unknown[]) => JSON.stringify(call[0]);

    it('draws a glyph on the two decisions, hidden from the accessible name', async () => {
      await setup(2);
      const original = document.querySelector('[data-catalogue-check-action="original"]')!;
      const leftOut = document.querySelector('[data-catalogue-check-action="left-out"]')!;
      expect(original.querySelector('svg[data-catalogue-check-glyph="original"]')?.getAttribute('aria-hidden')).toBe('true');
      expect(leftOut.querySelector('svg[data-catalogue-check-glyph="left-out"]')?.getAttribute('aria-hidden')).toBe('true');
      expect(screen.getByRole('button', { name: new RegExp(`^${COPY.original}$`) })).toBeTruthy();
    });

    it('stamps the glyph on press and slides the next photo in: pass from the right, fix lifting', async () => {
      await setup(4);
      fireEvent.click(document.querySelector('[data-catalogue-check-action="original"]')!);
      await waitFor(() => expect(progress()).toBe(COPY.progress(1, 3)));
      expect(animate.mock.calls.some(call => keyframesOf(call).includes('scale(1.25)'))).toBe(true);
      expect(animate.mock.calls.some(call => keyframesOf(call) === JSON.stringify(CARD_ARRIVAL_KEYFRAMES.pass))).toBe(true);
      animate.mockClear();
      press('l');
      await waitFor(() => expect(progress()).toBe(COPY.progress(1, 2)));
      expect(animate.mock.calls.some(call => keyframesOf(call) === JSON.stringify(CARD_ARRIVAL_KEYFRAMES.fix))).toBe(true);
      animate.mockClear();
      press('ArrowRight');
      expect(animate.mock.calls.some(call => keyframesOf(call) === JSON.stringify(CARD_ARRIVAL_KEYFRAMES.fade))).toBe(true);
    });

    it('keeps the photo that is leaving on screen as an inert copy while the next one arrives', async () => {
      await setup(3);
      press('o');
      await waitFor(() => expect(progress()).toBe(COPY.progress(1, 2)));
      const ghost = strip().querySelector('[data-catalogue-check-ghost]');
      expect(ghost?.getAttribute('aria-hidden')).toBe('true');
      expect(ghost?.hasAttribute('inert')).toBe(true);
      expect(ghost?.querySelector('[data-catalogue-check-photo]')).toBeNull();
      // Only the picture leaves: its label pill stays with the arriving card, and the frame clips both.
      expect(ghost?.querySelector('span[aria-hidden="true"].pointer-events-none')).toBeNull();
      expect(ghost?.parentElement?.className).toContain('overflow-hidden');
      expect(document.querySelectorAll('[data-catalogue-check-photo]')).toHaveLength(1);
      expect(shown()).toBe('p1');
    });

    it('does not animate on first open, and is still under reduced motion', async () => {
      reduce(true);
      await setup(3);
      expect(animate).not.toHaveBeenCalled();
      press('o');
      await waitFor(() => expect(progress()).toBe(COPY.progress(1, 2)));
      press('ArrowRight');
      expect(animate).not.toHaveBeenCalled();
      expect(strip().querySelector('[data-catalogue-check-ghost]')).toBeNull();
    });

    it('shows a dot per photo with the current one a pill, and a mini bar past twelve photos', async () => {
      await setup(3);
      const dots = () => [...strip().querySelectorAll('[data-catalogue-check-pager="dots"] > span')] as HTMLElement[];
      expect(dots()).toHaveLength(3);
      expect(dots().map(dot => dot.dataset.current)).toEqual(['true', undefined, undefined]);
      expect(dots()[0]!.style.width).toBe('14px');
      press('ArrowRight');
      expect(dots().map(dot => dot.dataset.current)).toEqual([undefined, 'true', undefined]);
      expect(strip().querySelector('[data-catalogue-check-pager]')?.getAttribute('aria-hidden')).toBe('true');
      cleanup();
      await setup(13);
      expect(strip().querySelector('[data-catalogue-check-pager="dots"]')).toBeNull();
      expect(strip().querySelector('[data-catalogue-check-pager="bar"]')).toBeTruthy();
    });
  });
});
