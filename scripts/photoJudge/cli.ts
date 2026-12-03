import { resolve } from 'node:path';
import { judge, type Options } from './pipeline';
async function main() {
  const args = process.argv.slice(2), options: Options = { library: 'tests/fixtures/photos', out: resolve('.artifacts/photo-judge', new Date().toISOString().replace(/[:.]/g, '-')) };
  if (args.includes('--help')) { console.log('photos:judge --library <dir> [--list <file>] [--out <fresh dir>] [--limit N] [--match <glob>] [--concurrency 1–3]\nLocal PNG/JPEG/WebP photos in Chromium, no provider requests, unkept Ask drafts. Use --list to name photos in the repository fixture tree. Empty library skips successfully; unsupported AVIF files are reported once and skipped.'); return; }
  for (let i = 0; i < args.length; i++) {
    const key = args[i], value = args[++i];
    if (!['--library', '--list', '--out', '--limit', '--match', '--concurrency'].includes(key!) || !value || value.startsWith('--')) throw Error('Unknown option or missing value: ' + key);
    if (key === '--limit') { if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw Error('--limit must be a positive integer'); options.limit = Number(value); }
    else if (key === '--concurrency') { if (!/^[1-3]$/.test(value)) throw Error('--concurrency must be 1–3'); options.concurrency = Number(value); }
    else if (key === '--library') options.library = value;
    else if (key === '--list') options.list = value;
    else if (key === '--out') options.out = value;
    else options.match = value;
  }
  await judge(options);
}
main().catch(error => { console.error(String(error)); process.exitCode = 1; });
