import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { COMPOSITOR_PAGE_ONLY_IMPORTS, compositorPageOnlyInWorkerPass } from './compositor-page-only';

const compositorModule = resolve(import.meta.dirname, '../src/engine/Compositor.ts');
const source = readFileSync(compositorModule, 'utf8');
const plugin = compositorPageOnlyInWorkerPass();

function transform(code: string, id: string): unknown {
  const handler = plugin.transform as unknown as (this: unknown, ...rest: string[]) => unknown;
  return handler.call({ error: (message: string): never => { throw new Error(message); } }, code, id);
}

/** Bundles `entries` as Vite bundles a worker: one IIFE with every `import()` inlined. */
async function workerBundle(files: Record<string, string>): Promise<string> {
  const result = await build({
    configFile: false, logLevel: 'silent', root: '/virtual',
    plugins: [{ name: 'files', enforce: 'pre',
      resolveId: (id, importer) => id.startsWith('./') ? resolve(importer!, '..', `${id}.ts`) : id.startsWith('/virtual/') ? id : null,
      load: id => files[id] }, plugin],
    build: { write: false, minify: false, rollupOptions: { input: '/virtual/x.worker.ts', output: { format: 'iife', inlineDynamicImports: true } } },
  });
  return (Array.isArray(result) ? result[0]! : result as Extract<typeof result, { output: unknown }>).output[0].code;
}

describe('Compositor modules left out of workers', () => {
  it('replaces every first-use import on the list and leaves the type positions and other imports alone', () => {
    const { code } = transform(source, compositorModule) as { code: string };
    for (const specifier of COMPOSITOR_PAGE_ONLY_IMPORTS) {
      expect(code).toContain(`Promise.reject(new Error('${specifier} is left out of workers.'))`);
      expect(code).not.toMatch(new RegExp(`(?<!typeof )import\\('${specifier.replaceAll('.', '\\.')}'\\)(?!\\.[A-Z])`));
    }
    expect(code).toContain("typeof import('./gpuPaint')");
    expect(code).toContain("import('./gl/idleProgramWarmup')");
    expect(code.split('\n')).toHaveLength(source.split('\n').length);
    expect(transform(source, resolve(compositorModule, '../CompositorReadback.ts'))).toBeNull();
  });

  it('fails the build when Compositor stops loading a listed module on first use', () => {
    expect(() => transform(source.replaceAll("import('./gpuPaint')", "import('./gpuPainter')"), compositorModule))
      .toThrow('Compositor.ts no longer loads ./gpuPaint on first use');
  });

  it('keeps the modules out of a built worker, and fails the build when another path reaches one', async () => {
    const files: Record<string, string> = {
      '/virtual/x.worker.ts': "import { open } from './src/engine/Compositor';\nself.onmessage = () => void open();",
      '/virtual/src/engine/Compositor.ts': `export const open = () => Promise.allSettled([${COMPOSITOR_PAGE_ONLY_IMPORTS.map(name => `import('${name}')`).join(', ')}, import('./other')]);`,
      '/virtual/src/engine/other.ts': "export const other = 'other-module';",
    };
    for (const name of COMPOSITOR_PAGE_ONLY_IMPORTS) files[`/virtual/src/engine/${name.slice(2)}.ts`] = "export const body = 'page-only-body';";
    const built = await workerBundle(files);
    expect(built).toContain('other-module');
    expect(built).not.toContain('page-only-body');
    files['/virtual/src/engine/other.ts'] = "export { body as other } from './gpuPaint';";
    await expect(workerBundle(files)).rejects.toThrow('A worker reaches src/engine/gpuPaint.ts, which only the editor page uses.');
  });
});
