/** What a set and a layered file do on a Mac that is so full that work takes minutes, a finder does not answer, and the closed box is ended. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { ProgramBoxFailureCode } from '@/lib/programBoxFailures';
import type { WordFinds } from '@/lib/segmentation/findNamedThing';

import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk } from '../pydesk/pyDesk';
import { canTestBox, lacksBox, type openBox } from './boxPort';
import { deskBoxes } from './pyDeskBoxes';
import { inRounds } from './pyDeskRounds';
import { setTools, whileItAnswers } from './pyDeskSets';
import { knowBy, standsOut } from './seenByColor.harness';

const signal = new AbortController().signal, close = (): void => undefined;

describe('on a Mac that is full', () => {
  it.runIf(canTestDesk())('goes on with the cut-outs beyond one call, and cuts each photo once', async () => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'py-busy-'))), no = (): Promise<never> => Promise.reject(new Error('Not asked here.')), know = knowBy(standsOut);
    let asked = 0, cuts = 0, goOn = close;
    const isAskedAgain = new Promise<void>((resolve) => { goOn = resolve; }), { photos } = setTools({ know: async (...given) => { cuts += 1; await isAskedAgain; return know(...given); }, close }, inRounds(500));
    const desk = await openPyDesk({ folder, tools: { name: 'slow', find: no, cutout: no, close, more: { photos: (...given) => { asked += 1; if (asked > 1) goOn(); return photos!(...given); } } } });
    try {
      const { printed, why } = await desk.run('img = np.full((90, 120, 4), 255, np.uint8); img[30:60, 40:80, :3] = (190, 40, 40)\nprint(cg.photos([img])[0].box)');
      expect([why, printed.trim(), cuts]).toEqual([null, '[40, 30, 80, 60]', 1]);
      expect(asked).toBeGreaterThan(1);
    } finally { await desk.close(); rmSync(folder, { recursive: true, force: true }); }
  });

  it('leaves a finder alone that does not answer in time, asks one that broke off and one that finds nothing each time, and only the last was heard', async () => {
    const part: Pixels = { width: 1, height: 1, data: new Uint8ClampedArray(4) }, box = { left: 0, top: 0, right: 1, bottom: 1 };
    const asks = async (ms: number, said: WordFinds | null): Promise<readonly number[]> => {
      let asked = 0;
      const answer = async (): Promise<WordFinds | null> => { asked += 1; await setTimeout(ms); return said; }, sam = whileItAnswers({ byName: answer, inBox: answer }, 40);
      await Promise.all([sam.inBox(part, box, signal), sam.byName(part, 'mug', signal), sam.inBox(part, box, signal)]);
      return [asked, sam.missed()];
    };
    expect(await asks(60, null)).toEqual([1, 3]);
    expect(await asks(0, null)).toEqual([3, 3]);
    expect(await asks(0, { outlines: [] })).toEqual([3, 0]);
  });

  it('tries again where the Mac ended the box, and says at last that it is the Mac', async () => {
    const ends = async (...codes: readonly ProgramBoxFailureCode[]): Promise<readonly [number, string]> => {
      let opened = 0;
      const box = (): ReturnType<typeof openBox> => { const failed = codes[Math.min(opened, codes.length - 1)]!; opened += 1; return Promise.resolve({ port: { start: () => Promise.resolve({ frame: null, failed }), step: () => Promise.resolve({ frame: null, failed }), end: close }, close }); };
      const why = await deskBoxes(1, box, 1).run('', {}, signal).then(() => '', (error: unknown) => (error as Error).message);
      return [opened, why];
    };
    expect(await ends('crashed', 'unavailable', 'crashed')).toEqual([3, expect.stringContaining('This Mac is so busy')]);
    expect(await ends('crashed', 'time')).toEqual([2, expect.stringContaining('It took longer')]);
    expect(await ends('input')).toEqual([1, 'program-box:input']);
  });

  it('says what to run where the packages of the box are missing, before anything is opened', () => {
    const folder = mkdtempSync(join(tmpdir(), 'no-box-'));
    try { expect(lacksBox(folder)).toContain('npm --prefix desktop ci'); } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  it('gets the program of Electron with the command that it names, for Electron fetches nothing by itself', () => {
    const { scripts } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
    expect(scripts.postinstall).toBe('node scripts/fetchElectron.mjs');
    const folder = mkdtempSync(join(tmpdir(), 'fetch-')), electron = join(folder, 'node_modules', 'electron'), install = join(electron, 'install.js');
    const step = (skip: string): number | null => spawnSync(process.execPath, [fileURLToPath(new URL('../fetchElectron.mjs', import.meta.url)), install], { env: { ...process.env, ELECTRON_SKIP_BINARY_DOWNLOAD: skip } }).status;
    try {
      mkdirSync(join(electron, 'dist'), { recursive: true });
      writeFileSync(join(electron, 'package.json'), '{"name":"electron"}');
      writeFileSync(install, "require('fs').writeFileSync(__dirname + '/path.txt', 'here')");
      expect([step('1'), lacksBox(folder)]).toEqual([0, expect.any(String)]);
      expect([step(''), lacksBox(folder)]).toEqual([0, null]);
      writeFileSync(install, 'process.exit(1)');
      expect(step('')).toBe(1);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  it('lets a test of the box be skipped only outside the gate, and off a Mac', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(close), lacks = 'No packages here.';
    try {
      for (const name of ['GATE_BASE', 'CI', 'PYDESK_REQUIRED']) vi.stubEnv(name, '');
      expect([canTestBox(null, 'darwin'), canTestBox(lacks, 'darwin')]).toEqual([true, false]);
      expect(warn).toHaveBeenLastCalledWith(`SKIPPED: ${lacks}`);
      for (const [name, value] of [['GATE_BASE', 'HEAD~1'], ['CI', 'true']] as const) {
        vi.stubEnv(name, value);
        expect(() => canTestBox(lacks, 'darwin')).toThrow(lacks);
        expect(canTestBox(lacks, 'linux')).toBe(false);
        vi.stubEnv(name, '');
      }
    } finally { vi.unstubAllEnvs(); warn.mockRestore(); }
  });
});
