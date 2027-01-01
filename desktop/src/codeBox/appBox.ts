// The program box as the app opens it, for each section that needs one: its page and its worker lie beside the sections.

import { readFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import * as nodePath from 'node:path';

import { PROGRAM_BOX_LIMITS } from '../../../src/lib/automation/programBox/programBox';
import { openBoxPage } from './electron';
import { ProgramBox } from './host';

/** A quarter of the Mac's memory at most, so that a program at its limit never pushes the app itself out. */
export const boxMemoryBytes = (total: number): number => Math.min(PROGRAM_BOX_LIMITS.memoryBytes, Math.floor(total / 4));

/** `sections`: the folder of the built sections. */
export function appBoxes(sections: string): () => ProgramBox {
  const folder = nodePath.join(sections, '..', 'codeBox');
  let source: string | null = null;
  return () => new ProgramBox({
    openPage: (hear, gone) => openBoxPage(folder, hear, gone),
    workerSource: () => (source ??= readFileSync(nodePath.join(folder, 'worker.js'), 'utf8')),
    limits: { memoryBytes: boxMemoryBytes(totalmem()) },
  });
}
