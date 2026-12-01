import { batchWrite } from './batchJournal';
import { fixCatalogue, reportCatalogue, worker } from './consistencyIO';

export const CONSISTENCY_USAGE = `npm run catalogue:consistency -- --input DIR --out NEW_DIR [--width 1200 --height 1200 --margin 0.075] [--tone-scope=whole-set | --tone-anchors=hardware] [--comparable-views FILE]
npm run catalogue:fix -- --report REPORT_DIR/report.json --out NEW_DIR
npm run catalogue:fix -- --input DIR --out NEW_DIR --remove-shared-overlay
Groups use product subfolders or filenames such as SKU_1.jpg and SKU_2.jpg; PNG/JPEG, no symlinks.
Comparable views use a JSON array of { "path": "SKU_1.jpg", "view": "front", "finish": "matte" } rows with paths relative to DIR.
Report: measured JSON, HTML contact sheet, per-image time and peak RSS.
Fix: bounded local corrections, new PNG files, exact manifest, before/after sheet.
Shared overlay removal takes PNG/JPEG files directly in DIR. It uses repeated bottom-right artwork,
writes native-size PNGs for removals and copies abstentions byte-for-byte into images/.
Hardware mode corrects tone on the source grid and preserves source framing and dimensions.
Destinations must be separate from originals. Use --resume to verify and continue a run.
Use --on-error report-and-continue or --on-error fail to override partial-run exit status.
No network or model calls. Exit 0 complete, 2 partial/withheld, 1 usage/fatal.`;
async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help')) { process.stdout.write(CONSISTENCY_USAGE + '\n'); return; }
  if (argv[0] === '--worker') {
    let input = ''; for await (const chunk of process.stdin) input += String(chunk);
    const work = JSON.parse(input) as Parameters<typeof worker>[0];
    const { result, files } = await worker(work);
    for (const { path, bytes } of files) await batchWrite(work.out, path, bytes);
    process.stdout.write(JSON.stringify(result)); return;
  }
  const options = new Map<string, string>();
  let resume = false;
  let onError: 'report-and-continue' | 'fail' | undefined;
  let wholeSet = false;
  let removeSharedOverlay = false;
  let toneAnchors: 'off' | 'hardware' | undefined;
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]!;
    if (key === '--on-error') {
      const policy = argv[++i];
      if (onError || (policy !== 'report-and-continue' && policy !== 'fail')) throw new Error('Unknown or repeated --on-error policy');
      onError = policy;
      continue;
    }
    if (key === '--resume' && !resume) { resume = true; continue; }
    if (key === '--remove-shared-overlay' && !removeSharedOverlay) { removeSharedOverlay = true; continue; }
    if (key === '--tone-scope=whole-set' && !wholeSet) { wholeSet = true; continue; }
    if (key.startsWith('--tone-anchors=')) {
      const mode = key.slice('--tone-anchors='.length);
      if (toneAnchors || (mode !== 'off' && mode !== 'hardware')) throw new Error('Invalid or repeated --tone-anchors');
      toneAnchors = mode;
      continue;
    }
    const value = argv[++i];
    if (!['--input', '--report', '--out', '--width', '--height', '--margin', '--comparable-views'].includes(key) || options.has(key) || !value || value.startsWith('--')) throw new Error('Unknown, repeated or missing argument: ' + key);
    options.set(key, value);
  }
  if (wholeSet && toneAnchors === 'hardware') throw new Error('Hardware anchors cannot be combined with whole-set tone');
  if (wholeSet && options.has('--comparable-views')) throw new Error('Comparable views cannot be combined with whole-set tone');
  const out = options.get('--out');
  if (!out) throw new Error('--out required');
  if (removeSharedOverlay) {
    const input = options.get('--input');
    if (!input || options.size !== 2 || wholeSet || toneAnchors) throw new Error('Shared overlay removal accepts only --input and --out');
    const { removeSharedCatalogueOverlays } = await import('./sharedOverlayIO');
    const result = await removeSharedCatalogueOverlays(input, out, resume);
    process.stdout.write(JSON.stringify(result) + '\n');
    if (onError === 'fail' && (result.failed || result.abstained)) process.exitCode = 2;
    return;
  }
  if (options.has('--report')) {
    if (options.size !== 2 || wholeSet || toneAnchors) throw new Error('Fix accepts only --report and --out; target policy comes from report');
    const result = await fixCatalogue(options.get('--report')!, out, resume);
    process.stdout.write(JSON.stringify(result) + '\n');
    if (onError !== 'report-and-continue' && (result.withheld || result.partial)) process.exitCode = 2;
  } else {
    if (!options.has('--input')) throw new Error('--input required');
    const result = await reportCatalogue(options.get('--input')!, out, { width: Number(options.get('--width') ?? 1200), height: Number(options.get('--height') ?? 1200), margin: Number(options.get('--margin') ?? 0.075) }, wholeSet ? 'whole-set' : 'product-groups', toneAnchors === 'hardware', resume, options.get('--comparable-views'));
    process.stdout.write(JSON.stringify(result) + '\n');
    if (onError !== 'report-and-continue' && result.errors) process.exitCode = 2;
  }
}
main().catch(error => { process.stderr.write(String(error) + '\n'); process.exitCode = 1; });
