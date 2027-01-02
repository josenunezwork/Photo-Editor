// `npm run ask` as a person types it, through the real box in Electron: the words that ask no model, on small drawn photos.
// It needs a Mac with the Mac app's packages (`npm --prefix desktop ci`); elsewhere it is skipped and says so, and in the gate on a Mac it fails.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import jpeg from 'jpeg-js';
import { expect, it } from 'vitest';

import { canTestBox } from '../desktop/scripts/askHarness/boxPort';

/** A change of any of these chooses this test (`scripts/test-heavy.mjs`). */
const ASK = [
  'desktop/scripts/ask/start.mjs', 'desktop/scripts/ask/askCli.ts', 'desktop/scripts/ask/askCarry.ts', 'desktop/scripts/ask/askBox.ts', 'desktop/scripts/ask/askLine.ts', 'desktop/scripts/ask/askLook.ts',
  'desktop/scripts/ask/askRecipes.ts', 'desktop/scripts/ask/askRunRecipe.ts', 'desktop/scripts/ask/askRecord.ts', 'desktop/scripts/ask/askRows.ts', 'desktop/scripts/ask/askFiles.ts', 'desktop/scripts/ask/askWords.ts', 'desktop/scripts/askHarness/boxPort.ts', 'desktop/scripts/askHarness/setCuts.ts',
];
const W = 320, H = 240;
/** A thing of one color on a light ground that is not quite even. */
function drawn(color: readonly [number, number, number]): Buffer {
  const data = Buffer.alloc(W * H * 4, 255);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data.set(x > W * 0.3 && x < W * 0.7 && y > H * 0.25 && y < H * 0.85 ? color : [206 + (x + y) % 3, 206 + y % 2, 202], (y * W + x) * 4);
  return jpeg.encode({ data, width: W, height: H }, 92).data;
}
const light = (path: string): number => { const { data } = jpeg.decode(readFileSync(path), { useTArray: true }); let sum = 0; for (let at = 1; at < data.length; at += 4) sum += data[at]!; return sum / (data.length / 4); };
const prints = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile()).map(({ name }) => `${name} ${createHash('sha256').update(readFileSync(join(folder, name))).digest('hex')}`).sort();

it.runIf(canTestBox())('look and line run in the real box, keep their record, go on, and leave the photos as they were', async () => {
  expect(ASK.filter((file) => !existsSync(file))).toEqual([]);
  const here = mkdtempSync(join(tmpdir(), 'ask-heavy-'));
  // Not spawnSync: it holds this worker, and Vitest then ends red though all went well.
  const ask = (typed: readonly string[], env: NodeJS.ProcessEnv = {}): Promise<{ readonly status: number | null; readonly out: string; readonly beside: string }> => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ASK[0]!, ...typed], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, INIT_CWD: here, ...env }, timeout: 170_000 });
    let out = '', beside = '';
    child.stdout.setEncoding('utf8').on('data', (piece: string) => { out += piece; });
    child.stderr.setEncoding('utf8').on('data', (piece: string) => { beside += piece; });
    child.once('error', reject);
    child.once('close', (status) => { resolve({ status, out, beside }); });
  });
  try {
    mkdirSync(join(here, 'photos'));
    writeFileSync(join(here, 'photos/mug.jpg'), drawn([40, 70, 170])); writeFileSync(join(here, 'photos/jar.jpg'), drawn([170, 60, 40]));
    const photos = prints(join(here, 'photos'));

    // Scenarios that use the cut-out model run sequentially beside the non-model checks, so only one graphics model runs at a time.
    await Promise.all([
      (async () => {
        const look = await ask(['look', '--in', 'photos/mug.jpg', '--out-dir', 'views']);
        expect([look.status, existsSync(join(here, 'views/mug.seen.jpg'))]).toEqual([0, true]);
        expect(JSON.parse(readFileSync(join(here, 'views/mug.look.json'), 'utf8'))).toMatchObject({ is: 'creative-gates-look', name: 'mug.jpg', seen: { file: 'mug.seen.jpg', width: W, height: H }, own: { width: W, height: H } });

        const line = ['line', 'photo.light(0.3)', '--in', 'photos/mug.jpg', '--out', 'out/mug'], first = await ask(line), run = (): { photos: { state: string; files: string[] }[] } => JSON.parse(readFileSync(join(here, 'out/mug/run.json'), 'utf8')) as ReturnType<typeof run>;
        expect([first.status, run().photos.map(({ state }) => state)]).toEqual([0, ['good']]);
        expect(first.out).toMatch(/Nobody but code looks/u);
        const made = join(here, 'out/mug', run().photos[0]!.files[0]!), before = prints(join(here, 'out/mug')).filter((one) => !one.startsWith('run.json'));
        expect(light(made)).toBeGreaterThan(light(join(here, 'photos/mug.jpg')) + 5);
        // The same command goes on: nothing is made twice.
        expect([(await ask(line)).status, prints(join(here, 'out/mug')).filter((one) => !one.startsWith('run.json'))]).toEqual([0, before]);

        // A line that is a function of the photo cuts each photo by itself, is kept under a name on a word, and runs again as a recipe.
        const cream = ['line', "(photo, knobs) => photo.find('the thing', own.box).background(knobs.ground)", '--set', 'ground=#efe9df', '--in', 'photos', '--out', 'out/cream'];
        expect((await ask(cream)).status).toBe(0);
        mkdirSync(join(here, 'shop'));
        expect((await ask(['keep', 'out/cream/recipes/proposed.recipe.json', '--as', 'cream', '--project', 'shop'])).status).toBe(0);
        const kept = ['run', 'cream', '--in', 'photos', '--out', 'out/kept', '--project', 'shop'];
        expect((await ask(kept)).status).toBe(0);
        const pictures = (folder: string): string[] => prints(join(here, folder)).filter((one) => /^.*\.jpg /u.test(one)), firstRun = pictures('out/kept');
        // The recipe gives the pictures of its line, and the same command makes nothing twice.
        expect([firstRun.length, firstRun]).toEqual([2, pictures('out/cream')]);
        expect([(await ask(kept)).status, pictures('out/kept')]).toEqual([0, firstRun]);

        // A line that stops: nothing is made, the photo is left, and the command ends with 2.
        // Single-photo `line` runs foundFirst (which uses the cut-out model), so it stays in this sequential chain.
        const bad = await ask(['line', 'photo.sparkle(1)', '--in', 'photos/mug.jpg', '--out', 'out/bad']);
        expect([bad.status, readdirSync(join(here, 'out/bad')).filter((name) => /\.jpg$/u.test(name))]).toEqual([2, []]);
        expect((await ask(['failed', '--out', 'out/bad'])).status).toBe(2);
      })(),
      (async () => {
        // Several photos at once, as rows for a program: every line of it is JSON, and the sentences go beside.
        const all = await ask(['line', 'photos.forEach((one) => one.light(0.2))', '--in', 'photos', '--out', 'out/all', '--json']), rows = all.out.trim().split('\n').map((one) => JSON.parse(one) as { is: string; state?: string; good?: number });
        expect([all.status, rows.map(({ is, state }) => [is, state]), rows.at(-1)!.good]).toEqual([0, [['photo', 'good'], ['photo', 'good'], ['sum', undefined]], 2]);

        // A wish that cannot run ends with 1 and makes nothing. No way to Claude is in reach of it here: no command, no key, and nobody at a terminal.
        const wish = await ask(['--in', 'photos/mug.jpg', '--out', 'out/wish', '--say', 'brighter', '--with', 'plan'], { PATH: '/usr/bin:/bin', ANTHROPIC_API_KEY: '' });
        expect([wish.status, existsSync(join(here, 'out/wish')) ? readdirSync(join(here, 'out/wish')).filter((name) => /\.jpg$/u.test(name)) : []]).toEqual([1, []]);

        // Neither check in this parallel branch invokes the cut-out model.
        expect(existsSync(join(here, 'out/all/.ask/cuts')) ? readdirSync(join(here, 'out/all/.ask/cuts')).filter((name) => name.endsWith('.mask')) : []).toEqual([]);
        expect(existsSync(join(here, 'out/wish/.ask/cuts')) ? readdirSync(join(here, 'out/wish/.ask/cuts')).filter((name) => name.endsWith('.mask')) : []).toEqual([]);
      })(),
    ]);
    expect(prints(join(here, 'photos'))).toEqual(photos);
  } finally { rmSync(here, { recursive: true, force: true }); }
}, 900_000);
