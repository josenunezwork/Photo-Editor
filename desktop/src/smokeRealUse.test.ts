import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { ENGINE_PANEL_SEEN, OPEN_ENGINE_PANEL } from './smokeRealUse';

/** Runs a page script against a window that shows an engine panel in `state` (none if null) and maybe the button. */
function onPage(script: string, state: string | null, button = false) {
  let presses = 0;
  const rects = () => [{}];
  const door = { getAttribute: () => state, getClientRects: rects, querySelector: (selector: string) => (selector.includes('sentence') ? { innerText: 'Restart it.' } : null) };
  const turnOn = { innerText: 'Turn On Image Engine', getClientRects: rects, getAttribute: () => null, disabled: false, click: () => { presses += 1; } };
  const document = {
    body: { innerText: 'A Look' },
    querySelectorAll: (selector: string) => (selector.includes('data-engine-door') ? (state === null ? [] : [door]) : selector.includes('button') && button ? [turnOn] : []),
  };
  return { answer: runInNewContext(script, { document }) as unknown, presses };
}

it('takes the panel of an engine that already runs as open, and presses nothing', () => {
  expect(onPage(OPEN_ENGINE_PANEL, 'proof-required', true)).toEqual({ answer: 'shown', presses: 0 });
});

it('presses Turn On Image Engine when no engine runs, and waits while the panel is still checking', () => {
  expect(onPage(OPEN_ENGINE_PANEL, null, true)).toEqual({ answer: 'pressed', presses: 1 });
  expect(onPage(OPEN_ENGINE_PANEL, 'checking')).toEqual({ answer: false, presses: 0 });
  expect(onPage(OPEN_ENGINE_PANEL, null)).toEqual({ answer: false, presses: 0 });
});

it('a failure names the panel state it saw', () => {
  expect(onPage(ENGINE_PANEL_SEEN, 'checking').answer).toBe('engine panel: checking; A Look');
  expect(onPage(ENGINE_PANEL_SEEN, null).answer).toBe('engine panel: none; A Look');
});
