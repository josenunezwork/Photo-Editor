import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { resolveLocalMethodInvocation, type LocalMethodParameters } from '@/lib/automation/generalImage/methodInvocation';
import { encodeLocalMethodOutputs } from '@/lib/automation/generalImage/methodOutputs';
import { openCatalogueSubjectSupport, prepareCatalogueMethod } from './localMethod';

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export interface MethodRunOptions {
  readonly method: unknown; readonly input: string; readonly out: string; readonly parameters?: LocalMethodParameters;
  /** Subject hook: a directory of agent-supplied mattes named by the original file's sha256. */
  readonly mattes?: string;
}
export interface MethodRunRow {
  readonly source: string; readonly sourceSha256: string | null; readonly originalUnchanged: boolean | null;
  readonly status: 'written' | 'needs-check'; readonly failures: readonly string[];
  readonly outputs: readonly { readonly path: string; readonly sha256: string; readonly verified: true }[];
  readonly execution?: unknown;
}
export function assertMethodDestination(input: string, destination: string) {
  if (destination === input || destination.startsWith(input + sep) || input.startsWith(destination + sep)) throw new Error('Input and output must be separate.');
}
async function readOriginal(path: string, maximumBytes: number): Promise<Uint8Array> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maximumBytes) throw new Error('Source must be a regular file within the method byte limit.');
    const bytes = await file.readFile();
    if (bytes.byteLength > maximumBytes) throw new Error('Source exceeds the method byte limit.');
    return bytes;
  } finally { await file.close(); }
}
export async function verifyMethodOriginal(path: string, digest: string, maximumBytes: number) {
  if (hash(await readOriginal(path, maximumBytes)) !== digest) throw new Error('original-changed-during-run');
}
export async function writeVerified(path: string, bytes: Uint8Array, digest: string) {
  await writeFile(path, bytes, { flag: 'wx' });
  if (hash(await readFile(path)) !== digest) throw new Error('output-readback-hash-mismatch');
}
/** The only write authority is a fresh, disjoint destination. Every image runs independently and serially. */
export async function runMethodFiles(options: MethodRunOptions) {
  const invocation = await resolveLocalMethodInvocation(options.method, options.parameters);
  if ((await lstat(options.input)).isSymbolicLink()) throw new Error('Input directory must not be a symlink.');
  const input = await realpath(options.input);
  if (!(await lstat(input)).isDirectory()) throw new Error('Input must be a directory.');
  const output = resolve(options.out), destination = join(await realpath(dirname(output)), basename(output));
  assertMethodDestination(input, destination);
  const entries = (await readdir(input, { withFileTypes: true })).filter(entry => !entry.isDirectory()).map(entry => entry.name).sort();
  // mkdir without recursive refuses even an empty existing directory and any symlink at the destination.
  await mkdir(destination);
  // Subject hook: supplied mattes and the local segmenter, closed when the run ends.
  const subject = await openCatalogueSubjectSupport({ method: invocation.method, ...(options.mattes ? { matteDirectory: await realpath(options.mattes) } : {}) });
  const rows: MethodRunRow[] = [];
  try {
  for (const [index, name] of entries.entries()) {
    const path = join(input, name), outputs: MethodRunRow['outputs'][number][] = [];
    let sourceSha256: string | null = null, originalUnchanged: boolean | null = null, execution: unknown;
    try {
      const bytes = await readOriginal(path, invocation.method.artifact.limits.bytes);
      sourceSha256 = hash(bytes);
      if (!['.png', '.jpg', '.jpeg'].includes(extname(name).toLowerCase())) throw new Error('unsupported-input-format');
      const result = await prepareCatalogueMethod({ method: invocation.method, bytes, parameters: invocation.parameters, subject: subject.support });
      execution = result.receipt;
      await verifyMethodOriginal(path, sourceSha256, invocation.method.artifact.limits.bytes);
      originalUnchanged = true;
      if (result.status !== 'checks-passed') throw new Error(result.receipt.failures.join('; '));
      const encoded = await encodeLocalMethodOutputs(result.candidate, invocation.method, result.receipt);
      // Source is checked again immediately before delivery, after native encoding has yielded.
      await verifyMethodOriginal(path, sourceSha256, invocation.method.artifact.limits.bytes);
      for (const output of encoded) {
        const relative = `${String(index + 1).padStart(4, '0')}-${output.name}`;
        await writeVerified(join(destination, relative), output.bytes, output.sha256);
        outputs.push({ path: relative, sha256: output.sha256, verified: true });
      }
      await verifyMethodOriginal(path, sourceSha256, invocation.method.artifact.limits.bytes);
      rows.push({ source: name, sourceSha256, originalUnchanged, status: 'written', failures: [], outputs, execution });
    } catch (error) {
      if (sourceSha256) {
        try { await verifyMethodOriginal(path, sourceSha256, invocation.method.artifact.limits.bytes); originalUnchanged = true; }
        catch { originalUnchanged = false; }
      }
      rows.push({ source: name, sourceSha256, originalUnchanged, status: 'needs-check', failures: [error instanceof Error ? error.message : 'local-execution-failed'], outputs, execution });
    }
  }
  } finally { await subject.close(); }
  const receipt = { schema: 'local-method-files-v1', methodDigest: invocation.methodDigest, parameters: invocation.parameters,
    localOnly: true, providerRequests: 0, providerSpend: 0, count: rows.length, written: rows.filter(row => row.status === 'written').length,
    needsCheck: rows.filter(row => row.status === 'needs-check').length, rows };
  const receiptBytes = new TextEncoder().encode(JSON.stringify(receipt, null, 2) + '\n');
  await writeVerified(join(destination, 'receipt.json'), receiptBytes, hash(receiptBytes));
  return receipt;
}
