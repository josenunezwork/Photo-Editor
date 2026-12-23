import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import baselineDigests from './fixtures/marketplace-baseline-digests.json';

const execute = promisify(execFile);
const fixtures = resolve('scripts/catalogue/fixtures');
const digest = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function cli(script: string, args: string[], expectedExit = 0): Promise<void> {
  try {
    await execute(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/' + script, ...args], { timeout: 120_000 });
  } catch (error) {
    if (expectedExit !== 0 && (error as { code?: unknown }).code === expectedExit) return;
    throw error;
  }
  expect(expectedExit).toBe(0);
}

async function outputDigest(root: string, input: string, relative = ''): Promise<string> {
  const files: Record<string, string> = {};
  for (const entry of (await readdir(join(root, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const path = join(relative, entry.name);
    if (entry.isDirectory()) {
      // The pinned digests predate recovery state. All existing outputs and reports are still included.
      if (entry.name === '.batch-locks' || entry.name === '.batch-pending' || entry.name === '.batch-thumbnails') continue;
      if (entry.name === '.separation-checkpoints') continue;
      // Prepare's mark-guard resume cache (cx/batchlogo) is keyed by the saved-Look digest, so its bytes move with every
      // settle; markGuardResumeCache.test.ts covers what a resume reads back from it.
      if (relative === '' && entry.name === 'mark-guard') continue;
      files[path] = await outputDigest(root, input, path);
    } else if (/\.(png|jpe?g|rgba|alpha|bin)$/iu.test(path)) {
      files[path] = digest(await readFile(join(root, path)));
    } else if (entry.name === 'contact-sheet.html') {
      files[path] = digest(await readFile(join(root, path)));
    } else if (['report.json', 'tone-plan.json', 'manifest.json'].includes(basename(path))) {
      let text = (await readFile(join(root, path), 'utf8')).replaceAll(input, '<fixtures>').replaceAll(root, '<output>');
      if (basename(dirname(path)) === 'graphics-pack-shop' && entry.name === 'report.json') {
        const manifestHash = digest(await readFile(join(root, dirname(path), 'manifest.json')));
        expect(JSON.parse(text).manifestSha256).toBe(manifestHash);
        text = text.replace(manifestHash, '<verified-manifest>');
      }
      const timedFields = new Set(['timingsMs', 'elapsedMs', 'createdAt', 'elapsedSeconds', 'secondsPerOutput']);
      // Additive two-tier verdict metadata on catalogue manifest rows postdates the 9eeaea790 digest pin;
      // stripping only those keys keeps every rendered image, tone plan, report and legacy manifest field byte-locked.
      const additiveManifestFields = basename(path) === 'manifest.json' && relative === ''
        ? new Set(['tierVerdicts', 'feasibilityStatus'])
        : null;
      // The source-mark guard records its failed check for the deliberately corrupt input before marketplace decoding.
      // Execution time and the caller's temporary paths vary across machines and runs.
      const normalized = input === fixtures
        ? JSON.stringify(JSON.parse(text, (key, value: unknown) =>
          timedFields.has(key) || additiveManifestFields?.has(key) ? undefined
            : additiveManifestFields && key === 'exceptions' && Array.isArray(value)
              ? value.filter(entry => !(entry.stage === 'qc' && entry.reason === 'source-mark-check-unavailable'
                && typeof entry.sourceImage === 'string' && entry.sourceImage.endsWith('SKU-020__03.png'))) : value))
        : text;
      files[path] = digest(normalized);
    }
  }
  return digest(JSON.stringify(files));
}

// Fix is not pinned: since 2026-12-22 it clears leftover backdrop patches, so its photos differ on purpose.
it('keeps existing catalogue CLI tone outputs byte-identical to 9eeaea790', async () => {
  await mkdir('.tmp', { recursive: true });
  const base = resolve(await mkdtemp('.tmp/catalogue-tone-parity-'));
  const actual: Record<string, string> = {};
  try {
    // Every scope and tone writes to its own output directory and the CLIs share no state, so the two scopes
    // run concurrently, and within a scope the two prepare runs (which only read the shared fixtures) do too.
    // Each chain keeps its own order: report, then the prepare runs.
    await Promise.all([[], ['--tone-scope=whole-set']].map(async scope => {
      const name = scope.length ? 'whole-set' : 'default';
      const report = join(base, name + '-report');
      const input = join(fixtures, 'inputs');
      await cli('consistencyCli.ts', ['--input', input, '--out', report, '--width', '256', '--height', '256', ...scope], 2);
      actual['report-' + name] = await outputDigest(report, input);
      await Promise.all(['none', 'match'].map(async tone => {
        const out = join(base, name + '-' + tone);
        const specFile = out + '.json';
        const original = JSON.parse(await readFile(join(fixtures, 'shop-presentation.json'), 'utf8'));
        await writeFile(specFile, JSON.stringify({ ...original, mark: null, stages: { separation: 'marketplace-cpu', tone } }));
        await cli('cli.ts', ['--listings', join(fixtures, 'listings.json'), '--assets', fixtures, '--spec', specFile,
          '--out', out, '--local-only', '--on-error', 'report-and-continue', ...scope], 1); // 1: the corrupt fixture is a failed photo
        actual['prepare-' + name + '-' + tone] = await outputDigest(out, fixtures);
      }));
    }));
    expect(actual).toEqual(baselineDigests.cli);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 240_000);
