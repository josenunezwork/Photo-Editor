// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { createQuitMarker, QUIT_MARKER_KEY, type QuitMarkerEnvironment } from './quitMarker';

afterEach(() => window.localStorage.clear());

function desktopPage(overrides: Partial<QuitMarkerEnvironment> = {}) {
  const target = new EventTarget();
  const marker = createQuitMarker({
    window: target as unknown as Window,
    storage: () => window.localStorage,
    runsInBackground: () => true,
    ...overrides,
  });
  return { marker, quit: () => target.dispatchEvent(new Event('pagehide')) };
}

it('marks every run working when the page goes away on Quit, and stores only their ids', () => {
  const page = desktopPage();
  page.marker.noteRunsWorking(['run-a', 'run-b']);
  page.quit();
  const next = desktopPage();
  expect(next.marker.runStoppedByQuit('run-a')).toBe(true);
  expect(next.marker.runStoppedByQuit('run-b')).toBe(true);
  expect(next.marker.runStoppedByQuit('run-c')).toBe(false);
  expect(JSON.parse(window.localStorage.getItem(QUIT_MARKER_KEY)!)).toEqual(['run-a', 'run-b']);
});

it('leaves no mark when the page never goes away (a crash or a forced kill)', () => {
  const page = desktopPage();
  page.marker.noteRunsWorking(['run-a']);
  expect(window.localStorage.getItem(QUIT_MARKER_KEY)).toBeNull();
  expect(desktopPage().marker.runStoppedByQuit('run-a')).toBe(false);
});

it('leaves no mark for a run that had already stopped working before the Quit', () => {
  const page = desktopPage();
  page.marker.noteRunsWorking(['run-a']);
  page.marker.noteRunsWorking([]);
  page.quit();
  expect(desktopPage().marker.runStoppedByQuit('run-a')).toBe(false);
});

it('unmarks a run once it works again after the person resumes it', () => {
  const first = desktopPage();
  first.marker.noteRunsWorking(['run-a', 'run-b']);
  first.quit();
  const relaunched = desktopPage();
  expect(relaunched.marker.runStoppedByQuit('run-a')).toBe(true);
  relaunched.marker.noteRunsWorking(['run-a']);
  expect(relaunched.marker.runStoppedByQuit('run-a')).toBe(false);
  expect(relaunched.marker.runStoppedByQuit('run-b')).toBe(true);
});

it('keeps at most sixteen ids', () => {
  const page = desktopPage();
  page.marker.noteRunsWorking(Array.from({ length: 20 }, (_, index) => `run-${index}`));
  page.quit();
  expect(JSON.parse(window.localStorage.getItem(QUIT_MARKER_KEY)!)).toHaveLength(16);
});

it('answers false and never throws when storage throws', () => {
  const broken = (): Storage => { throw new Error('storage is unavailable'); };
  const page = desktopPage({ storage: broken });
  expect(() => page.marker.noteRunsWorking(['run-a'])).not.toThrow();
  expect(() => page.quit()).not.toThrow();
  expect(page.marker.runStoppedByQuit('run-a')).toBe(false);
  window.localStorage.setItem(QUIT_MARKER_KEY, '{not json');
  expect(desktopPage().marker.runStoppedByQuit('run-a')).toBe(false);
});

it('does nothing on a host with no desktop background section (every browser)', async () => {
  const page = desktopPage({ runsInBackground: () => false });
  page.marker.noteRunsWorking(['run-a']);
  page.quit();
  expect(window.localStorage.getItem(QUIT_MARKER_KEY)).toBeNull();

  // The page-wide functions read the installed host, which in a browser has no background section.
  const { noteRunsWorking, runStoppedByQuit } = await import('./quitMarker');
  noteRunsWorking(['run-b']);
  window.dispatchEvent(new Event('pagehide'));
  expect(window.localStorage.getItem(QUIT_MARKER_KEY)).toBeNull();
  expect(runStoppedByQuit('run-b')).toBe(false);
});
