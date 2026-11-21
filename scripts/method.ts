import { readFile } from 'node:fs/promises';
import { hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import {
  GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET,
  GENERAL_IMAGE_METHOD_PORTABLE_FILE_MAX_BYTES,
} from '@/lib/automation/generalImage/methodJsonBudgets';
import { runMethodFiles } from './catalogue/methodRun';
import { escalateMethodRun } from './catalogue/methodEscalate';
import { writeMethodProofSheet } from './catalogue/proofSheet';
import type { LocalMethodParameters } from '@/lib/automation/generalImage/methodInvocation';

function parsePortableMethodJsonBytes(methodBytes: Uint8Array): unknown {
  if (methodBytes.length > GENERAL_IMAGE_METHOD_PORTABLE_FILE_MAX_BYTES) {
    throw new Error('Method file exceeds the size limit.');
  }
  const text = Buffer.from(methodBytes.buffer, methodBytes.byteOffset, methodBytes.byteLength).toString('utf8');
  if (!hasNoDuplicateJsonKeys(text, GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET.maxDepth)) {
    throw new Error('Method file contains invalid JSON or duplicate keys.');
  }
  return JSON.parse(text);
}

const usage = 'npm run method -- run --method FILE --in DIR --out DIR [--parameters JSON] [--resume] [--jobs N] [--mattes DIR] [--subject-map FILE] [--brand-marks auto|off] [--proof-sheet FILE] [--escalate --image-cost-micros N [--yes]]\nnpm run method -- proof-sheet --method FILE --in DIR --out DIR --file FILE [--photos written|all] [--pairs-per-page 6|12]\nLocal PNG/JPEG/WebP inputs, including nested product folders. No providers. --mattes holds mattes named <sha256 of the source file>.png; methods can use the installed local SAM 3.1 runtime in the engine settings. --subject-map maps input paths or original SHA-256 hashes to product nouns, takes SHA-256 matches first, and rejects unmatched keys. --brand-marks learns shared corner marks from the input set (needs at least three different photos) by default (auto), or disables mark learning with off (recorded in receipt.json). Inputs and existing outputs are never overwritten.\nWrites PNG, native .gimpshop, durable rows.ndjson, needs-check drafts and verified receipt.json; --proof-sheet (or proof-sheet --file) writes a before/after .pdf, .png, or .jpg proof sheet. Jobs default to the available CPU and memory capacity. Use --jobs 1 for serial execution or --jobs N to lower the limit. Also writes exceptions.json: each needs-check photo with its failed check and measured value. --escalate prints one planned engine request per exception under the per-photo cap --image-cost-micros (micro-dollars) and the total, and sends nothing; --yes also writes engine-queue.json for the engine command line, which still sends nothing by itself. Exit 0: all written; 2: needs-check entries; 1: invalid invocation or fatal delivery failure.';
async function main() {
  const args = process.argv.slice(2).filter(arg => arg !== '--');
  if (args.includes('--help')) { console.log(usage); return; }
  const subcommand = args.shift();
  if (subcommand === 'proof-sheet') {
    const flags = new Map<string, string>();
    while (args.length) {
      const key = args.shift()!;
      const value = args.shift();
      if (!['--method', '--in', '--out', '--file', '--photos', '--pairs-per-page'].includes(key) || flags.has(key) || !value) throw new Error(usage);
      flags.set(key, value);
    }
    if (!flags.has('--method') || !flags.has('--in') || !flags.has('--out') || !flags.has('--file')) throw new Error(usage);
    const methodBytes = await readFile(flags.get('--method')!);
    const parsedProofMethod = parsePortableMethodJsonBytes(methodBytes);
    const pairs = flags.has('--pairs-per-page') ? Number(flags.get('--pairs-per-page')) : 12;
    if (pairs !== 6 && pairs !== 12) throw new Error(usage);
    const photos = flags.get('--photos') ?? 'all';
    if (photos !== 'written' && photos !== 'all') throw new Error(usage);
    const summary = await writeMethodProofSheet({
      method: parsedProofMethod,
      input: flags.get('--in')!,
      out: flags.get('--out')!,
      file: flags.get('--file')!,
      photos,
      pairsPerPage: pairs,
    });
    console.log(JSON.stringify({ type: 'proof-sheet', ...summary }));
    return;
  }
  if (subcommand !== 'run') throw new Error(usage);
  const flags = new Map<string, string>();
  while (args.length) {
    const key = args.shift()!;
    if (['--resume', '--escalate', '--yes'].includes(key) && !flags.has(key)) { flags.set(key, 'true'); continue; }
    const value = args.shift();
    if (!['--method', '--in', '--out', '--parameters', '--jobs', '--mattes', '--subject-map', '--brand-marks', '--proof-sheet', '--image-cost-micros'].includes(key) || flags.has(key) || !value) throw new Error(usage);
    flags.set(key, value);
  }
  if (!flags.has('--method') || !flags.has('--in') || !flags.has('--out')) throw new Error(usage);
  // The cap is checked before any photo is processed, so a bad escalation flag never costs a full local run.
  const cap = flags.has('--image-cost-micros') ? Number(flags.get('--image-cost-micros')) : null;
  if ((flags.has('--escalate') && (cap === null || !Number.isSafeInteger(cap) || cap <= 0 || cap > 100_000_000))
    || (!flags.has('--escalate') && (flags.has('--yes') || cap !== null))) throw new Error(usage);
  const methodBytes = await readFile(flags.get('--method')!);
  const parsedMethod: unknown = parsePortableMethodJsonBytes(methodBytes);
  const rawParamsText = flags.get('--parameters') ?? '{}';
  if (!hasNoDuplicateJsonKeys(rawParamsText, 4)) throw new Error('Parameters must be a scalar JSON object.');
  const rawParameters: unknown = JSON.parse(rawParamsText);
  if (!rawParameters || typeof rawParameters !== 'object' || Array.isArray(rawParameters)
    || Object.values(rawParameters).some(v => typeof v !== 'string' && typeof v !== 'boolean' && (typeof v !== 'number' || !Number.isFinite(v)))) throw new Error('Parameters must be a scalar JSON object.');
  const brandMarksFlag = flags.get('--brand-marks');
  if (brandMarksFlag !== undefined && brandMarksFlag !== 'auto' && brandMarksFlag !== 'off') {
    throw new Error('--brand-marks accepts only "auto" or "off". Brand marks are learned from the input set (at least three different photos).');
  }
  const receipt = await runMethodFiles({ method: parsedMethod, input: flags.get('--in')!, out: flags.get('--out')!, parameters: rawParameters as LocalMethodParameters,
    resume: flags.has('--resume'),
    ...(flags.has('--jobs') ? { jobs: Number(flags.get('--jobs')) } : {}),
    ...(flags.has('--mattes') ? { mattes: flags.get('--mattes')! } : {}),
    ...(flags.has('--subject-map') ? { subjectMap: flags.get('--subject-map')! } : {}),
    ...(brandMarksFlag !== undefined ? { brandMarks: brandMarksFlag } : {}),
    onProgress: progress => { console.log(JSON.stringify({ type: 'photo', ...progress })); },
  });
  console.log(JSON.stringify({ methodDigest: receipt.methodDigest, count: receipt.count, written: receipt.written, needsCheck: receipt.needsCheck, brandMarks: receipt.brandMarks, providerRequests: 0, providerSpend: 0 }));
  if (flags.has('--proof-sheet')) {
    const summary = await writeMethodProofSheet({
      method: parsedMethod,
      input: flags.get('--in')!,
      out: flags.get('--out')!,
      file: flags.get('--proof-sheet')!,
      rows: receipt.rows,
    });
    console.log(JSON.stringify({ type: 'proof-sheet', ...summary }));
  }
  if (flags.has('--escalate')) {
    const method = parsedMethod;
    const name = method && typeof method === 'object' && 'name' in method && typeof method.name === 'string' ? method.name : 'Apply the project method';
    const { plan, queue } = await escalateMethodRun({ input: flags.get('--in')!, out: flags.get('--out')!, receipt, goal: name, perPhotoCapMicros: cap!, yes: flags.has('--yes') });
    console.log(JSON.stringify({ type: 'escalation-plan', recipient: 'engine', photos: plan?.requests.length ?? 0, perPhotoCapMicros: cap, totalCapMicros: plan?.totalCapMicros ?? 0,
      requests: plan?.requests ?? [], sent: 0, queue, ...(plan && !queue ? { next: 'Add --yes to write engine-queue.json.' } : {}) }));
  }
  process.exitCode = receipt.needsCheck ? 2 : 0;
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Method run failed.'); process.exitCode = 1; });
