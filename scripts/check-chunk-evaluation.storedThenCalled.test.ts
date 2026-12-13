// From reviewer fable, fix-chunkcycle2 round 1: an imported function stored and then run at load time is a TDZ.
// Each case is a real TDZ when chunk alpha evaluates before beta (ReferenceError: Cannot access 'B' before
// initialization), and each passed the proof on 736109265fb4 because the imported function was "stored".
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import * as checker from './check-chunk-evaluation';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fakeBuild(sources: Record<string, string>, chunks: Record<string, { file: string; modules: string[]; imports: string[] }>): string {
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-review-'));
  roots.push(root);
  for (const [path, text] of Object.entries(sources)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const dist = join(root, 'dist');
  mkdirSync(join(dist, '.vite'), { recursive: true });
  const manifest: Manifest = {};
  for (const [key, chunk] of Object.entries(chunks)) {
    manifest[key] = { file: chunk.file, imports: chunk.imports };
    const js = join(dist, chunk.file);
    mkdirSync(dirname(js), { recursive: true });
    writeFileSync(js, '');
    const up = chunk.file.split('/').length;
    writeFileSync(`${js}.map`, JSON.stringify({ version: 3, sources: chunk.modules.map(module => `${'../'.repeat(up)}${module}`), mappings: '' }));
  }
  writeFileSync(join(dist, '.vite', 'manifest.json'), JSON.stringify(manifest));
  return dist;
}

const pair = {
  alpha: { file: 'assets/alpha-AAAAAAAA.js', modules: ['src/a.ts'], imports: ['beta'] },
  beta: { file: 'assets/beta-BBBBBBBB.js', modules: ['src/b.ts'], imports: ['alpha'] },
};

async function run(dist: string): Promise<number> {
  return checker.runChunkEvaluationCli(['--whole-manifest', dist], {}, { full: () => Promise.reject(new Error('no browser')), log: () => undefined }, [['alpha', 'beta']]);
}

describe('review fable: a stored imported function that runs while the module loads is a load-time read', () => {
  const b = "import { a } from './a';\nexport const B = 1;\nexport function build(): number { return B; }\nexport function b() { return a(); }\n";
  const cases: Record<string, string> = {
    'property then call': "import { build } from './b';\nconst defaults = { make: build };\nconst value = defaults.make();\nexport function a() { return value; }\n",
    'alias then call': "import { build } from './b';\nconst f = build;\nconst value = f();\nexport function a() { return value; }\n",
    'object passed to a call': "import { build } from './b';\nconst run = (deps: { make: () => number }) => deps.make();\nconst value = run({ make: build });\nexport function a() { return value; }\n",
    'shorthand passed to a call': "import { build } from './b';\nconst run = (deps: { build: () => number }) => deps.build();\nconst value = run({ build });\nexport function a() { return value; }\n",
    'array then map': "import { build } from './b';\nconst value = [build].map(f => f());\nexport function a() { return value.length; }\n",
    'array index call': "import { build } from './b';\nconst value = [build][0]!();\nexport function a() { return value; }\n",
  };
  for (const [name, a] of Object.entries(cases)) {
    it(name, async () => {
      expect(await run(fakeBuild({ 'src/a.ts': a, 'src/b.ts': b }, pair))).toBe(1);
    });
  }
});
