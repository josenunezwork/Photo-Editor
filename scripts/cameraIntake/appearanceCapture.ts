import { fork } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { isRecord } from '@/lib/guards';
import { sha256 } from '../graphicsPack/contract';
import { refuse } from './contract';
import { admitAppearance, type AppearanceAdmission } from './appearanceAdmission';

export interface Renderer { browser: string; version: string; executableSha256: string; playwright: string; platform: string; arch: string; flags: string[]; workerSha256: string }
export interface Capture { width: number; height: number; data: Uint8Array; renderer: Renderer }
const worker = fileURLToPath(new URL('./appearanceWorker.mjs', import.meta.url));

/** A fixed child owns Chromium's pipe transport; its process group cannot outlive the task deadline. */
export async function captureAppearance(bytes: Buffer, assumeSrgb: boolean, expected: AppearanceAdmission): Promise<Capture> {
  if (!['darwin', 'linux'].includes(process.platform)) refuse('appearance-platform-not-qualified');
  if (JSON.stringify(admitAppearance(bytes, assumeSrgb)) !== JSON.stringify(expected)) refuse('capture-admission-changed');
  const width = expected.orientation >= 5 ? expected.height : expected.width, height = expected.orientation >= 5 ? expected.width : expected.height;
  const workerSha256 = sha256(await readFile(worker));
  return new Promise((resolve, reject) => {
    const env = Object.fromEntries(['HOME', 'TMPDIR', 'TMP', 'TEMP', 'PATH', 'LANG', 'LC_ALL', 'TZ'].flatMap(k => process.env[k] === undefined ? [] : [[k, process.env[k]!]]));
    env.DEBUG = 'pw:browser'; env.DEBUG_COLORS = '0';
    const child = fork(worker, [], { detached: true, serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'], env, execArgv: ['--max-old-space-size=768'] });
    let result: Capture | null = null, finished = false, browserPid: number | null = null, confirmedPid: number | null = null, registered = false, logBytes = 0, logLine = '';
    const kill = (): void => {
      for (const pid of [browserPid, child.pid]) if (pid) try { process.kill(-pid, 'SIGKILL'); } catch { /* The owned group may already have exited. */ }
    };
    const finish = (ok: boolean): void => {
      if (finished) return; finished = true; clearTimeout(timer); kill();
      const end = performance.now() + 5000;
      const absent = (): boolean => [browserPid, child.pid].every(pid => {
        if (!pid) return true;
        try { process.kill(-pid, 0); return false; } catch (e) { return isRecord(e) && e.code === 'ESRCH'; }
      });
      const settle = (): void => {
        if (!absent() && performance.now() < end) { setTimeout(settle, 20); return; }
        if (ok && result && absent()) resolve(result); else reject(new Error('appearance-worker-failed-or-timeout'));
      };
      settle();
    };
    const timer = setTimeout(() => finish(false), 45_000);
    child.on('error', () => finish(false));
    const acknowledge = (): void => {
      if (!browserPid || !confirmedPid || registered || finished) return;
      if (browserPid !== confirmedPid) { finish(false); return; }
      registered = true; child.send('owned', error => { if (error) finish(false); });
    };
    // The pinned launcher's public DEBUG stream reports spawn identity before its protocol handshake.
    child.stderr!.on('data', (chunk: Buffer) => {
      logBytes += chunk.length;
      if (logBytes > 1024 * 1024) { finish(false); return; }
      logLine += chunk.toString('utf8');
      const lines = logLine.split('\n'); logLine = lines.pop()!;
      for (const line of lines) {
        const match = /\bpw:browser <launched> pid=(\d+)(?:\s|$)/u.exec(line);
        if (!match) continue;
        const pid = Number(match[1]);
        if (browserPid || !Number.isSafeInteger(pid) || pid < 2 || pid === process.pid || pid === child.pid) { finish(false); return; }
        browserPid = pid;
        if (finished) kill(); else acknowledge();
      }
    });
    child.on('message', (message: unknown) => {
      if (isRecord(message) && message.kind === 'browser-ready') {
        if (confirmedPid || typeof message.pid !== 'number' || !Number.isSafeInteger(message.pid) || message.pid < 2 || message.pid === process.pid || message.pid === child.pid || finished) { finish(false); return; }
        confirmedPid = message.pid; acknowledge(); return;
      }
      if (result || !isRecord(message) || message.deniedNetworkAttempts !== 0 || !Buffer.isBuffer(message.pixels)
        || !registered || message.pixels.length !== width * height * 4 || !isRecord(message.renderer)) { finish(false); return; }
      const r = message.renderer;
      if (r.browser !== 'pinned-chromium' || typeof r.version !== 'string' || typeof r.executableSha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(r.executableSha256)
        || typeof r.playwright !== 'string' || r.platform !== process.platform || r.arch !== process.arch || !Array.isArray(r.flags)
        || !r.flags.every((v: unknown) => typeof v === 'string')) { finish(false); return; }
      result = { width, height, data: message.pixels, renderer: { browser: r.browser, version: r.version, executableSha256: r.executableSha256,
        playwright: r.playwright, platform: process.platform, arch: process.arch, flags: r.flags as string[], workerSha256 } };
    });
    child.on('exit', code => finish(code === 0));
    child.send({ bytes, width, height }, error => { if (error) finish(false); });
  });
}
