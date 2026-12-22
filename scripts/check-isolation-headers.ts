import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/*
 * Isolation is turned on in two deploys (docs/adr/0290-adr-draft-the-app-is-cross-origin-isolated-and-on-device.md). An isolated page starts only workers whose
 * script arrives with `Cross-Origin-Embedder-Policy`, and a tab keeps running the build it opened on after the host
 * rolls back. So the host must send the header on every built folder one deploy before any page asks for isolation:
 * then a rollback to that deploy still starts the newer tab's workers, and autosave and Save to Projects keep working.
 */

/**
 * Whether this build's page asks for isolation. Only the second deploy sets it (docs/DEPLOYMENT.md), and that deploy
 * sends the header once, on `/*`, which covers the folders too.
 */
export const PAGE_ISOLATED = true;

const POLICY = /^Cross-Origin-Embedder-Policy:\s*require-corp\s*$/i;
/** Any line about the header: another value, or Cloudflare Pages' `! Name`, which takes an inherited header off. */
const ANY_POLICY = /^(?:!\s*)?Cross-Origin-Embedder-Policy\s*(?::|$)/i;
/** The rules that match the page itself. */
const PAGE_RULES = ['/*', '/', '/index.html'] as const;
/**
 * Cloudflare Pages reads this many rules from `_headers` and silently ignores the rest. With the page isolated, a folder
 * whose rule is ignored still gets the embedder header from `/*`, but would lose its others (Cache-Control).
 */
export const MAX_HEADER_RULES = 100;
/** Cloudflare Pages reads header lines up to this many characters. */
export const MAX_HEADER_LINE = 2_000;

/** Each rule of a `_headers` file, path to header lines, in file order. */
export function parseHeaderRules(text: string): Map<string, string[]> {
  const rules = new Map<string, string[]>();
  let current = null as string[] | null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (/^\s/.test(line)) {
      current?.push(line.trim());
      continue;
    }
    current = rules.get(line.trim()) ?? [];
    rules.set(line.trim(), current);
  }
  return rules;
}

/** The top-level folders of a build. Every one holds scripts, and any of them may hold a worker. */
export function builtFolders(dist: string): string[] {
  return readdirSync(dist, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();
}

const count = (value: number) => value.toLocaleString('en-US');

/** Where `headers` goes past what a host reads; empty when it does not. Every built `_headers` is checked with it. */
export function checkHeaderLimits(headers: string): string[] {
  const rules = parseHeaderRules(headers);
  const errors: string[] = [];
  if (rules.size > MAX_HEADER_RULES) {
    errors.push(`_headers has ${count(rules.size)} rules; Cloudflare Pages reads the first ${count(MAX_HEADER_RULES)} and ignores the rest.`);
  }
  for (const [path, lines] of rules) {
    for (const line of [path, ...lines]) {
      if (line.length <= MAX_HEADER_LINE) continue;
      const name = line === path ? 'The rule path' : line.slice(0, Math.max(0, line.indexOf(':')));
      errors.push(`_headers: ${name} on ${path.slice(0, 80)} is ${count(line.length)} characters; Cloudflare Pages reads at most ${count(MAX_HEADER_LINE)}.`);
    }
  }
  return errors;
}

/** What is wrong with `headers` for a build with these top-level folders; empty when nothing is. */
export function checkIsolationHeaders(headers: string, folders: readonly string[], pageIsolated = PAGE_ISOLATED): string[] {
  const rules = parseHeaderRules(headers);
  const sends = (path: string) => rules.get(path)?.some((line) => POLICY.test(line)) ?? false;
  const errors = checkHeaderLimits(headers);
  if (pageIsolated) {
    if (!sends('/*')) errors.push('_headers must send Cross-Origin-Embedder-Policy: require-corp on /* when PAGE_ISOLATED is set.');
    // Hosts join a header that two matching rules set, or one rule sets twice, and a browser reads "require-corp,
    // require-corp" as no policy. `parseHeaderRules` gathers every `/*` block, so a second block counts here too.
    for (const [path, lines] of rules) {
      const times = lines.filter((line) => ANY_POLICY.test(line)).length;
      if (path !== '/*' && times > 0) errors.push(`_headers must not repeat Cross-Origin-Embedder-Policy on ${path}; /* carries it.`);
      if (path === '/*' && times > 1) errors.push(`_headers must send Cross-Origin-Embedder-Policy once on /*, not ${count(times)} times.`);
    }
    return errors;
  }
  for (const folder of folders) {
    if (!sends(`/${folder}/*`)) {
      errors.push(`_headers must send Cross-Origin-Embedder-Policy: require-corp on /${folder}/*, a folder this build `
        + 'emits. Without it a tab on a later, isolated build cannot start its workers after a rollback to this one.');
    }
  }
  for (const path of PAGE_RULES) {
    if (sends(path)) {
      errors.push(`_headers must not send Cross-Origin-Embedder-Policy on ${path} until the deploy that turns isolation on `
        + '(docs/DEPLOYMENT.md).');
    }
  }
  return errors;
}

/** Checks a written build; a build without `_headers` is for a host that ignores it. */
export function checkBuiltIsolationHeaders(dist: string): string[] {
  const path = resolve(dist, '_headers');
  return existsSync(path) ? checkIsolationHeaders(readFileSync(path, 'utf8'), builtFolders(dist)) : [];
}
