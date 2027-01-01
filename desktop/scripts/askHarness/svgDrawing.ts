/** Draws an SVG on the app's side of the desk's lock, each in a closed window of its own that ends with it (svgInElectron.ts). */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MOST_CLEAN_LETTERS, MOST_SVG_LETTERS, SVG_FAILS, type SvgAsked, type SvgDrawn, type SvgPicture } from './svgFrames';

/** The window ends itself long before; this is for one that did not even open. */
const MOST_MS = 60_000, ROOT = join(import.meta.dirname, '../../..');

/** Throws where the window cannot be opened at all. */
export async function drawSvg(asked: SvgAsked, signal?: AbortSignal): Promise<SvgDrawn> {
  if (asked.text.length > (asked.isClean ? MOST_CLEAN_LETTERS : MOST_SVG_LETTERS)) return { why: 'It is larger than 2 MB. Save it without the photos in it, or as a PNG.' };
  const need = createRequire(join(ROOT, 'desktop/package.json')), electron = need('electron') as unknown as string, { build } = need('esbuild') as typeof import('esbuild'), folder = mkdtempSync(join(tmpdir(), 'svg-'));
  try {
    const made = { bundle: true, logLevel: 'silent', absWorkingDir: ROOT, define: { 'import.meta.env.DEV': 'false' } } as const;
    await Promise.all([
      build({ ...made, entryPoints: [join(import.meta.dirname, 'svgInElectron.ts')], platform: 'node', format: 'cjs', external: ['electron'], outfile: join(folder, 'main.js') }),
      build({ ...made, entryPoints: [join(import.meta.dirname, 'svgInPage.ts')], platform: 'browser', format: 'iife', target: 'chrome140', outfile: join(folder, 'page.js') }),
    ]);
    writeFileSync(join(folder, 'package.json'), '{"name":"svg-drawing","main":"main.js"}');
    writeFileSync(join(folder, 'asked.json'), JSON.stringify(asked));
    const child = spawn(electron, [folder, `--user-data-dir=${join(folder, 'data')}`, join(folder, 'asked.json'), join(folder, 'page.js')], { stdio: ['pipe', 'pipe', 'ignore'] }), pieces: Buffer[] = [];
    const stop = (): void => { child.kill('SIGKILL'); }, timer = setTimeout(stop, MOST_MS);
    signal?.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', (piece: Buffer) => { pieces.push(piece); });
    child.stdin.on('error', () => undefined);
    await new Promise<void>((done, fail) => { child.once('close', () => { done(); }); child.once('error', fail); }).finally(() => { clearTimeout(timer); signal?.removeEventListener('abort', stop); });
    signal?.throwIfAborted();
    const all = Buffer.concat(pieces), end = all.indexOf(10);
    if (end < 0) throw new Error('The window that draws an SVG did not open.');
    const head = JSON.parse(all.toString('utf8', 0, end)) as { readonly why: string } | Omit<SvgPicture, 'data'>;
    if ('why' in head) return head;
    const data = new Uint8Array(all.subarray(end + 1));
    return data.length === head.width * head.height * 4 ? { ...head, data } : { why: SVG_FAILS.ended };
  } finally { rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); }
}
