import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { chooseBuilder, ROLLDOWN_BY_DEFAULT, viteBin } from './build.mjs';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

/** A throwaway project whose node_modules holds the named packages, each declaring a `vite` bin. */
function project(packages: Array<'vite' | 'rolldown-vite'>) {
  const root = mkdtempSync(join(tmpdir(), 'rolldown-build-'));
  roots.push(root);
  for (const name of packages) {
    mkdirSync(join(root, 'node_modules', name, 'bin'), { recursive: true });
    writeFileSync(join(root, 'node_modules', name, 'package.json'), JSON.stringify({ name, bin: { vite: 'bin/vite.js' } }));
    writeFileSync(join(root, 'node_modules', name, 'bin', 'vite.js'), '');
  }
  // Both packages declare a `vite` bin, so this shared link points at whichever installed last.
  if (packages.length) {
    mkdirSync(join(root, 'node_modules', '.bin'), { recursive: true });
    writeFileSync(join(root, 'node_modules', '.bin', 'vite'), '');
  }
  return root;
}

describe('gate build builder choice', () => {
  it('resolves each package by its own path, not the shared node_modules/.bin/vite link', () => {
    const root = project(['vite', 'rolldown-vite']);
    expect(viteBin(root, 'vite')).toBe(resolve(root, 'node_modules/vite/bin/vite.js'));
    expect(viteBin(root, 'rolldown-vite')).toBe(resolve(root, 'node_modules/rolldown-vite/bin/vite.js'));
  });

  it('GATE_ROLLDOWN picks the rolldown-vite or the Vite binary', () => {
    const root = project(['vite', 'rolldown-vite']);
    expect(chooseBuilder({ GATE_ROLLDOWN: '1' }, root)).toMatchObject({ name: 'rolldown-vite', bin: resolve(root, 'node_modules/rolldown-vite/bin/vite.js') });
    expect(chooseBuilder({ GATE_ROLLDOWN: '0' }, root)).toMatchObject({ name: 'vite', bin: resolve(root, 'node_modules/vite/bin/vite.js') });
    expect(chooseBuilder({ GATE_ROLLDOWN: '1', GATE_NATIVE_TOOLS: '0' }, root)).toMatchObject({ name: 'vite' });
    expect(chooseBuilder({}, root).name).toBe(ROLLDOWN_BY_DEFAULT ? 'rolldown-vite' : 'vite');
  });

  it('falls back to Vite when rolldown-vite is missing', () => {
    const root = project(['vite']);
    const choice = chooseBuilder({ GATE_ROLLDOWN: '1' }, root);
    expect(choice).toMatchObject({ name: 'vite', bin: resolve(root, 'node_modules/vite/bin/vite.js') });
    expect(choice.note).toContain('falling back');
  });

  it('reports a missing Vite as no binary', () => {
    expect(chooseBuilder({}, project([])).bin).toBeNull();
  });
});
