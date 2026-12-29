// Runs inside Electron, started by `openBox` (boxPort.ts): the program box as the Mac app has it, spoken to over
// standard input and output. One request at a time: an op, a length and a frame; one answer for each.

import { readFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import * as nodePath from 'node:path';

import { app } from 'electron';

import { openBoxPage } from '../../src/codeBox/electron';
import { ProgramBox } from '../../src/codeBox/host';
import { boxMemoryBytes } from '../../src/sections/programBox';
import { BOX_OPS, frameReader, packed } from './boxFrames';

const folder = process.argv.at(-1)!;
process.on('uncaughtException', (error) => { console.error(String(error.stack)); app.exit(1); });

void app.whenReady().then(() => {
  app.on('window-all-closed', () => undefined);
  const box = new ProgramBox({
    openPage: (hear, gone) => openBoxPage(folder, hear, gone),
    workerSource: () => readFileSync(nodePath.join(folder, 'worker.js'), 'utf8'),
    limits: { memoryBytes: boxMemoryBytes(totalmem()) },
  });
  process.stdin.on('data', frameReader((op, frame) => {
    if (op === BOX_OPS.end) { box.end(); return; }
    void (op === BOX_OPS.start ? box.start(frame) : box.step(frame)).then((answer) => {
      process.stdout.write(answer.failed === null ? packed(BOX_OPS.frame, answer.frame) : packed(BOX_OPS.failed, new TextEncoder().encode(answer.failed)));
    });
  }));
  // The runner is gone, or done.
  process.stdin.on('end', () => { box.end(); app.exit(0); });
  process.stdout.write(packed(BOX_OPS.ready));
});
