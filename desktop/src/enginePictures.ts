// Asks the running engine what it makes pictures with, for the Power screen. The shell only passes the answer on: what it
// saved, handed over or found on the disk says nothing sure about an engine that decides for itself.

import { request } from 'node:http';

import { DESKTOP_APP_ORIGIN, ENGINE_PICTURES_PATH, parsePicturesReport, type DesktopPicturesInUse } from '../../src/lib/platform/host/desktopBridgeContract';
import { ENGINE_HOST, ENGINE_PORT } from './engineSupervisor';

/** The engine itself answers `checking` after a second, so a longer silence is an engine too busy to say. */
const ANSWER_TIMEOUT_MS = 3_000;
const ANSWER_MAX_BYTES = 4_096;

/** `token` goes to the engine on this Mac only, as its own link gives it. */
export function askEnginePictures(token: string, options: { readonly port?: number; readonly timeoutMs?: number } = {}): Promise<DesktopPicturesInUse> {
  return new Promise(resolve => {
    const asked = request({
      host: ENGINE_HOST, port: options.port ?? ENGINE_PORT, path: ENGINE_PICTURES_PATH, method: 'GET', agent: false,
      headers: { Origin: DESKTOP_APP_ORIGIN, Authorization: `Bearer ${token}`, Accept: 'application/json' },
    }, reply => {
      let body = '';
      reply.setEncoding('utf8');
      reply.on('data', (chunk: string) => {
        body += chunk;
        if (body.length > ANSWER_MAX_BYTES) { done('unknown'); }
      });
      reply.on('end', () => { done(reply.statusCode === 200 ? read(body) : 'unknown'); });
      reply.on('error', () => { done('checking'); });
    });
    const timer = setTimeout(() => { done('checking'); }, options.timeoutMs ?? ANSWER_TIMEOUT_MS);
    const done = (answer: DesktopPicturesInUse) => { clearTimeout(timer); resolve(answer); asked.destroy(); };
    asked.on('error', () => { done('checking'); });
    asked.end();
  });
}

function read(body: string): DesktopPicturesInUse {
  try { return parsePicturesReport((JSON.parse(body) as { pictures?: unknown } | null)?.pictures) ?? 'unknown'; } catch { return 'unknown'; }
}
