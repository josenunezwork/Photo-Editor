import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BLEND_MODES, type BlendModeDefinition } from '../src/engine/blendModes';
import { LAYER_STYLE_PRESETS } from '../src/engine/layerStylePresets';
import { OP_DEFINITIONS, opDefinitionsByCategory } from '../src/engine/ops/registry';
import { OP_PRESETS } from '../src/engine/ops/presets';
import { LAYER_STYLE_LABELS } from '../src/lib/layerStyleMeta';

const root = fileURLToPath(new URL('../', import.meta.url));

export const SOURCE_DIRECTORY_DOCUMENTATION_DEPTH = 2;
export const DEEP_SOURCE_DIRECTORY_PARENTS = ['src/lib/automation'] as const;

export interface SourceDirectoryLayoutDiff {
  missingFromDocumentation: string[];
  staleInDocumentation: string[];
}

/**
 * The contributor tree is complete through two directory levels below src/.
 * That covers every top-level subsystem and its direct architectural children
 * without making a new fixture or implementation-leaf directory a docs change.
 *
 * Automation gets one deliberate extra level because AGENTS.md defines those
 * domain directories as execution/authority boundaries. This is a parent list,
 * not an omission allowlist: every directory inside the compared depth is
 * documented, and every documented directory at any depth must still exist.
 */
function sourceDirectoryNeedsDocumentation(path: string): boolean {
  const parts = path.split('/');
  const depthBelowSourceRoot = parts.length - 1;
  const parent = parts.slice(0, -1).join('/');
  return depthBelowSourceRoot <= SOURCE_DIRECTORY_DOCUMENTATION_DEPTH
    || DEEP_SOURCE_DIRECTORY_PARENTS.some((candidate) => candidate === parent);
}

export function documentedSourceDirectories(agentsSource: string): string[] {
  const sectionStart = agentsSource.indexOf('## Directory layout');
  if (sectionStart < 0) {
    throw new Error('check-docs: AGENTS.md has no ## Directory layout section');
  }

  const sectionEnd = agentsSource.indexOf('\n## ', sectionStart + 1);
  const section = agentsSource.slice(sectionStart, sectionEnd < 0 ? undefined : sectionEnd);
  const fenceStart = section.indexOf('```');
  const fenceEnd = section.indexOf('```', fenceStart + 3);
  if (fenceStart < 0 || fenceEnd < 0) {
    throw new Error('check-docs: AGENTS.md Directory layout has no fenced tree block');
  }

  const paths: string[] = [];
  const parents: string[] = [];
  const tree = section.slice(fenceStart + 3, fenceEnd);
  for (const line of tree.split('\n')) {
    const match = line.match(/^(\s*)([^\s/]+)\/(.*)$/);
    if (!match) {
      if (/^\s*[^#].*\//.test(line)) {
        throw new Error(`check-docs: malformed Directory layout entry: ${JSON.stringify(line)}`);
      }
      continue;
    }

    const name = match[2] ?? '';
    const suffix = match[3]?.trim() ?? '';
    if (!name || /\s/.test(name) || (suffix && !suffix.startsWith('#'))) {
      throw new Error(`check-docs: malformed Directory layout entry: ${JSON.stringify(line)}`);
    }

    const indentation = match[1] ?? '';
    if (indentation.includes('\t') || indentation.length % 2 !== 0) {
      throw new Error(`check-docs: invalid Directory layout indentation: ${JSON.stringify(line)}`);
    }

    const depth = indentation.length / 2;
    parents.length = depth;
    const parent = parents[depth - 1];
    if (depth > 0 && !parent) {
      throw new Error(`check-docs: orphaned Directory layout entry: ${JSON.stringify(line)}`);
    }

    const path = parent ? `${parent}/${name}` : name;
    parents[depth] = path;
    paths.push(path);
  }

  if (paths[0] !== 'src') {
    throw new Error('check-docs: AGENTS.md Directory layout tree must start with src/');
  }
  return [...new Set(paths)].sort();
}

export async function sourceDirectories(repoRoot = root): Promise<string[]> {
  const sourceRoot = resolve(repoRoot, 'src');
  const paths = ['src'];

  async function visit(absoluteDirectory: string, repositoryPath: string): Promise<void> {
    const entries = await readdir(absoluteDirectory, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      const childPath = `${repositoryPath}/${entry.name}`;
      paths.push(childPath);
      await visit(resolve(absoluteDirectory, entry.name), childPath);
    }
  }

  await visit(sourceRoot, 'src');
  return paths.sort();
}

export function sourceDirectoryLayoutDiff(
  agentsSource: string,
  actualDirectories: readonly string[],
): SourceDirectoryLayoutDiff {
  const documented = documentedSourceDirectories(agentsSource);
  const documentedSet = new Set(documented);
  const actual = [...new Set(actualDirectories)].sort();
  const actualSet = new Set(actual);
  return {
    missingFromDocumentation: actual.filter(
      (path) => sourceDirectoryNeedsDocumentation(path) && !documentedSet.has(path),
    ),
    staleInDocumentation: documented.filter((path) => !actualSet.has(path)),
  };
}

export function assertSourceDirectoryLayout(
  agentsSource: string,
  actualDirectories: readonly string[],
): void {
  const { missingFromDocumentation, staleInDocumentation } = sourceDirectoryLayoutDiff(
    agentsSource,
    actualDirectories,
  );
  if (missingFromDocumentation.length === 0 && staleInDocumentation.length === 0) return;

  const message = ['AGENTS.md Directory layout is out of sync with the real src/ tree.'];
  if (missingFromDocumentation.length > 0) {
    message.push(
      'Directories missing from the documented tree:',
      ...missingFromDocumentation.map((path) => `  - ${path}`),
    );
  }
  if (staleInDocumentation.length > 0) {
    message.push(
      'Documented directories that no longer exist:',
      ...staleInDocumentation.map((path) => `  - ${path}`),
    );
  }
  throw new Error(message.join('\n'));
}

/**
 * Every Markdown file under docs/, plus the front-door README, is link-checked.
 *
 * This used to be a hand-maintained list of 15 paths, which silently excluded
 * whatever nobody remembered to add — AUTOMATION.md, CAPABILITY_MATRIX.md, and
 * ADRs 0002-0012 among them (ADR 0011 had zero inbound links and nothing
 * noticed). A directory walk cannot forget: a new doc is covered the moment it
 * lands.
 */
async function docsMarkdownFiles(): Promise<string[]> {
  const entries = await readdir(resolve(root, 'docs'), { encoding: 'utf8', recursive: true });
  return entries
    .map((entry) => `docs/${entry.split(sep).join('/')}`)
    .filter((entry) => entry.endsWith('.md'))
    .sort();
}

const markdownFiles: readonly string[] = ['README.md', ...(await docsMarkdownFiles())];
// The three surfaces a reader actually lands on; only these may claim a screenshot.
const userFacingMarkdownFiles = ['README.md', 'docs/ARCHITECTURE.md', 'docs/USER_GUIDE.md'] as const;
const expectedScreenshots = [
  'essentials-workspace.jpg',
  'export-for-web.jpg',
  'pro-workspace.jpg',
] as const;

interface ImageSize {
  height: number;
  width: number;
}

interface LocalReference {
  alt: string | null;
  target: string;
}

function markdownReferences(markdown: string): LocalReference[] {
  const references: LocalReference[] = [];
  const markdownPattern = /(!?)\[([^\]]*)\]\((?:<([^>]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
  const htmlPattern = /<(a|img)\b[^>]*?\b(?:href|src)="([^"]+)"[^>]*>/gi;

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

  if (!target || target.startsWith('#') || target.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(target)) {
    return null;
  }

  const withoutFragment = target.split(/[?#]/, 1)[0] ?? '';
  return withoutFragment ? decodeURIComponent(withoutFragment) : null;
}

async function assertExactPath(absolutePath: string): Promise<void> {
  const relativePath = relative(root, absolutePath);

  if (relativePath.startsWith('..' + sep) || relativePath === '..') {
    throw new Error('Documentation target escapes the repository: ' + absolutePath);
  }

  let current = root;

  for (const part of relativePath.split(sep).filter(Boolean)) {
    const entries = await readdir(current);

    if (!entries.includes(part)) {
      const caseInsensitiveMatch = entries.find((entry) => entry.toLowerCase() === part.toLowerCase());
      throw new Error(caseInsensitiveMatch
        ? `Path case mismatch: expected ${part}, found ${caseInsensitiveMatch} in ${current}`
        : `Missing documentation target: ${join(current, part)}`);
    }

    current = join(current, part);
  }

  await stat(absolutePath);
}

function jpegSize(bytes: Buffer): ImageSize {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error('Expected JPEG data.');
  }

  const startOfFrameMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let offset = 2;

  while (offset + 8 < bytes.length) {
    while (bytes[offset] === 0xff) {
      offset += 1;
    }

    const marker = bytes[offset];
    offset += 1;

    if (marker === undefined || marker === 0xd9 || marker === 0xda) {
      break;
    }

    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      continue;
    }

    const segmentLength = bytes.readUInt16BE(offset);

    if (segmentLength < 2 || offset + segmentLength > bytes.length) {
      break;
    }

    if (startOfFrameMarkers.has(marker)) {
      return {
        height: bytes.readUInt16BE(offset + 3),
        width: bytes.readUInt16BE(offset + 5),
      };
    }

    offset += segmentLength;
  }

  throw new Error('JPEG dimensions were not found.');
}

async function assertJpeg(path: string, expected: ImageSize, maxBytes: number): Promise<void> {
  const absolutePath = resolve(root, path);
  const bytes = await readFile(absolutePath);
  const actual = jpegSize(bytes);

  if (actual.width !== expected.width || actual.height !== expected.height) {
    throw new Error(`${path} must be ${expected.width.toString()}x${expected.height.toString()}, got ${actual.width.toString()}x${actual.height.toString()}.`);
  }

  if (bytes.length === 0 || bytes.length > maxBytes) {
    throw new Error(`${path} must be non-empty and no larger than ${maxBytes.toString()} bytes; got ${bytes.length.toString()}.`);
  }
}

const markdownByFile = new Map<string, string>();

for (const file of markdownFiles) {
  const absoluteFile = resolve(root, file);
  const markdown = await readFile(absoluteFile, 'utf8');
  markdownByFile.set(file, markdown);

  for (const reference of markdownReferences(markdown)) {
    if (reference.alt !== null && !reference.alt.trim()) {
      throw new Error(`${file} contains an image without useful alt text: ${reference.target}`);
    }

    const target = localTarget(reference.target);

    if (target) {
      await assertExactPath(resolve(dirname(absoluteFile), target));
    }
  }
}

const screenshotDirectory = resolve(root, 'docs/screenshots');
const actualScreenshots = (await readdir(screenshotDirectory)).filter((name) => name.endsWith('.jpg')).sort();

if (JSON.stringify(actualScreenshots) !== JSON.stringify([...expectedScreenshots])) {
  throw new Error(`docs/screenshots must contain exactly the canonical JPG set. Found: ${actualScreenshots.join(', ')}`);
}

for (const screenshot of expectedScreenshots) {
  await assertJpeg('docs/screenshots/' + screenshot, { height: 720, width: 1280 }, 500_000);
  const referenced = userFacingMarkdownFiles.some((file) => markdownByFile.get(file)?.includes('screenshots/' + screenshot));

  if (!referenced) {
    throw new Error('Orphaned documentation screenshot: ' + screenshot);
  }
}

await assertJpeg('public/og-image.jpg', { height: 630, width: 1200 }, 500_000);

// ---------------------------------------------------------------------------
// Published feature counts, derived from the shipped registries.
//
// These numbers used to be hardcoded literals here, which inverted the failure
// direction: the gate compared one piece of prose against another piece of
// prose, so adding an operation left index.html, the social card, and the
// README all stale while the check stayed green (it only failed if someone
// edited the docs *away* from the frozen literal). Deriving them from the same
// arrays `npm run stats` prints means a registry change is what fails the gate,
// and the fix is to update the docs — never the other way round.
// ---------------------------------------------------------------------------
const blendFamilyCounts = BLEND_MODES.reduce<Record<string, number>>(
  (acc, mode: BlendModeDefinition) => {
    acc[mode.family] = (acc[mode.family] ?? 0) + 1;
    return acc;
  },
  {},
);
const featureCounts = {
  operations: OP_DEFINITIONS.length,
  operationCategories: opDefinitionsByCategory().length,
  blendModes: BLEND_MODES.length,
  defaultBlendModes: blendFamilyCounts['default'] ?? 0,
  legacyBlendModes: blendFamilyCounts['legacy'] ?? 0,
  lookPresets: OP_PRESETS.length,
  layerStyles: Object.keys(LAYER_STYLE_LABELS).length,
  layerStylePresets: LAYER_STYLE_PRESETS.length,
};
const n = (value: number): string => value.toString();
// Byte-identical to scripts/stats.ts's human-readable table, so the README's
// transcript of `npm run stats` is gated against the registries verbatim.
const statsRow = (label: string, value: string): string => `${label.padEnd(30)} ${value}`;

const derivedClaims: Array<{ file: string; claim: string }> = [
  // README front door: the summary table, the two headline bullets, and the
  // verbatim `npm run stats` transcript.
  {
    file: 'README.md',
    claim: `**${n(featureCounts.operations)}** non-destructive operations across ${n(featureCounts.operationCategories)} categories`,
  },
  {
    file: 'README.md',
    claim: `**${n(featureCounts.blendModes)}** GIMP/GEGL blend modes (${n(featureCounts.defaultBlendModes)} default-linear + ${n(featureCounts.legacyBlendModes)} legacy)`,
  },
  {
    file: 'README.md',
    claim: `**${n(featureCounts.layerStyles)}** Photoshop-parity layer styles + **${n(featureCounts.layerStylePresets)}** style presets`,
  },
  { file: 'README.md', claim: `**${n(featureCounts.lookPresets)}** live-preview look presets` },
  { file: 'README.md', claim: `compositor, ${n(featureCounts.blendModes)} blend modes,` },
  { file: 'README.md', claim: `- **${n(featureCounts.operations)} operations** —` },
  { file: 'README.md', claim: `- **${n(featureCounts.layerStyles)} layer styles** —` },
  {
    file: 'README.md',
    claim: statsRow('Non-destructive operations', n(featureCounts.operations)),
  },
  { file: 'README.md', claim: statsRow('Operation categories', n(featureCounts.operationCategories)) },
  {
    file: 'README.md',
    claim: statsRow(
      'Blend modes',
      `${n(featureCounts.blendModes)} (${n(featureCounts.defaultBlendModes)} default, ${n(featureCounts.legacyBlendModes)} legacy)`,
    ),
  },
  { file: 'README.md', claim: statsRow('One-click look presets', n(featureCounts.lookPresets)) },
  { file: 'README.md', claim: statsRow('Layer styles', n(featureCounts.layerStyles)) },
  {
    file: 'README.md',
    claim: statsRow('Layer-style presets', n(featureCounts.layerStylePresets)),
  },
  // Social metadata: the <meta> description and the rendered OG card.
  {
    file: 'index.html',
    claim: `${n(featureCounts.operations)} non-destructive ops, ${n(featureCounts.blendModes)} blend modes, ${n(featureCounts.layerStyles)} layer styles`,
  },
  { file: 'public/og-image.svg', claim: `${n(featureCounts.operations)} operations` },
  { file: 'public/og-image.svg', claim: `${n(featureCounts.blendModes)} blend modes` },
];

const sourceByFile = new Map<string, string>();
for (const { file } of derivedClaims) {
  if (sourceByFile.has(file)) continue;
  sourceByFile.set(file, markdownByFile.get(file) ?? (await readFile(resolve(root, file), 'utf8')));
}

const staleClaims = derivedClaims.filter(({ claim, file }) => !sourceByFile.get(file)?.includes(claim));

if (staleClaims.length > 0) {
  throw new Error(
    [
      'Published feature counts are out of sync with the runtime registries.',
      'Run `npm run stats` and update the documentation to match. Missing:',
      ...staleClaims.map(({ claim, file }) => `  - ${file}: ${JSON.stringify(claim)}`),
    ].join('\n'),
  );
}

/**
 * AGENTS.md mirrors the design tokens for readers. It claimed to be kept
 * byte-equal with `src/theme/tokens.css` and had silently drifted by twelve
 * tokens — every state colour and every surface wash added this cycle — because
 * nothing checked it.
 *
 * This asserts PRESENCE, not byte-equality: the doc block is aligned and
 * commented for humans, while `tokens.css` is the only thing the app compiles.
 * Demanding identical bytes would fail on formatting and get relaxed; demanding
 * that no token is missing is the property that actually matters, because the
 * failure mode is a reader trusting a list that has quietly stopped being
 * complete.
 */
const tokensCss = await readFile(resolve(root, 'src/theme/tokens.css'), 'utf8');
const rootBlock = tokensCss.slice(
  tokensCss.indexOf(':root {'),
  tokensCss.indexOf('\n}', tokensCss.indexOf(':root {')),
);
const declaredTokens = [...rootBlock.matchAll(/^\s*(--[a-z\d-]+):/gm)].map((m) => m[1]!);
if (declaredTokens.length === 0) {
  throw new Error('check-docs: found no custom properties in src/theme/tokens.css :root');
}
const agentsSource =
  markdownByFile.get('AGENTS.md') ?? (await readFile(resolve(root, 'AGENTS.md'), 'utf8'));
const missingTokens = declaredTokens.filter((token) => !agentsSource.includes(`${token}:`));
if (missingTokens.length > 0) {
  throw new Error(
    [
      'AGENTS.md no longer mirrors every token in src/theme/tokens.css :root.',
      'Add these to its design-system block (tokens.css is the source of truth):',
      ...missingTokens.map((token) => `  - ${token}`),
    ].join('\n'),
  );
}

const actualSourceDirectories = await sourceDirectories(root);
assertSourceDirectoryLayout(agentsSource, actualSourceDirectories);
const documentedDirectoryCount = documentedSourceDirectories(agentsSource).length;

console.log(
  `Documentation checks passed: ${markdownFiles.length.toString()} Markdown files, ${expectedScreenshots.length.toString()} screenshots, the social card, ${declaredTokens.length.toString()} mirrored design tokens, ${documentedDirectoryCount.toString()} documented source directories, and ${derivedClaims.length.toString()} registry-derived feature counts (${featureCounts.operations.toString()} ops / ${featureCounts.blendModes.toString()} blend modes).`,
);
