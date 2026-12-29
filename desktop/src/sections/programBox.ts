// The `programBox` section: a closed process for a program that Ask wrote, on one file at a time. Off unless the app was
// started with `--program-box`; the app's page can ask whether it is on, and cannot turn it on. When it is off, nothing
// of it is opened or read. What may and may not happen: docs/adr/draft-codebox.md.

import { readFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import * as nodePath from 'node:path';

import { PROGRAM_BOX_LIMITS } from '../../../src/lib/automation/generalImage/capability/programBox';
import { openBoxPage } from '../codeBox/electron';
import { ProgramBox } from '../codeBox/host';
import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';

export const PROGRAM_BOX_SWITCH = 'program-box';

export interface ProgramBoxSectionDeps {
  readonly on: () => boolean;
  readonly box: () => Pick<ProgramBox, 'start' | 'step' | 'end'>;
}

/** A quarter of the Mac's memory at most, so that a program at its limit never pushes the app itself out. */
export const boxMemoryBytes = (total: number): number => Math.min(PROGRAM_BOX_LIMITS.memoryBytes, Math.floor(total / 4));

function electronDeps(): ProgramBoxSectionDeps {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- electron is external to the section bundle.
  const { app } = require('electron') as typeof import('electron');
  const folder = nodePath.join(__dirname, '..', 'codeBox');
  let source: string | null = null;
  return {
    on: () => app.commandLine.hasSwitch(PROGRAM_BOX_SWITCH),
    box: () => new ProgramBox({
      openPage: (hear, gone) => openBoxPage(folder, hear, gone),
      workerSource: () => (source ??= readFileSync(nodePath.join(folder, 'worker.js'), 'utf8')),
      limits: { memoryBytes: boxMemoryBytes(totalmem()) },
    }),
  };
}

export function createSection(_context: SectionContext, deps?: ProgramBoxSectionDeps): DesktopSection {
  const { on, box: open } = deps ?? electronDeps();
  let box: ReturnType<ProgramBoxSectionDeps['box']> | null = null;
  const opened = () => {
    if (!on()) throw new DesktopSectionError('unavailable');
    return (box ??= open());
  };
  const end = (): null => { box?.end(); return null; };
  return {
    handlers: {
      'programBox.status': () => ({ on: on() }),
      'programBox.start': ({ frame }) => opened().start(frame),
      'programBox.step': ({ frame }) => opened().step(frame),
      'programBox.end': end,
    },
    stop: () => { end(); },
    pageGone: () => { end(); },
  };
}
