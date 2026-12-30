import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { linkCheckedFiles, runInstructionDocChecks, trackedFiles } from './docs-check/run';
import { sameNameFailures } from './docs-check/sameNameFiles';

const root = fileURLToPath(new URL('../', import.meta.url));

async function docsMarkdownFiles(): Promise<string[]> {
  const entries = await readdir(resolve(root, 'docs'), { encoding: 'utf8', recursive: true });
  return entries
    .map((entry) => `docs/${entry.split(sep).join('/')}`)
    .filter((entry) => entry.endsWith('.md'))
    .sort();
}

export const MAINTAINED_ROOT_GUIDES = [
  'AGENTS.md',
  'CLAUDE.md',
  'GIMP_ALGORITHMS.md',
  'PLAN.md',
  'README.md',
] as const;

const EXTRA_LINK_CHECKED_DOCS = [
  '.codex/README.md',
  'scripts/README.md',
] as const;

export const markdownFiles: readonly string[] = [
  ...new Set([
    ...MAINTAINED_ROOT_GUIDES,
    ...EXTRA_LINK_CHECKED_DOCS,
    ...(await docsMarkdownFiles()),
  ]),
].sort();

interface LocalReference {
  alt: string | null;
  target: string;
}

function markdownReferences(markdown: string): LocalReference[] {
  const references: LocalReference[] = [];
  const markdownPattern = /(!?)\[([^\]]*)\]\((?:<([^>]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
  const markdownImagePattern = /!\[([^\]]*)\]\((?:<([^>]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
  const htmlPattern = /<(a|img|source)\b[^>]*?\b(?:href|src|srcset)="([^"]+)"[^>]*>/gi;

  for (const match of markdown.matchAll(markdownImagePattern)) {
    references.push({
      alt: match[1] ?? '',
      target: match[2] ?? match[3] ?? '',
    });
  }

  for (const match of markdown.matchAll(markdownPattern)) {
    references.push({
      alt: match[1] === '!' ? (match[2] ?? '') : null,
      target: match[3] ?? match[4] ?? '',
    });
  }

  for (const match of markdown.matchAll(htmlPattern)) {
    const tag = match[1]?.toLowerCase();
    const markup = match[0] ?? '';
    const altMatch = markup.match(/\balt="([^"]*)"/i);
    references.push({
      alt: tag === 'img' ? (altMatch?.[1] ?? '') : null,
      target: match[2] ?? '',
    });
  }

  return references;
}

function localTarget(rawTarget: string): string | null {
  const target = rawTarget.trim();

  if (!target || target.startsWith('#') || target.startsWith('/') || target.startsWith('~/') || /^[a-z][a-z\d+.-]*:/i.test(target)) {
    return null;
  }

  const withoutFragment = target.split(/[?#]/, 1)[0] ?? '';
  return withoutFragment ? decodeURIComponent(withoutFragment) : null;
}

type FolderListings = Map<string, readonly string[]>;
const runListings: FolderListings = new Map();

async function assertExactPath(absolutePath: string, repositoryRoot = root, listings: FolderListings = new Map()): Promise<void> {
  const relativePath = relative(repositoryRoot, absolutePath);

  if (relativePath.startsWith('..' + sep) || relativePath === '..') {
    throw new Error('Documentation target escapes the repository: ' + absolutePath);
  }
  if (/^tests\/fixtures\/photos(?:\/|$)/iu.test(relativePath.split(sep).join('/'))) {
    throw new Error('Documentation target points inside local photo fixtures.');
  }

  let current = repositoryRoot;

  for (const part of relativePath.split(sep).filter(Boolean)) {
    let entries = listings.get(current);
    if (entries === undefined) {
      entries = await readdir(current);
      listings.set(current, entries);
    }

    if (!entries.includes(part)) {
      const caseInsensitiveMatch = entries.find((entry) => entry.toLowerCase() === part.toLowerCase());
      throw new Error(caseInsensitiveMatch
        ? `Path case mismatch: expected ${part}, found ${caseInsensitiveMatch} in ${current}`
        : `Missing documentation target: ${join(current, part)}`);
    }

    current = join(current, part);
    const currentStats = await lstat(current);
    if (currentStats.isSymbolicLink()) {
      throw new Error(`Documentation target must not traverse a symbolic link: ${current}`);
    }
  }

  await stat(absolutePath);
}

export async function checkMarkdownReferences(
  repositoryRoot: string,
  file: string,
  markdown: string,
  listings?: FolderListings,
): Promise<Set<string>> {
  const absoluteFile = resolve(repositoryRoot, file);
  const imageTargets = new Set<string>();

  for (const reference of markdownReferences(markdown)) {
    if (reference.alt !== null && !reference.alt.trim()) {
      throw new Error(`${file} contains an image without useful alt text: ${reference.target}`);
    }

    const target = localTarget(reference.target);
    if (!target) continue;

    const absoluteTarget = resolve(dirname(absoluteFile), target);
    await assertExactPath(absoluteTarget, repositoryRoot, listings);
    if (reference.alt !== null) imageTargets.add(absoluteTarget);
  }

  return imageTargets;
}

const tracked = trackedFiles(root);
const sameNames = sameNameFailures(tracked);
if (sameNames.length > 0) throw new Error(sameNames.join('\n'));

const checkedMarkdown = linkCheckedFiles(markdownFiles, tracked);
for (const file of checkedMarkdown) {
  await checkMarkdownReferences(root, file, await readFile(resolve(root, file), 'utf8'), runListings);
}

const instructionDocs = runInstructionDocChecks(root, tracked);

console.log(
  `Documentation checks passed: ${checkedMarkdown.length.toString()} Markdown files checked for broken links, ${instructionDocs.privacyFiles.toString()} tracked text and agent-kit files free of new private paths (${instructionDocs.privacyBacklogLines.toString()} backlog lines), ${instructionDocs.dependencies.toString()} dependencies within policy.`,
);
