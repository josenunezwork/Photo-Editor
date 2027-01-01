import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import type { SectionContext } from '../ipcRouter';
import { createSection } from './programBox';

let folder = '';
beforeEach(() => { folder = mkdtempSync(nodePath.join(tmpdir(), 'new-ask-')); });
afterEach(() => { rmSync(folder, { recursive: true, force: true }); });

const file = (): string => nodePath.join(folder, 'new-ask.json');
/** The app as it starts on this data folder. */
function start(isForced = false) {
  let ran = 0, opened = 0;
  const answer = () => { ran += 1; return Promise.resolve({ frame: null, failed: null }); };
  const section = createSection({ userDataPath: folder } as SectionContext, { isForced: () => isForced, most: () => 2, box: () => { opened += 1; return { start: answer, step: answer, end: () => undefined, getReady: () => undefined } as never; } });
  const call = (channel: string, request: unknown = {}): unknown => (section.handlers as Record<string, (request: unknown) => unknown>)[channel]!(request);
  return { call, on: () => (call('programBox.status') as { on: boolean }).on, pageGone: () => section.pageGone?.(), ran: () => ran, opened: () => opened, run: () => call('programBox.start', { frame: new Uint8Array(1) }) };
}

it('is on for who never chose, before and after the card, and keeps what the person chose over a restart', () => {
  const first = start();
  expect(first.call('programBox.status')).toEqual({ on: true, isForced: false, isKnown: false });
  first.call('programBox.known');
  expect(start().call('programBox.status')).toEqual({ on: true, isForced: false, isKnown: true });
  expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ on: null, isKnown: true });
  for (const on of [true, false]) {
    first.call('programBox.choose', { on });
    expect(start().call('programBox.status')).toEqual({ on, isForced: false, isKnown: true });
  }
});

it('keeps an off and an on that an earlier version stored, with the card read or not', () => {
  for (const on of [true, false]) for (const isKnown of [true, false]) {
    writeFileSync(file(), JSON.stringify({ on, isKnown }));
    expect(start().call('programBox.status')).toEqual({ on, isForced: false, isKnown });
  }
});

it('stays off where the stored choice cannot be read', () => {
  mkdirSync(file());
  expect(start().on(), 'a folder').toBe(false);
  rmSync(file(), { recursive: true });
  for (const damaged of ['', '{"on":tr', 'null', '{}', '{"on":"yes"}']) {
    writeFileSync(file(), damaged);
    expect(start().on(), damaged).toBe(false);
  }
});

it('runs nothing while it is off, and lets what was begun end when it goes off', () => {
  start().call('programBox.choose', { on: false });
  const app = start();
  expect(() => app.run()).toThrow('unavailable');
  expect(app.opened()).toBe(0);
  app.call('programBox.choose', { on: true });
  void app.run();
  app.call('programBox.choose', { on: false });
  expect(app.on()).toBe(false);
  void app.run();
  expect(app.ran()).toBe(2);
  app.pageGone();
  expect(() => app.run()).toThrow();
});

it('changes nothing when the choice cannot be stored', () => {
  mkdirSync(file());
  const app = start(), was = app.on();
  expect(() => app.call('programBox.choose', { on: !was })).toThrow();
  expect(app.on()).toBe(was);
});

it('is on without the first card when it was started so, whatever was chosen', () => {
  start().call('programBox.choose', { on: false });
  expect(start(true).call('programBox.status')).toEqual({ on: true, isForced: true, isKnown: true });
  expect(start().on()).toBe(false);
});

it('gives each program a box of its own, no more boxes than this Mac may have, and ends one without the others, with a page ahead for its next one', () => {
  const ended: number[] = [], at: number[] = [], ready: number[] = [];
  let count = 0;
  const section = createSection({ userDataPath: folder } as SectionContext, { isForced: () => true, most: () => 2, box: () => { const mine = count; count += 1; const run = () => { at.push(mine); return Promise.resolve({ frame: null, failed: 'time' as const }); }; return { start: run, step: run, end: () => { ended.push(mine); }, getReady: () => { ready.push(mine); } }; } });
  const { 'programBox.end': end, 'programBox.start': begin, 'programBox.step': step } = section.handlers as Record<string, (request: unknown) => unknown>, frame = new Uint8Array(1);
  void begin!({ frame }); void begin!({ frame, box: 1 }); void step!({ frame, box: 1 }); void step!({ frame });
  expect(at).toEqual([0, 1, 1, 0]);
  expect(() => begin!({ frame, box: 2 })).toThrow('unavailable');
  expect(count).toBe(2);
  end!({ box: 1 });
  expect(ended).toEqual([1]);
  end!({});
  expect(ended).toEqual([1, 0]);
  section.pageGone?.();
  expect(ended).toEqual([1, 0, 0, 1]);
  // A page for the next program is opened after a program, never for a page that is gone.
  expect(ready).toEqual([1, 0]);
});
