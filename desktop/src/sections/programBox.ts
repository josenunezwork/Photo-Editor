// The `programBox` section: a closed process for a program that Ask wrote, on one file at a time. On by the person's choice in
// Preferences (newAskChoice.ts) or, for tests, by starting the app with `--program-box`. When it is off, nothing of it is
// opened or read. What may and may not happen: docs/adr/2215-a-program-that-ask-wrote-may-run-in-a-closed-box-in-the-mac.md and docs/adr/2213-the-new-ask-has-a-setting-in-the-mac-app.md.

import { readFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import * as nodePath from 'node:path';

import { boxesAtOnce, PROGRAM_BOX_LIMITS } from '../../../src/lib/automation/programBox/programBox';
import { openBoxPage } from '../codeBox/electron';
import { ProgramBox } from '../codeBox/host';
import { NEW_ASK_BY_DEFAULT, readNewAskChoice, writeNewAskChoice, type NewAskChoice } from '../newAskChoice';
import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';

export const PROGRAM_BOX_SWITCH = 'program-box';

export interface ProgramBoxSectionDeps {
  /** Started with `--program-box`: on whatever the person chose, and without the card about it. */
  readonly isForced: () => boolean;
  readonly box: () => Pick<ProgramBox, 'start' | 'step' | 'end' | 'getReady'>;
  /** Boxes this Mac may have side by side. */
  readonly most: () => number;
}

/** A quarter of the Mac's memory at most, so that a program at its limit never pushes the app itself out. */
export const boxMemoryBytes = (total: number): number => Math.min(PROGRAM_BOX_LIMITS.memoryBytes, Math.floor(total / 4));

function electronDeps(): ProgramBoxSectionDeps {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- electron is external to the section bundle.
  const { app } = require('electron') as typeof import('electron');
  const folder = nodePath.join(__dirname, '..', 'codeBox');
  let source: string | null = null;
  return {
    isForced: () => app.commandLine.hasSwitch(PROGRAM_BOX_SWITCH),
    most: () => boxesAtOnce(totalmem()),
    box: () => new ProgramBox({
      openPage: (hear, gone) => openBoxPage(folder, hear, gone),
      workerSource: () => (source ??= readFileSync(nodePath.join(folder, 'worker.js'), 'utf8')),
      limits: { memoryBytes: boxMemoryBytes(totalmem()) },
    }),
  };
}

export function createSection({ userDataPath }: SectionContext, deps?: ProgramBoxSectionDeps): DesktopSection {
  const { isForced, box: open, most } = deps ?? electronDeps(), path = nodePath.join(userDataPath, 'new-ask.json');
  let choice: NewAskChoice | null = null, /** It was on since the page was loaded: what was begun then may end, though it is off now. */ mayEnd = false;
  const chosen = (): NewAskChoice => (choice ??= readNewAskChoice(path)), isOn = (): boolean => isForced() || (chosen().on ?? NEW_ASK_BY_DEFAULT);
  const status = () => ({ on: isOn(), isForced: isForced(), isKnown: isForced() || chosen().isKnown });
  const change = (part: Partial<NewAskChoice>) => {
    const next = { ...chosen(), ...part };
    try { writeNewAskChoice(path, next); } catch { throw new DesktopSectionError('failed'); }
    mayEnd ||= isOn();
    choice = next;
    return status();
  };
  const boxes = new Map<number, ReturnType<ProgramBoxSectionDeps['box']>>();
  const opened = (at = 0) => {
    // The page counts, too, but how much memory all programs together may take is not the page's to say.
    if ((!isOn() && !mayEnd) || at >= most()) throw new DesktopSectionError('unavailable');
    const one = boxes.get(at) ?? open();
    boxes.set(at, one);
    return one;
  };
  const endAll = (): void => { for (const one of boxes.values()) one.end(); };
  return {
    handlers: {
      'programBox.status': status,
      'programBox.choose': ({ on }) => change({ on }),
      'programBox.known': () => change({ isKnown: true }),
      'programBox.start': ({ box, frame }) => opened(box).start(frame),
      'programBox.step': ({ box, frame }) => opened(box).step(frame),
      // Most requests run several programs, one after the other: this box gets the page for its next one ready.
      'programBox.end': ({ box = 0 }) => { const one = boxes.get(box); one?.end(); if (isOn()) one?.getReady(); return null; },
    },
    stop: endAll,
    pageGone: () => { mayEnd = false; endAll(); },
  };
}
