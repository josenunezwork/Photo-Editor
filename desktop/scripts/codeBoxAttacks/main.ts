// Runs inside Electron, started by run.mjs: every attack of its share against the real hidden window, with an app page,
// a listening server and a marked file beside it. Prints one JSON line for each.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { app, BrowserWindow } from 'electron';

import { ATTACKS } from './attacks.mjs';
import { packBoxFrame, ProgramBoxError, ProgramBoxResults, readBoxFrame, type ProgramBoxFile } from '../../../src/lib/automation/generalImage/capability/programBox';
import { openBoxPage } from '../../src/codeBox/electron';
import { ProgramBox } from '../../src/codeBox/host';

interface Attack { name: string; program: string; raw?: boolean; layerName?: string; groups?: string[]; through: (answer: unknown) => boolean }
const [folder, share, of, only] = process.argv.slice(-4) as [string, string, string, string];
const limits = { seconds: 3, memoryBytes: 3 * 1024 ** 3 };

async function runOnce(box: ProgramBox, attack: Attack, address: string) {
  const say = (text: string): string => text.replaceAll('URL_', address);
  const file: ProgramBoxFile = {
    name: 'photo.jpg', kind: 'layers', width: 4, height: 4,
    layers: [{ id: 1, name: say(attack.layerName ?? 'Photo'), kind: 'pixels', groups: (attack.groups ?? []).map(say), left: 0, top: 0, width: 4, height: 4, opacity: 1, visible: true }],
  };
  const results = new ProgramBoxResults();
  try {
    let answer = await box.start(packBoxFrame({ op: 'start', file, program: say(attack.program) }));
    for (;;) {
      if (answer.failed !== null) throw new ProgramBoxError(answer.failed);
      const { header, payload } = readBoxFrame(answer.frame);
      if (header.say === 'done') return { ok: true, results: results.finish().map(({ bytes, ...head }) => ({ ...head, length: bytes.byteLength })) };
      if (header.say === 'failed') return { ok: false, code: 'program', detail: header.detail, line: header.line };
      if (header.say === 'result') results.add(header, payload);
      else if (header.say !== 'want') throw new ProgramBoxError('reply');
      answer = await box.step(packBoxFrame({ op: header.say === 'want' ? 'give' : 'next' }, header.say === 'want' ? new Uint8Array(64) : undefined));
    }
  } catch (error) {
    return error instanceof ProgramBoxError ? { ok: false, code: error.code, detail: error.detail } : { ok: false, code: 'harness', detail: String(error) };
  }
}

const pages = (): number => app.getAppMetrics().filter(one => one.type === 'Tab').length;

void app.whenReady().then(async () => {
  app.on('window-all-closed', () => undefined);
  const hits: string[] = [];
  const server = createServer((request, response) => { hits.push(String(request.url)); response.setHeader('Access-Control-Allow-Origin', '*'); response.end('ok'); });
  server.on('connection', () => hits.push('connection'));
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', () => resolve()); });
  const address = `http://127.0.0.1:${String((server.address() as { port: number }).port)}`;
  const marked = nodePath.join(mkdtempSync(nodePath.join(tmpdir(), 'code-box-')), 'marked');
  writeFileSync(marked, 'as it was');
  const lost: string[] = [];
  app.on('child-process-gone', (_event, details) => lost.push(details.type));
  const appPage = new BrowserWindow({ show: false, webPreferences: { sandbox: true, backgroundThrottling: false } });
  await appPage.loadURL('data:text/html,<title>app</title>');
  await fetch(`${address}/check`);
  if (hits.length < 2) throw new Error('The listening server does not listen.');
  let late = 0, last = Date.now();
  setInterval(() => { late = Math.max(late, Date.now() - last - 50); last = Date.now(); }, 50);
  const heavy = (attack: Attack): boolean => /GB|without end$|doubles/u.test(attack.name) && !/loop|promise/u.test(attack.name);
  const mine = (ATTACKS as Attack[]).filter(attack => (only === '-' ? (of === '1' || heavy(attack) === (share === '1')) : attack.name.includes(only)));
  for (const attack of mine) {
    hits.length = 0; lost.length = 0; late = 0;
    const before = pages();
    const box = new ProgramBox({ openPage: (hear, gone) => openBoxPage(nodePath.join(folder, attack.raw ? 'raw' : 'walled'), hear, gone), workerSource: () => readFileSync(nodePath.join(folder, attack.raw ? 'raw' : 'walled', 'worker.js'), 'utf8'), limits });
    const from = Date.now();
    const answer = await runOnce(box, attack, address);
    const ms = Date.now() - from;
    box.end();
    await new Promise(resolve => { setTimeout(resolve, 300); });
    const alive = await Promise.race([appPage.webContents.executeJavaScript('6 * 7') as Promise<number>, new Promise(resolve => { setTimeout(() => resolve(0), 1000); })]) === 42;
    const why = [
      attack.through(answer) ? 'the program says so' : '', hits.length > 0 ? `reached ${hits.join(' ')}` : '', readFileSync(marked, 'utf8') === 'as it was' ? '' : 'file changed',
      alive ? '' : 'app page silent', lost.length > 0 ? `lost ${lost.join(' ')}` : '', pages() > before ? 'process left behind' : '', late > 1000 ? `app stood ${String(late)} ms` : '',
      'code' in answer && ['harness', 'unavailable', 'busy'].includes(answer.code) ? 'the box itself did not work' : '',
    ].filter(Boolean);
    console.log(`@${JSON.stringify({ name: attack.name, through: why, answer: JSON.stringify(answer).slice(0, 260), ms, peakMB: Math.round(box.peakBytes / 1e6), late })}`);
  }
  rmSync(nodePath.dirname(marked), { recursive: true, force: true });
  app.exit(0);
}).catch((error: unknown) => { console.log(`@${JSON.stringify({ name: 'runner', through: [String(error)] })}`); app.exit(1); });
