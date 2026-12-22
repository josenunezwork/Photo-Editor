import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_DOCKER_IMAGE } from './dockerRunner';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION } from './pythonToolContext';
import { FILL_BASE_IMAGE, FILL_IMAGE, fillBuildCommands, setupFill } from './setupFill';

const ID = 'sha256:' + 'a'.repeat(64);
const FOLDER = '/repo/runtime/general-image-worker';

/** A fake runtime. `installed` images carry the fill label; a successful fill build adds `builtLabel`. */
function world(options: { up?: boolean; installed?: readonly string[]; exitCodes?: readonly number[]; builtLabel?: string } = {}) {
  const images = new Map((options.installed ?? []).map(reference => [reference, GENERAL_IMAGE_INPAINT_HELPER_REVISION as string]));
  const builds = [] as string[][], printed = [] as string[], order = [] as string[], sockets = new Set<string>();
  const run = (...args: string[]) => setupFill(args, {
    savedSocket: async () => '/saved.sock', runtimeFolder: FOLDER,
    print: line => { printed.push(line); order.push('print'); },
    command: async (_file, args) => {
      sockets.add(args[1]!);
      if (options.up === false) throw new Error('down');
      if (args.includes('version')) return '29\n';
      if (args.includes('ls')) return [...images.keys()].join('\n');
      const label = images.get(args.at(-1)!);
      if (label === undefined) throw new Error('absent');
      return `2026-12-22T00:00:00Z ${ID} ${label}\n`;
    },
    build: async args => {
      order.push('build');
      builds.push([...args]);
      const code = options.exitCodes?.[builds.length - 1] ?? 0;
      if (code === 0) images.set(args[args.indexOf('--tag') + 1]!, builds.length === 2 ? options.builtLabel ?? GENERAL_IMAGE_INPAINT_HELPER_REVISION : '');
      return code;
    },
  });
  return { run, builds, printed, order, sockets };
}

describe('engine:setup-fill', () => {
  it('says the size and source first, then builds the base and the fill image under its own tags', async () => {
    const w = world();
    expect(await w.run()).toBe(0);
    expect(w.printed.join('\n').slice(0, 200)).toContain('about 204 MB from huggingface.co');
    expect(w.order.indexOf('build')).toBeGreaterThan(1);
    expect(w.builds).toEqual(fillBuildCommands('/saved.sock', FOLDER));
    expect(w.builds.flat()).not.toContain(GENERAL_IMAGE_DOCKER_IMAGE);
    expect(w.builds[1]).toEqual(['--host', 'unix:///saved.sock', 'build', '--file', `${FOLDER}/Dockerfile.lama`, '--build-arg', `TOOLKIT_IMAGE=${FILL_BASE_IMAGE}`, '--tag', FILL_IMAGE, FOLDER]);
    expect(w.printed.at(-1)).toContain(FILL_IMAGE);
  });

  it('downloads nothing on a dry run, with no runtime, on a bad argument, or when a fill image is installed', async () => {
    const dry = world();
    expect(await dry.run('--dry-run')).toBe(0);
    const down = world({ up: false });
    expect(await down.run('--docker-socket', '/other.sock')).toBe(1);
    expect([...down.sockets]).toEqual(['unix:///other.sock']);
    const wrong = world();
    expect(await wrong.run('--force')).toBe(2);
    expect(await wrong.run('--docker-socket', 'relative.sock')).toBe(2);
    const present = world({ installed: ['gimpshop/general-image-worker:experimental-toolkit-v4-lama'] });
    expect(await present.run()).toBe(0);
    expect(present.printed.join()).toContain('experimental-toolkit-v4-lama already has the local fill model');
    for (const w of [dry, down, wrong, present]) expect(w.builds).toEqual([]);
    expect(await present.run('--rebuild')).toBe(0);
    expect(present.builds).toHaveLength(2);
  });

  it('stops at the first failed build and reports an image the engine would not use', async () => {
    const failed = world({ exitCodes: [1] });
    expect(await failed.run()).toBe(1);
    expect(failed.builds).toHaveLength(1);
    expect(failed.printed.at(-1)).toContain('exit code 1');
    const unlabelled = world({ builtLabel: 'something-else' });
    expect(await unlabelled.run()).toBe(1);
    expect(unlabelled.printed.at(-1)).toContain('will not use it');
  });

  it('matches the image files: the label the engine looks for, the stated source, and a base people have', () => {
    const file = readFileSync(new URL('../../runtime/general-image-worker/Dockerfile.lama', import.meta.url), 'utf8');
    expect(file).toContain(`ARG TOOLKIT_IMAGE=${GENERAL_IMAGE_DOCKER_IMAGE}\n`);
    expect(file).toContain(`LABEL org.gimpshop.image-worker.inpaint=${GENERAL_IMAGE_INPAINT_HELPER_REVISION}`);
    expect(file).toContain('https://huggingface.co/michaelgold/big-lama/');
  });
});
