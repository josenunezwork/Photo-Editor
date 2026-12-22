// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Suspense, useCallback, useRef, useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { LAZY_SURFACE_COPY } from '@/ui/layout/lazySurfaceCopy';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { useProjectMenuOpener, type ProjectMenuOpener } from './projectMenuOpener';
import { useProjectMenuPanel, useWaitingMenuChoice } from './projectMenuPanel';

afterEach(cleanup);

/** A panel whose loads the test settles one at a time, in the page's own arrangement. */
function latePanel(name: string) {
  const loads: { arrive: () => void; fail: () => void }[] = [];
  let opened = 0;
  function Panel({ opener }: { opener: ProjectMenuOpener }) {
    const [open, setOpen] = useState(false);
    const change = useCallback((next: boolean) => { if (next) opened += 1; setOpen(next); }, []);
    useProjectMenuOpener(opener, change);
    return open ? <div aria-label={name} role="dialog" /> : null;
  }
  const Surface = retryableSurface(() => new Promise<{ default: typeof Panel }>((resolve, reject) => {
    loads.push({ arrive: () => resolve({ default: Panel }), fail: () => reject(new TypeError('Failed to fetch dynamically imported module')) });
  }), name, 'inline');
  return { name, Surface, loads, opened: () => opened };
}
type Late = ReturnType<typeof latePanel>;

function Row({ late, waiting }: { late: Late; waiting: ReturnType<typeof useWaitingMenuChoice> }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useProjectMenuPanel(waiting, trigger);
  return <>
    <button onClick={panel.choose}>Choose {late.name}</button>
    <Suspense fallback={null}><late.Surface loadRequest={panel.loadRequest} opener={panel.opener} /></Suspense>
  </>;
}
function Page({ projectId = 'one', panels }: { projectId?: string; panels: readonly Late[] }) {
  const waiting = useWaitingMenuChoice(projectId);
  const [other, setOther] = useState(false);
  return <>
    {panels.map(late => <Row key={late.name} late={late} waiting={waiting} />)}
    <button>Something else</button>
    <p onKeyDown={event => { if (event.key === 'o') setOther(true); }}>Page</p>
    {other ? <div aria-label="Other" role="dialog" /> : null}
  </>;
}

const choose = (late: Late) => { fireEvent.click(screen.getByRole('button', { name: 'Choose ' + late.name })); };
const settle = (run: () => void) => act(async () => { run(); });
const shown = (late: Late) => screen.queryByRole('dialog', { name: late.name }) !== null;

it('opens only the latest choice, once, when both panels arrive after it', async () => {
  const watch = latePanel('Watch'), schedule = latePanel('Schedule');
  render(<Page panels={[watch, schedule]} />);
  choose(watch);
  choose(schedule);
  choose(schedule);
  await settle(() => { watch.loads[0]!.arrive(); });
  expect(shown(watch)).toBe(false);
  await settle(() => { schedule.loads[0]!.arrive(); });
  expect(shown(schedule)).toBe(true);
  expect([watch.opened(), schedule.opened()]).toEqual([0, 1]);
  // Loaded now: the item opens it directly.
  choose(watch);
  expect(shown(watch)).toBe(true);
});

it('opens nothing by itself when nothing was chosen', async () => {
  const watch = latePanel('Watch');
  render(<Page panels={[watch]} />);
  await settle(() => { watch.loads[0]!.arrive(); });
  expect(watch.opened()).toBe(0);
});

it.each([
  ['the project changes', (view: ReturnType<typeof render>, late: Late) => { view.rerender(<Page panels={[late]} projectId="two" />); }],
  ['another control is used', () => { fireEvent.click(screen.getByRole('button', { name: 'Something else' })); }],
  ['another dialog opens from the keyboard', () => { fireEvent.keyDown(screen.getByText('Page'), { key: 'o' }); }],
  ['Escape is pressed', () => { fireEvent.keyDown(document.body, { key: 'Escape' }); }],
])('forgets the choice when %s first', async (_, goOn) => {
  const watch = latePanel('Watch');
  const view = render(<Page panels={[watch]} />);
  choose(watch);
  goOn(view, watch);
  await settle(() => { watch.loads[0]!.arrive(); });
  expect(watch.opened()).toBe(0);
  choose(watch);
  expect(shown(watch)).toBe(true);
});

it.each([
  ['choosing it again', (late: Late) => { choose(late); }],
  ['Try Again on the notice', () => { fireEvent.click(screen.getByRole('button', { name: LAZY_SURFACE_COPY.retry })); }],
])('says the panel could not load, and %s loads and opens it', async (_, again) => {
  const watch = latePanel('Watch');
  render(<Page panels={[watch]} />);
  choose(watch);
  await settle(() => { watch.loads[0]!.fail(); });
  expect(screen.getByRole('alert').textContent).toBe(LAZY_SURFACE_COPY.message('Watch'));
  again(watch);
  await settle(() => undefined);
  expect(watch.loads).toHaveLength(2);
  await settle(() => { watch.loads[1]!.arrive(); });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(watch.opened()).toBe(1);
  expect(shown(watch)).toBe(true);
});
