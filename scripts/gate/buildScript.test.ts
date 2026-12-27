import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { staticSteps } from '../gate.mjs';
import { BUILD_HEAP_FLAG } from './build.mjs';
import { chooseCompiler, compilerBinary, runTypecheck } from './typecheck.mjs';

const repo = resolve(import.meta.dirname, '../..');
const scripts = (JSON.parse(readFileSync(resolve(repo, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;

describe('package build script', () => {
  it('runs its typecheck stage through scripts/gate/typecheck.mjs app, then vite', () => {
    expect(scripts.build).toBe(`node scripts/gate/typecheck.mjs app && node ${BUILD_HEAP_FLAG} node_modules/vite/bin/vite.js build`);
    expect(scripts.build).not.toContain('tsc -b');
  });

  it('gives every script that builds the whole app the same memory', () => {
    const builds = Object.entries(scripts).filter(([, script]) => /vite\.js build\b/.test(script));
    expect(builds.map(([name]) => name)).toEqual(expect.arrayContaining(['build', 'build:fast']));
    for (const [name, script] of builds) expect(script, name).toContain(`node ${BUILD_HEAP_FLAG} node_modules/vite/bin/vite.js build`);
  });

  it('is still recognised by the gate, which then builds with Vite alone', () => {
    const build = staticSteps({ full: true }, scripts).find((step: { name: string }) => step.name === 'build');
    expect(build?.args).toEqual(['scripts/gate/build.mjs']);
  });

  it('honours the tsc fallback when tsgo is missing, with the same project and exit code', () => {
    const calls: string[] = [];
    const result = runTypecheck({
      root: '/repo', projects: ['app'], env: {}, log: () => {},
      exists: path => path !== compilerBinary('/repo', 'tsgo'),
      run: binary => { calls.push(binary); return 2; },
    });
    expect(calls).toEqual([compilerBinary('/repo', 'tsc')]);
    expect(result.status).toBe(2);
    expect(chooseCompiler({ project: 'app', env: {}, tsgoAvailable: false }).compiler).toBe('tsc');
  });
});
