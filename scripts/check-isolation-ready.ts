// Pre-publish check for the deploy that isolates the page (docs/DEPLOYMENT.md, "Turning isolation on, and rolling
// back"). A tab opened on an isolated build starts only workers whose script carries Cross-Origin-Embedder-Policy, and
// it stays open across a rollback. So before such a build goes live, the build that is live now, the one a rollback
// would return to, must already send the header on the worker files of every folder this build uses. Otherwise
// autosave and Save to Projects fail in those tabs after a rollback.
// A folder new in this build has no script on the live site to ask for. When the live page is itself isolated, its host
// sends the header on `/*` (the build check allows it nowhere else), so a new folder is covered and passes.
// Usage: npx vite-node scripts/check-isolation-ready.ts https://example.pages.dev [--dist dist]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { builtFolders, parseHeaderRules } from './check-isolation-headers';
import { readStampedBuildFiles } from './sw-build';

type Fetch = (url: URL, init: RequestInit) => Promise<Response>;

const POLICY = /^Cross-Origin-Embedder-Policy:\s*require-corp\s*$/i;

/** Whether the build in `dist` isolates its page. */
export function isolatesPage(dist: string): boolean {
  return parseHeaderRules(readFileSync(resolve(dist, '_headers'), 'utf8')).get('/*')?.some((line) => POLICY.test(line)) ?? false;
}

/** What stops the build in `dist` from going live over the one at `site`; empty when nothing does. */
export async function checkIsolationReady(dist: string, site: URL, fetchImplementation: Fetch = fetch): Promise<string[]> {
  if (!isolatesPage(dist)) return [];
  const get = (url: URL) => fetchImplementation(url, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  let worker: Response;
  try {
    worker = await get(new URL('./sw.js', site));
  } catch (error) {
    // A first deployment: the address does not exist yet, so nothing is live and no tab can be open on it.
    if ((error as { cause?: { code?: unknown } }).cause?.code === 'ENOTFOUND') return [];
    throw error;
  }
  // Nothing is live, so no tab can be open on anything a rollback would return to.
  if (worker.status === 404) return [];
  if (worker.status !== 200) return [`The live sw.js answered HTTP ${worker.status.toString()}, so the live build cannot be checked.`];
  const live = readStampedBuildFiles(await worker.text());
  if (!live) return ['The live sw.js does not list the files of a build, so the live build cannot be checked.'];
  const sendsPolicy = (response: Response) => POLICY.test(`Cross-Origin-Embedder-Policy: ${response.headers.get('cross-origin-embedder-policy') ?? ''}`);
  const page = await get(new URL('./', site));
  await page.body?.cancel();
  const liveIsolated = page.status === 200 && sendsPolicy(page);
  const files = Object.keys({ ...live.install, ...live.onDemand });
  const errors: string[] = [];
  for (const folder of builtFolders(dist)) {
    const sample = files.find((path) => path.startsWith(`./${folder}/`) && path.endsWith('.js'));
    if (!sample) {
      if (liveIsolated) continue;
      errors.push(`The live build has no scripts in /${folder}/, so whether its host sends the header there is unknown.`);
      continue;
    }
    const response = await get(new URL(sample, site));
    await response.body?.cancel();
    if (response.status !== 200) errors.push(`${sample} on the live build answered HTTP ${response.status.toString()}.`);
    else if (!sendsPolicy(response)) {
      errors.push(`The live build sends ${sample} without Cross-Origin-Embedder-Policy: require-corp.`);
    }
  }
  return errors;
}

if (!process.env.VITEST) {
  const args = process.argv.slice(2);
  const distAt = args.indexOf('--dist');
  const dist = distAt >= 0 ? args.splice(distAt, 2)[1] ?? 'dist' : 'dist';
  const site = args[0]?.trim();
  if (!site) {
    console.error('Give the address of the live site.');
    process.exit(1);
  }
  checkIsolationReady(dist, new URL(site)).then((errors) => {
    if (errors.length === 0) {
      console.log(isolatesPage(dist) ? `The build live at ${site} sends the header on every folder this build uses.`
        : 'This build does not isolate its page; nothing to check.');
      return;
    }
    console.error([
      `Refusing to publish a build that isolates its page over the one live at ${site}:`,
      ...errors.map((error) => `- ${error}`),
      'Publish a build that sends the header on its folders (step 1 in docs/DEPLOYMENT.md) first. Otherwise a rollback',
      'stops autosave and Save to Projects in tabs left open on this build.',
    ].join('\n'));
    process.exitCode = 1;
  }, (error: unknown) => {
    console.error(`Could not check the live build at ${site}: ${String(error)}`);
    process.exitCode = 1;
  });
}
