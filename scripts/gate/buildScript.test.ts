import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { VITE_PACKAGE_BUILDS, staticSteps } from '../gate.mjs';
import { chooseCompiler, compilerBinary, runTypecheck } from './typecheck.mjs';

const repo = resolve(import.meta.dirname, '../..');
const scripts = (JSON.parse(readFileSync(resolve(repo, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;

describe('package build script', () => {
  it('runs its typecheck stage through scripts/gate/typecheck.mjs app, then vite', () => {
    expect(scripts.build).toBe('node scripts/gate/typecheck.mjs app && node node_modules/vite/bin/vite.js build');
    expect(scripts.build).not.toContain('tsc -b');
  });

  it('is still recognised by the gate, which then builds with Vite alone', () => {
    expect(VITE_PACKAGE_BUILDS.has(scripts.build)).toBe(true);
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
