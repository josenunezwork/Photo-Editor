// Runs inside Electron, started by `openBox` (boxPort.ts): the program box as the Mac app has it, reached over a socket
// that only this user's processes can open. One request at a time: an op, a length and a frame; one answer for each.

import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { totalmem } from 'node:os';
import * as nodePath from 'node:path';

import { app } from 'electron';

import { openBoxPage } from '../../src/codeBox/electron';
import { ProgramBox } from '../../src/codeBox/host';
import { boxMemoryBytes } from '../../src/sections/programBox';
import { BOX_OPS, frameReader, packed } from './boxFrames';

const [folder, address] = process.argv.slice(-2) as [string, string];
process.on('uncaughtException', (error) => { console.error(String(error.stack)); app.exit(1); });

void app.whenReady().then(() => {
  app.on('window-all-closed', () => undefined);
  const box = new ProgramBox({
    openPage: (hear, gone) => openBoxPage(folder, hear, gone),
    workerSource: () => readFileSync(nodePath.join(folder, 'worker.js'), 'utf8'),
    limits: { memoryBytes: boxMemoryBytes(totalmem()) },
  });
  const socket = connect(address);
  socket.on('data', frameReader((op, frame) => {
    if (op === BOX_OPS.end) { box.end(); return; }
    void (op === BOX_OPS.start ? box.start(frame) : box.step(frame)).then((answer) => {
      socket.write(answer.failed === null ? packed(BOX_OPS.frame, answer.frame) : packed(BOX_OPS.failed, new TextEncoder().encode(answer.failed)));
    });
  }));
  // The runner is gone, or done.
  socket.on('close', () => { box.end(); app.exit(0); });
  socket.on('error', () => app.exit(1));
});
