import { mkdir, open, readFile, rename, rmdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createMethodAuthoringRun, installedMethodAuthoringCatalog, type MethodAuthoringAdmission, type MethodAuthorLedger, type MethodAuthorTransport } from './methodAuthoring';
import { createOpenAIMethodAuthor } from './methodAuthoringProvider';

/** Run with vite-node --script; --admission, --out, --share-samples and --cap-micros name the reviewed grant.
 * CLI callers present the exact sample-only sharing file; whole-set folders and original paths are never accepted.
 * The default transport is OpenAI. Another recipient needs an injected transport for exactly that recipient. */
export async function runMethodAuthoringCli(args: readonly string[], environment: { OPENAI_API_KEY?: string }, author?: MethodAuthorTransport): Promise<void> {
  const value = (flag: string) => { const at = args.indexOf(flag); if (at < 0 || !args[at + 1]) throw new Error(`Required: ${flag}`); return args[at + 1]!; };
  const allowed = new Set(['--admission', '--out', '--cap-micros', '--share-samples', '--resume']);
  for (let i = 0; i < args.length; i++) {
    if (!allowed.has(args[i]!)) throw new Error('Unknown method authoring argument.');
    if (['--admission', '--out', '--cap-micros'].includes(args[i]!)) i++;
  }
  if (!args.includes('--share-samples')) throw new Error('Review the exact admission samples and use --share-samples to send them to the named recipient.');
  const admissionPath = resolve(value('--admission')), output = resolve(value('--out'));
  const bytes = await readFile(admissionPath);
  if (bytes.byteLength > 18000000) throw new Error('Method authoring admission exceeds its byte limit.');
  const supplied = JSON.parse(bytes.toString('utf8')) as MethodAuthoringAdmission;
  const installed = await installedMethodAuthoringCatalog(supplied.catalog?.referenceProfile);
  const admission: MethodAuthoringAdmission = { ...supplied, catalog: { ...installed, limits: supplied.catalog?.limits ?? installed.limits } };
  if (author ? author.recipient !== admission.recipient : admission.recipient !== 'openai') {
    throw new Error(author ? 'The admission names a different recipient than the authoring transport.'
      : 'This CLI supports only the OpenAI authoring transport. Other authoring recipients are unavailable.');
  }
  if (Number(value('--cap-micros')) !== admission.capMicros) throw new Error('The displayed cap differs from the admission.');
  if (!author && !environment.OPENAI_API_KEY) throw new Error('Method author provider unavailable.');
  const transport = author ?? createOpenAIMethodAuthor({ key: environment.OPENAI_API_KEY! });
  if (!args.includes('--resume')) await mkdir(output, { mode: 0o700 });
  const lock = join(output, '.author-lock');
  await mkdir(lock, { mode: 0o700 });
  try {
    let ledger: MethodAuthorLedger | undefined;
    if (args.includes('--resume')) ledger = JSON.parse(await readFile(join(output, 'author-ledger.json'), 'utf8')) as MethodAuthorLedger;
    const persist = async (receipt: MethodAuthorLedger) => {
      const pending = join(output, 'author-ledger.pending');
      const file = await open(pending, 'w', 0o600);
      try { await file.writeFile(JSON.stringify(receipt, null, 2) + '\n'); await file.sync(); } finally { await file.close(); }
      await rename(pending, join(output, 'author-ledger.json'));
      const directory = await open(output, 'r');
      try { await directory.sync(); } finally { await directory.close(); }
    };
    const run = createMethodAuthoringRun(admission, { persist, ledger, observeProposal: async (proposal, ordinal) => {
      await writeFile(join(output, `proposal-${ordinal}.json`), JSON.stringify(proposal, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    } });
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    try {
      const method = await run.call(transport, admission.samples, controller.signal);
      await writeFile(join(output, `method-${run.ledger().calls.length}.json`), JSON.stringify(method, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      process.stdout.write(JSON.stringify({ parsed: true, calls: run.ledger().calls.length, chargedMicros: run.ledger().calls.reduce((n, c) => n + c.chargedMicros, 0), accounting: run.ledger().calls.map(c => c.status) }) + '\n');
    } finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); }
  } finally { await rmdir(lock); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await runMethodAuthoringCli(process.argv.slice(2).filter(v => v !== '--'), process.env); }
  catch (error) { process.stderr.write(error instanceof Error ? error.message + '\n' : 'Method authoring refused.\n'); process.exitCode = 1; }
}
