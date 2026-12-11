// `vite` and the dev-only `rolldown-vite` both declare a `vite` bin, so `node_modules/.bin/vite` can link to rolldown-vite
// on a fresh install. Every root package.json script that runs Vite therefore names it by package path
// (`node node_modules/vite/bin/vite.js`), like scripts/gate/build.mjs and desktop/scripts/packagePlan.mjs do.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const VITE_BY_PATH = 'node node_modules/vite/bin/vite.js';

/** True when the command runs the bare `vite` bin: `vite` as a whole word, not vite-node, vitest, VITE_* or a path. */
function invokesBareVite(command: string): boolean {
  return /(^|[^\w/.-])vite(?![\w./-])/.test(command);
}

const scripts = (JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')) as {
  scripts: Record<string, string>;
}).scripts;

describe('package.json scripts call Vite by package path', () => {
  it('matcher flags bare vite and ignores vite-node, vitest, env names and the package path', () => {
    for (const bare of ['vite', 'tsc -b && vite build', 'vite preview', 'X=1 vite --host 127.0.0.1', 'set X=1&& vite --host 127.0.0.1', 'npx vite build']) {
      expect(invokesBareVite(bare), bare).toBe(true);
    }
    for (const ok of ['vitest run', 'vite-node scripts/x.ts', 'VITE_AGENTIC_BUILD=true npm run build', `${VITE_BY_PATH} build`, 'npm run build', 'node scripts/gate/build.mjs']) {
      expect(invokesBareVite(ok), ok).toBe(false);
    }
  });

  it('no script invokes the bare vite bin', () => {
    const bare = Object.entries(scripts).filter(([, command]) => invokesBareVite(command)).map(([name]) => name);
    expect(bare).toEqual([]);
  });

  it('the Vite-running scripts use the vite package path', () => {
    const viaPath = Object.entries(scripts).filter(([, command]) => command.includes(VITE_BY_PATH)).map(([name]) => name);
    expect(viaPath).toEqual(expect.arrayContaining(['dev', 'build', 'preview', 'dev:engine']));
    expect(Object.keys(scripts).length).toBeGreaterThan(viaPath.length);
  });
});
