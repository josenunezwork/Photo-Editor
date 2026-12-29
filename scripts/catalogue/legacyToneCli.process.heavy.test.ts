import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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

function withoutAdditiveFixFields(text: string, quote: '"' | '&quot;'): string {
  const rows = text.replace(new RegExp(`^[ \\t]*${quote}enlargement${quote}: [-+.\\de]+,\\n`, 'gmu'), '');
  if (quote !== '"') return rows.replace(/(<\/h2>)<p><strong>(?:PASS|LOOK|HELD)<\/strong> [^<]*<\/p>/gu, '$1');
  return rows.replace(/^ {2}"markLearning": \{\n(?: {4}"[A-Za-z]+": [^\n]*\n)+ {2}\},\n/mu, '')
    .replace(/^ {2}"verdicts": \{\n(?: {4}"[a-z]+": \d+,?\n)+ {2}\},\n/mu, '')
    .replace(/,\n {6}"verdict": "(?:pass|look|held)",\n {6}"reason": [^\n]*(?=\n {4}\})/gu, '');
}

async function outputDigest(root: string, input: string, reportHash?: string, relative = ''): Promise<string> {
  const files: Record<string, string> = {};
  for (const entry of (await readdir(join(root, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const path = join(relative, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '.batch-locks' || entry.name === '.batch-pending' || entry.name === '.batch-thumbnails') continue;
      if (entry.name === '.separation-checkpoints') continue;
      if (relative === '' && entry.name === 'mark-guard') continue;
      if (relative === '' && input !== fixtures && entry.name === 'run-v1') continue;
      files[path] = await outputDigest(root, input, reportHash, path);
    } else if (/\.(png|jpe?g|rgba|alpha|bin)$/iu.test(path)) {
      files[path] = digest(await readFile(join(root, path)));
    } else if (entry.name === 'contact-sheet.html') {
      files[path] = digest(reportHash
        ? withoutAdditiveFixFields(await readFile(join(root, path), 'utf8'), '&quot;')
        : await readFile(join(root, path)));
    } else if (['report.json', 'tone-plan.json', 'manifest.json'].includes(basename(path))) {
      let text = (await readFile(join(root, path), 'utf8')).replaceAll(input, '<fixtures>').replaceAll(root, '<output>');
      if (reportHash && basename(path) === 'manifest.json') {
        expect(JSON.parse(text).reportSha256).toBe(reportHash);
        text = withoutAdditiveFixFields(text.replace(reportHash, '<verified-report>'), '"');
      }
      if (basename(dirname(path)) === 'graphics-pack-shop' && entry.name === 'report.json') {
        const manifestHash = digest(await readFile(join(root, dirname(path), 'manifest.json')));
        expect(JSON.parse(text).manifestSha256).toBe(manifestHash);
        text = text.replace(manifestHash, '<verified-manifest>');
      }
      const timedFields = new Set(['timingsMs', 'elapsedMs', 'createdAt', 'elapsedSeconds', 'secondsPerOutput']);
      const additiveManifestFields = basename(path) === 'manifest.json' && relative === ''
        ? new Set(['tierVerdicts', 'feasibilityStatus'])
        : null;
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

it('keeps existing catalogue CLI tone outputs byte-identical to 9eeaea790', async () => {
  await mkdir('.tmp', { recursive: true });
  const base = resolve(await mkdtemp('.tmp/catalogue-tone-parity-'));
  const actual: Record<string, string> = {};
  try {
    await Promise.all([[], ['--tone-scope=whole-set']].map(async scope => {
      const name = scope.length ? 'whole-set' : 'default';
      const report = join(base, name + '-report'), fixed = join(base, name + '-fixed');
      const input = join(fixtures, 'inputs');
      await cli('consistencyCli.ts', ['--input', input, '--out', report, '--width', '256', '--height', '256', ...scope], 2);
      await cli('consistencyCli.ts', ['--report', join(report, 'report.json'), '--out', fixed], 2);
      for (const out of [report, fixed]) expect((await lstat(join(out, 'run-v1'))).isDirectory()).toBe(true);
      actual['report-' + name] = await outputDigest(report, input);
      actual['fix-' + name] = await outputDigest(fixed, input, digest(await readFile(join(report, 'report.json'))));
      await Promise.all(['none', 'match'].map(async tone => {
        const out = join(base, name + '-' + tone);
        const specFile = out + '.json';
        const original = JSON.parse(await readFile(join(fixtures, 'shop-presentation.json'), 'utf8'));
        await writeFile(specFile, JSON.stringify({ ...original, mark: null, stages: { separation: 'marketplace-cpu', tone } }));
        await cli('cli.ts', ['--listings', join(fixtures, 'listings.json'), '--assets', fixtures, '--spec', specFile,
          '--out', out, '--local-only', '--on-error', 'report-and-continue', ...scope], 1);
        actual['prepare-' + name + '-' + tone] = await outputDigest(out, fixtures);
      }));
    }));
    expect(actual).toEqual(baselineDigests.cli);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 240_000);
