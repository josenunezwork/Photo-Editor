// Post-publish check of the LIVE offline build: would a browser that visits it now be able to install its worker?
//
// The upload succeeding does not answer that. Hosts can add scripts to the page on its way out (one-click analytics),
// minify scripts, serve an older page from an edge cache, or fail to serve the worker at all, and nobody visiting would
// be told. Everything the worker stores when it installs is compared; files fetched on first use are not.
// Usage: npx vite-node scripts/smoke-static-deployment.ts https://example.pages.dev [another address]
import { integrityOf, isPageOfBuild, readStampedBuildFiles } from './sw-build';

type Fetch = (url: URL, init: RequestInit) => Promise<Response>;

// Some hosts edit the page only for requests that look like a person's browser.
const BROWSER_HEADERS = {
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
};

const FILES_AT_ONCE = 8;

/** Null when the live page and installed files are exactly those the live worker was built with; otherwise what is wrong. */
export async function checkStaticDeployment(site: URL, fetchImplementation: Fetch = fetch): Promise<string | null> {
  const get = (url: URL, headers: Record<string, string>) =>
    fetchImplementation(url, { headers, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  const worker = await get(new URL('./sw.js', site), { 'User-Agent': BROWSER_HEADERS['User-Agent'] });
  if (worker.status !== 200) return `sw.js answered HTTP ${worker.status.toString()}.`;
  if (!/javascript/i.test(worker.headers.get('content-type') ?? '')) return 'sw.js is not served as JavaScript, so browsers refuse it.';
  const build = readStampedBuildFiles(await worker.text());
  if (!build) return 'sw.js does not list the files of a build.';
  const page = await get(site, BROWSER_HEADERS);
  if (page.status !== 200) return `The page answered HTTP ${page.status.toString()}; a redirect here also stops the worker from installing.`;
  const bytes = new Uint8Array(await page.arrayBuffer());
  if (!isPageOfBuild(new TextDecoder().decode(bytes), build)) {
    return 'The page is not one sw.js accepts for this build, so no browser can install this deploy.';
  }

  const files = Object.entries(build.install).filter(([path]) => path !== './');
  for (let index = 0; index < files.length; index += FILES_AT_ONCE) {
    const problems = await Promise.all(files.slice(index, index + FILES_AT_ONCE).map(async ([path, integrity]) => {
      const check = async () => {
        const file = await get(new URL(path, site), { 'User-Agent': BROWSER_HEADERS['User-Agent'] });
        if (file.status !== 200) return `${path} answered HTTP ${file.status.toString()}, so no browser can install this deploy.`;
        return integrityOf(new Uint8Array(await file.arrayBuffer())) === integrity ? null
          : `${path} is not the file this build shipped (does the host minify or rewrite scripts?), so no browser can install this deploy.`;
      };
      // Among hundreds of requests one dropped answer is ordinary, and a new attempt would start all of them again.
      const passed = await check().then((problem) => problem === null, () => false);
      return passed ? null : check();
    }));
    const first = problems.find((problem) => problem !== null);
    if (first) return first;
  }
  return integrityOf(bytes) === build.install['./'] ? null
    : 'The host changes the page on its way out (an analytics or "optimise HTML" feature?). Offline use still works, but people receive a page nobody reviewed. Turn the feature off.';
}

/** Edges take a moment to agree after a publish, so only the last answer counts. */
export async function smokeStaticDeployment(
  sites: readonly string[],
  { fetchImplementation = fetch as Fetch, attempts = 6, pauseMs = 10_000 } = {},
): Promise<void> {
  if (sites.length === 0) throw new Error('Give the address of the live site.');
  for (const site of sites) {
    const url = new URL(site);
    let problem = null as string | null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      problem = await checkStaticDeployment(url, fetchImplementation).catch((error: unknown) => `No answer: ${String(error)}`);
      if (problem === null) break;
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
    if (problem !== null) throw new Error(`${url.href}: ${problem}`);
  }
}

if (!process.env.VITEST) {
  const sites = [...process.argv.slice(2), process.env.DEPLOYMENT_URL, process.env.STATIC_APP_URL].filter((site): site is string => Boolean(site?.trim()));
  smokeStaticDeployment(sites).then(
    () => { console.log(`Live page, worker and installed files match at ${sites.join(', ')}.`); },
    (error: unknown) => { console.error(`Live static deployment check failed. ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; },
  );
}
