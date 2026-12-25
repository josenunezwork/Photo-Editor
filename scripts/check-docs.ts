import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BLEND_MODES, type BlendModeDefinition } from '@/engine/blendModes';
import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { OP_DEFINITIONS, opDefinitionsByCategory } from '@/engine/ops/registry';
import { OP_PRESETS } from '@/engine/ops/presets';
import { isRecord } from '@/lib/guards';
import { LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';
import {
  DOCUMENTATION_INDEXES,
  assertGlossaryPathsExist,
  assertIndexComplete,
  assertPackageScriptAliasesIndexed,
  glossaryReferencePaths,
  indexedDirectoryEntries,
  missingGlossaryPaths,
} from './check-docs-indexes';
import { canonicalScreenshotNames, docsScreenshotManualHomes, MOVING_PICTURE, STILL_PICTURE } from './docs-screenshot-manifest';
import { referenceCheckedFiles, runInstructionDocChecks, trackedFiles } from './docs-check/run';
import { sameNameFailures } from './docs-check/sameNameFiles';
import { assertSourcePinTargetsExist } from './list-source-pins';

// Raw `vite-node` removes its target from argv. Mark this one supported import
// so the standalone checker's raw-CLI compatibility path stays side-effect-free.
const architectureMapImportMarker = Symbol.for('gimpshop.check-architecture-map.aggregate-import');
Reflect.set(globalThis, architectureMapImportMarker, true);
const architectureMapModule = await import('./check-architecture-map').finally(() => {
  Reflect.deleteProperty(globalThis, architectureMapImportMarker);
});
const { checkArchitectureMap, documentedSourceDirectories } = architectureMapModule;

// Same raw-CLI compatibility marker for the section-map checker (NAV4 lane D).
const sectionMapsImportMarker = Symbol.for('gimpshop.check-section-maps.aggregate-import');
Reflect.set(globalThis, sectionMapsImportMarker, true);
const sectionMapsModule = await import('./check-section-maps').finally(() => {
  Reflect.deleteProperty(globalThis, sectionMapsImportMarker);
});
const { checkSectionMaps } = sectionMapsModule;

export { documentedSourceDirectories };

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
  completeness = true,
): void {
  const { missingFromDocumentation, staleInDocumentation } = sourceDirectoryLayoutDiff(
    agentsSource,
    actualDirectories,
  );
  if ((!completeness || missingFromDocumentation.length === 0) && staleInDocumentation.length === 0) return;

  const message = ['docs/DIRECTORY_LAYOUT.md is out of sync with the real src/ tree.'];
  if (completeness && missingFromDocumentation.length > 0) {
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
 * Every Markdown file under docs/, the maintained root guides, and every
 * documentation index is link-checked.
 *
 * Derived by walking docs/ and reading the indexes, never from a hand-maintained
 * path list: a list silently excludes whatever nobody remembers to add, and this
 * one had excluded AUTOMATION.md, CAPABILITY_MATRIX.md, ADRs 0002-0012, root
 * contracts and every index outside docs/. A walk cannot forget — a maintained
 * document is covered as soon as it lands.
 */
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

/** The exact deduplicated Markdown inventory consumed by the link checker. */
export const markdownFiles: readonly string[] = [
  ...new Set([
    ...MAINTAINED_ROOT_GUIDES,
    ...(await docsMarkdownFiles()),
    ...DOCUMENTATION_INDEXES.map(({ index }) => index),
  ]),
].sort();

type ExpectedEntryType = 'directory' | 'file';

const LIVE_EVIDENCE_RUN = '2026-08-12-evaluation';
const LIVE_EVIDENCE_SOURCE_COMMIT = '7750bd52b595dd39122dab9e180884cda4578072';
const LIVE_EVIDENCE_SCENARIOS = [
  {
    companionTurnPosts: 1,
    proof: 'opacity-0.42-revision-1-to-2-history-0-to-1',
    receiptScore: { clean: true, mutationAuthority: 1, mutationCount: 1, visualCount: 2 },
    result: 'passed',
    slug: 'opacity-42',
    testTitle: 'live Gemini applies the exact active-layer opacity request with a reviewed local mutation',
    upstreamGeminiDispatches: 1,
  },
  {
    companionTurnPosts: 1,
    proof: 'row-local-pixel-mirror-revision-1-to-2-history-0-to-1',
    receiptScore: { clean: true, mutationAuthority: 1, mutationCount: 1, visualCount: 2 },
    result: 'passed',
    slug: 'flip-horizontal',
    testTitle: 'live Gemini flips the active raster layer horizontally with one checked revision',
    upstreamGeminiDispatches: 1,
  },
  {
    companionTurnPosts: 1,
    proof: 'gaussian-blur-2x2-revision-1-to-2-history-0-to-1-undo-redo',
    receiptScore: { clean: true, mutationAuthority: 1, mutationCount: 1, visualCount: 2 },
    result: 'passed',
    slug: 'gaussian-blur-2',
    testTitle: 'live Gemini adds the exact non-destructive Gaussian Blur effect with a reviewed local mutation',
    upstreamGeminiDispatches: 2,
  },
] as const;
// The dated manifest embeds these seven historical values byte-for-byte.
// Current wiring is pinned separately so strengthening today's evaluator does
// not rewrite the immutable 2026-08-12 evidence record.
const HISTORICAL_LIVE_EVALUATOR_SOURCE_SHA256 = Object.freeze({
  'playwright.agent-live.config.ts': '8fd2660da27dbf02a1509795d953d8ca86d9acff35ff08d3f2977073c2437c68',
  'scripts/agent-run-live-admission.ts': 'bfe328901faa726fbfae31efb6ba6d034319280e98da887330dc9d395f94779d',
  'scripts/agent-run-live-browser-eval.ts': '153dea6aeab48328ea83a70fb66bcca27f5cf2e157401a2a5359e906b314c503',
  'tests/e2e/agent-run-live-fixtures.ts': '2e0502c26c328fbec031997c32379b2cafc62d627ec7ecfdc37a6a384e16eeae',
  'tests/e2e/agent-run-live-score.ts': 'a4e7c3f8bf172e0ca549ac7462e860172fffc7a4c7e3d3de79403b043c110fe5',
  'tests/e2e/agent-run.live-gemini.spec.ts': '65681c84c261767835768c3d6efed2f11f9270d67dcaa7ea9fd3586a1d8df54b',
  'tests/e2e/live-gemini-evidence-publication.ts': '0a9d0985652a7a1e52081206ab03307e9d74e98e40b2f27b6f12ee53b4341e6d',
});
const CURRENT_LIVE_EVALUATOR_SOURCE_SHA256 = Object.freeze({
  'tests/unit/agent-run-live-fixtures.ts': '2e0502c26c328fbec031997c32379b2cafc62d627ec7ecfdc37a6a384e16eeae',
  'tests/unit/agent-run-live-score.ts': 'd1f645b29eace7edd897315c66d68bfc736f2b87fe4d2d312ce2e5848dda767c',
  'tests/unit/live-gemini-evidence-publication.ts': 'cecedcb6ba80cc4cc52e412e6b6e987c79e78f88a6a860f183385eff98585eb7',
});
const PINNED_HISTORICAL_EVIDENCE_SHA256 = Object.freeze({
  'docs/evidence/agent-run-live-gemini-ledger.md': '71efd322604e123f37a4302d6c7c56f8d869f4dc85cc226a5cd818448f03659b',
  [`docs/evidence/live-gemini/${LIVE_EVIDENCE_RUN}/README.md`]: 'd70c5a2fe3bc8c5ca9cd1208ab22dee2a4f6648766cad410343cf3c9b9487643',
  [`docs/evidence/live-gemini/${LIVE_EVIDENCE_RUN}/evidence.json`]: '687daf860fd091b78b5c1809b5eaf320ac42b39545a4ad381e98c5f72400c87e',
  [`docs/evidence/live-gemini/${LIVE_EVIDENCE_RUN}/flip-horizontal/capture.json`]: 'e5e1f660da33b0a2e0b728853dd343f8a9be91ba04cc70ba07e9ada23e451c55',
  [`docs/evidence/live-gemini/${LIVE_EVIDENCE_RUN}/gaussian-blur-2/capture.json`]: 'e311d0cb8d02e37ecfbc57c77c4c709f6ce996e0e81b3eace67a2380a9f54565',
  [`docs/evidence/live-gemini/${LIVE_EVIDENCE_RUN}/opacity-42/capture.json`]: 'd711055e7ae395d2b9dad30293d424d1c93d0dd326c3a46ab04820bd166b8d13',
});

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
  const markdownImagePattern = /!\[([^\]]*)\]\((?:<([^>]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
  const htmlPattern = /<(a|img)\b[^>]*?\b(?:href|src)="([^"]+)"[^>]*>/gi;

  // Parse images independently as well as through the generic reference
  // pattern. In the common `[![alt](image)](image)` thumbnail idiom, the
  // generic regex consumes the outer link and otherwise hides the nested image
  // from manual-home and alt-text validation.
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

  // Absolute and home-relative (`~/`) targets are outside the repository and are not checked.
  if (!target || target.startsWith('#') || target.startsWith('/') || target.startsWith('~/') || /^[a-z][a-z\d+.-]*:/i.test(target)) {
    return null;
  }

  const withoutFragment = target.split(/[?#]/, 1)[0] ?? '';
  return withoutFragment ? decodeURIComponent(withoutFragment) : null;
}

/** Folder listings read during one run of the check; the tree does not change under it. */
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

/** Checks local links in one Markdown file and returns its resolved image targets. */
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

async function assertDirectoryShape(
  repositoryPath: string,
  expectedEntries: Readonly<Record<string, ExpectedEntryType>>,
): Promise<void> {
  const absolutePath = resolve(root, repositoryPath);
  await assertExactPath(absolutePath);
  const entries = await readdir(absolutePath, { withFileTypes: true });
  const expectedNames = Object.keys(expectedEntries).sort();
  const actualNames = entries.map((entry) => entry.name).sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
    throw new Error(
      `${repositoryPath} must contain exactly its reviewed entries. Found: ${actualNames.join(', ')}`,
    );
  }
  for (const entry of entries) {
    const expectedType = expectedEntries[entry.name];
    const valid =
      !entry.isSymbolicLink() &&
      (expectedType === 'file' ? entry.isFile() : entry.isDirectory());
    if (!valid) {
      throw new Error(`${repositoryPath}/${entry.name} must be a real ${expectedType ?? 'entry'}.`);
    }
  }
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  }
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

async function assertPinnedSha256(
  repositoryPath: string,
  expectedDigest: string,
): Promise<void> {
  await assertExactPath(resolve(root, repositoryPath));
  const actualDigest = sha256(await readFile(resolve(root, repositoryPath)));
  if (actualDigest !== expectedDigest) {
    throw new Error(`${repositoryPath} no longer matches its pinned SHA-256 digest.`);
  }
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

/** The size a .webp states and whether it moves. Clear round corners make every picture of the manual one with this header. */
function webpShape(bytes: Buffer): ImageSize & { moves: boolean } {
  if (bytes.length < 30 || bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 16) !== 'WEBPVP8X') {
    throw new Error('Expected extended WebP data.');
  }
  return { height: bytes.readUIntLE(27, 3) + 1, moves: (bytes[20]! & 0x02) !== 0, width: bytes.readUIntLE(24, 3) + 1 };
}

async function assertManualPicture(path: string, moves: boolean): Promise<void> {
  const bytes = await readFile(resolve(root, path));
  const actual = webpShape(bytes);
  const expected = moves ? MOVING_PICTURE : STILL_PICTURE;
  if (actual.moves !== moves || actual.width !== expected.width || actual.height !== expected.height) {
    throw new Error(`${path} must be a ${moves ? 'moving' : 'still'} picture of ${expected.width.toString()}x${expected.height.toString()}, got a ${actual.moves ? 'moving' : 'still'} one of ${actual.width.toString()}x${actual.height.toString()}.`);
  }
  if (bytes.length > expected.maxBytes) {
    throw new Error(`${path} must be no larger than ${expected.maxBytes.toString()} bytes; got ${bytes.length.toString()}.`);
  }
}

const markdownByFile = new Map<string, string>();
const markdownImageTargetsByFile = new Map<string, Set<string>>();

for (const file of markdownFiles) {
  const absoluteFile = resolve(root, file);
  const markdown = await readFile(absoluteFile, 'utf8');
  markdownByFile.set(file, markdown);
  markdownImageTargetsByFile.set(file, await checkMarkdownReferences(root, file, markdown, runListings));
}

const screenshotDirectory = resolve(root, 'docs/screenshots');
if (
  canonicalScreenshotNames.length === 0 ||
  new Set(canonicalScreenshotNames).size !== canonicalScreenshotNames.length ||
  JSON.stringify([...canonicalScreenshotNames].sort()) !== JSON.stringify(canonicalScreenshotNames) ||
  canonicalScreenshotNames.some((name) => !/^[a-z0-9]+(?:-[a-z0-9]+)*\.webp$/u.test(name))
) {
  throw new Error('scripts/docs-screenshot-manifest.ts must list the pictures sorted, each once, as lowercase .webp names.');
}
const screenshotReadme = markdownByFile.get('docs/screenshots/README.md');
if (!screenshotReadme) {
  throw new Error('docs/screenshots/README.md must be included in the Markdown inventory.');
}
const pictureTable = screenshotReadme.match(/^## The Pictures\s*\n([\s\S]*?)(?=^## |$(?![\s\S]))/mu);
if (!pictureTable) {
  throw new Error('docs/screenshots/README.md must contain the table of The Pictures.');
}
const pictureRows = Array.from(
  pictureTable[1].matchAll(/^\| `([^`]+\.webp)` \|([^|]*)\|\s*$/gmu),
  (match) => ({ name: match[1], shows: match[2].trim() }),
);
if (
  pictureRows.some(({ shows }) => shows.length === 0)
  || JSON.stringify(pictureRows.map(({ name }) => name).sort()) !== JSON.stringify(canonicalScreenshotNames)
) {
  throw new Error('The table of The Pictures must say in one row for every picture what it shows.');
}
await assertSourcePinTargetsExist(root);
await assertDirectoryShape(
  'docs/screenshots',
  Object.fromEntries([
    ['README.md', 'file'],
    ...canonicalScreenshotNames.map((name) => [name, 'file'] as const),
  ]),
);

for (const { name: screenshot, manual, ...picture } of docsScreenshotManualHomes) {
  await assertManualPicture('docs/screenshots/' + screenshot, 'moves' in picture);
  const referenced = markdownImageTargetsByFile
    .get(manual)
    ?.has(resolve(screenshotDirectory, screenshot)) ?? false;

  if (!referenced) {
    throw new Error(`Documentation screenshot ${screenshot} must be embedded in its manual home: ${manual}`);
  }
}

// Historical live-provider evidence is a dated, immutable observation, never
// a canonical product screenshot. Its metadata and prose are pinned directly
// so the check works offline and in a depth-1 clone where the 2026-08-12 source
// commit is intentionally unavailable. The manifest's reviewed evaluator
// digests remain an attestation; this gate does not pretend to reconstruct
// those historical source blobs.
await assertDirectoryShape('docs/evidence', {
  'agent-cli-batch-proof.md': 'file',
  'agent-run-live-gemini-evaluation.md': 'file',
  'agent-run-live-gemini-ledger.md': 'file',
  'agent-ux-a11y-audit.md': 'file',
  'live-gemini': 'directory',
  'notification-lifetimes-audit.md': 'file',
});
await assertDirectoryShape('docs/evidence/live-gemini', {
  [LIVE_EVIDENCE_RUN]: 'directory',
});
const liveEvidenceRunPath = `docs/evidence/live-gemini/${LIVE_EVIDENCE_RUN}`;
await assertDirectoryShape(liveEvidenceRunPath, {
  'README.md': 'file',
  'evidence.json': 'file',
  'flip-horizontal': 'directory',
  'gaussian-blur-2': 'directory',
  'opacity-42': 'directory',
});
for (const [path, digest] of Object.entries(PINNED_HISTORICAL_EVIDENCE_SHA256)) {
  await assertPinnedSha256(path, digest);
}
for (const [path, digest] of Object.entries(CURRENT_LIVE_EVALUATOR_SOURCE_SHA256)) {
  await assertPinnedSha256(path, digest);
}

const evidenceValue = JSON.parse(
  await readFile(resolve(root, liveEvidenceRunPath, 'evidence.json'), 'utf8'),
) as unknown;
if (!isRecord(evidenceValue)) {
  throw new Error(`${liveEvidenceRunPath}/evidence.json must contain one evidence object.`);
}
const evidenceKeys = [
  'browserViewport',
  'capturedOn',
  'fixture',
  'frames',
  'model',
  'profile',
  'reviewerDisposition',
  'scenarios',
  'sourceRevision',
  'version',
].sort();
const sourceRevision = evidenceValue.sourceRevision;
const browserViewport = evidenceValue.browserViewport;
// The historical model value is covered by the pinned evidence.json digest.
// Do not duplicate today's provider-registry literal here: importing the
// current default would also make a dated archive fail after a future rename.
if (
  canonicalJson(Object.keys(evidenceValue).sort()) !== canonicalJson(evidenceKeys) ||
  evidenceValue.version !== 2 ||
  evidenceValue.capturedOn !== '2026-08-12' ||
  evidenceValue.profile !== 'agentic-reasoning-v1' ||
  evidenceValue.fixture !== 'generated-opaque-rgba-64x48' ||
  evidenceValue.reviewerDisposition !==
    'retained-after-fresh-recapture-from-fail-loud-contained-committed-harness-and-independent-security-visual-review' ||
  !isRecord(browserViewport) ||
  browserViewport.width !== 1_440 ||
  browserViewport.height !== 900 ||
  !isRecord(sourceRevision) ||
  sourceRevision.commit !== LIVE_EVIDENCE_SOURCE_COMMIT ||
  sourceRevision.state !== 'clean-committed-harness' ||
  canonicalJson(sourceRevision.evaluatorSourceSha256) !==
    canonicalJson(HISTORICAL_LIVE_EVALUATOR_SOURCE_SHA256) ||
  canonicalJson(evidenceValue.scenarios) !== canonicalJson(LIVE_EVIDENCE_SCENARIOS) ||
  !isRecord(evidenceValue.frames)
) {
  throw new Error(
    `${liveEvidenceRunPath}/evidence.json no longer matches its reviewed date, evaluator attestation, viewport, or scenario policy.`,
  );
}

const expectedLiveFramePaths = LIVE_EVIDENCE_SCENARIOS.flatMap(({ slug }) =>
  [1, 2, 3, 4].map((ordinal) => {
    const suffix = [
      'preview-before-consent',
      'proposal-before-approval',
      'result-awaiting-decision',
      'receipt-ledger',
    ][ordinal - 1];
    return `${slug}/${slug}-${ordinal.toString().padStart(2, '0')}-${suffix}.jpg`;
  }),
).sort();
if (
  canonicalJson(Object.keys(evidenceValue.frames).sort()) !==
  canonicalJson(expectedLiveFramePaths)
) {
  throw new Error(`${liveEvidenceRunPath}/evidence.json must list exactly the 12 reviewed frames.`);
}

const runReadmeImageTargets = markdownImageTargetsByFile.get(`${liveEvidenceRunPath}/README.md`);
let liveEvidenceFrameCount = 0;
for (const scenario of LIVE_EVIDENCE_SCENARIOS) {
  const expectedBasenames = expectedLiveFramePaths
    .filter((path) => path.startsWith(`${scenario.slug}/`))
    .map((path) => path.slice(scenario.slug.length + 1));
  const scenarioPath = `${liveEvidenceRunPath}/${scenario.slug}`;
  await assertDirectoryShape(
    scenarioPath,
    Object.fromEntries([
      ['capture.json', 'file'],
      ...expectedBasenames.map((name) => [name, 'file'] as const),
    ]),
  );

  const captureValue = JSON.parse(
    await readFile(resolve(root, scenarioPath, 'capture.json'), 'utf8'),
  ) as unknown;
  if (!isRecord(captureValue) || !isRecord(captureValue.frames)) {
    throw new Error(`${scenarioPath}/capture.json must contain one capture object and frame map.`);
  }
  const captureKeys = [
    'companionTurnPosts',
    'frames',
    'proof',
    'receiptScore',
    'result',
    'reviewStatus',
    'scenario',
    'testTitle',
    'upstreamGeminiDispatches',
    'version',
  ].sort();
  if (
    canonicalJson(Object.keys(captureValue).sort()) !== canonicalJson(captureKeys) ||
    captureValue.version !== 1 ||
    captureValue.scenario !== scenario.slug ||
    captureValue.result !== scenario.result ||
    captureValue.reviewStatus !== 'captured-awaiting-human-review' ||
    captureValue.testTitle !== scenario.testTitle ||
    captureValue.companionTurnPosts !== scenario.companionTurnPosts ||
    captureValue.upstreamGeminiDispatches !== scenario.upstreamGeminiDispatches ||
    captureValue.proof !== scenario.proof ||
    canonicalJson(captureValue.receiptScore) !== canonicalJson(scenario.receiptScore) ||
    canonicalJson(Object.keys(captureValue.frames).sort()) !==
      canonicalJson(expectedBasenames.sort())
  ) {
    throw new Error(`${scenarioPath}/capture.json no longer matches its reviewed scenario record.`);
  }

  for (const basename of expectedBasenames) {
    const relativeFramePath = `${scenario.slug}/${basename}`;
    const manifestFrame = evidenceValue.frames[relativeFramePath];
    const captureFrame = captureValue.frames[basename];
    if (!isRecord(manifestFrame) || !isRecord(captureFrame)) {
      throw new Error(`${scenarioPath}/${basename} has no complete manifest record.`);
    }
    const repositoryFramePath = `${liveEvidenceRunPath}/${relativeFramePath}`;
    await assertJpeg(repositoryFramePath, { height: 900, width: 1_440 }, 500_000);
    const bytes = await readFile(resolve(root, repositoryFramePath));
    const digest = sha256(bytes);
    if (
      canonicalJson(Object.keys(manifestFrame).sort()) !== canonicalJson(['bytes', 'sha256']) ||
      canonicalJson(Object.keys(captureFrame).sort()) !== canonicalJson(['bytes', 'sha256']) ||
      manifestFrame.bytes !== bytes.length ||
      manifestFrame.sha256 !== digest ||
      captureFrame.bytes !== bytes.length ||
      captureFrame.sha256 !== digest
    ) {
      throw new Error(`${repositoryFramePath} no longer matches both reviewed manifests.`);
    }
    if (!runReadmeImageTargets?.has(resolve(root, repositoryFramePath))) {
      throw new Error(`${repositoryFramePath} must be embedded in ${liveEvidenceRunPath}/README.md.`);
    }
    liveEvidenceFrameCount += 1;
  }
}

await assertJpeg('public/og-image.jpg', { height: 630, width: 1200 }, 500_000);

// ---------------------------------------------------------------------------
// Published feature counts, derived from the shipped registries.
//
// Derived from the same arrays `npm run stats` prints, never written as literals
// here. A literal inverts the failure direction: the gate then compares one piece
// of prose against another, so adding an operation leaves index.html, the social
// card and the README stale while the check stays green, and it fails only when
// someone edits the docs *away* from the frozen number. Derived, a registry
// change is what fails the gate and the fix is to update the docs — never the
// other way round.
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

// ---------------------------------------------------------------------------
// The user manual quotes operation counts in running prose rather than in the
// fixed phrasings the README uses, so the presence check above cannot see them
// — it only ever reads README.md, index.html, and the social card.
//
// The manual makes a real distinction that a naive "every count must equal
// OP_DEFINITIONS.length" check destroys. `3d-lut` is a registered operation
// (registry.ts) that MenuBar deliberately filters out of the menus, because it
// is reached through its own **Import 3D LUT…** control instead:
//
//     .filter((op) => op.type !== '3d-lut')     // MenuBar.tsx
//
// So the guides correctly state several different totals: the catalog is 61,
// the menus and the Inspector's searchable list hold "the other 60", and the
// Image menu's Tone/Color block is 24 rather than the categories' own 25. Each
// is derived below, so adding an operation moves all of them together and the
// guides are what fail.
//
// The one thing a reader cannot recover from context is which noun means which
// set, so the word the manual uses for the complete set — "catalog" — is
// checked exactly. filters.md already says "The 61-operation catalog"; two rows
// of the manual index still said 60.
//
// Single-digit counts are skipped: prose like "a 3 effect stack" describes one
// document, not the catalog.
// ---------------------------------------------------------------------------
const FILTER_MENU_CATEGORIES = ['Blur', 'Sharpen', 'Noise', 'Pixel', 'Stylize', 'Distort'];
const IMAGE_MENU_OPERATION_CATEGORIES = ['Tone', 'Color'];
/** Registered operations MenuBar filters out of the menus; reached by their own control. */
const NON_MENU_OPERATIONS: readonly AdjustmentOpType[] = ['3d-lut'];

export interface OperationCountClaim {
  claimed: number;
  file: string;
  line: number;
  text: string;
}

/**
 * Every operation total a guide may legitimately state, mapped to the grouping
 * that justifies it. Two operations can produce the same number; the first
 * grouping wins the label, which only affects the error message.
 */
export function registryOperationGroupings(
  categories: ReadonlyArray<{ category: string; ops: ReadonlyArray<{ type: AdjustmentOpType }> }>,
): Map<number, string> {
  const hidden = new Set<AdjustmentOpType>(NON_MENU_OPERATIONS);
  const sizeOf = (names: readonly string[], menuOnly: boolean): number =>
    categories
      .filter(({ category }) => names.includes(category))
      .reduce(
        (total, { ops }) => total + ops.filter((op) => !menuOnly || !hidden.has(op.type)).length,
        0,
      );

  const all = categories.map(({ category }) => category);
  const groupings = new Map<number, string>();
  const remember = (count: number, grouping: string): void => {
    if (!groupings.has(count)) groupings.set(count, grouping);
  };

  remember(sizeOf(all, false), 'the whole catalog');
  remember(sizeOf(all, true), 'the menu-reachable set (catalog minus its own-control operations)');
  remember(sizeOf(FILTER_MENU_CATEGORIES, true), 'the Filter menu');
  remember(sizeOf(IMAGE_MENU_OPERATION_CATEGORIES, true), "the Image menu's Tone/Color block");
  remember(sizeOf(IMAGE_MENU_OPERATION_CATEGORIES, false), 'the Tone and Color categories');
  for (const { category, ops } of categories) remember(ops.length, `the ${category} category`);
  return groupings;
}

/** `60-operation`, `the other 60 effects`, `**61** operations` — one claim shape. */
export const GUIDE_OPERATION_COUNT = /\b(\d{2,3})\*{0,2}[\s-](?:non-destructive\s+)?(?:operation|effect)s?\b/gi;
/** "catalog" is the manual's word for the complete set, so it pins one exact number. */
export const GUIDE_CATALOG_COUNT = /\b(\d{2,3})\*{0,2}[\s-](?:operation|effect)s?\b[^.\n]{0,40}?\bcatalog\b/gi;

export function guideOperationCountClaims(
  file: string,
  source: string,
  pattern: RegExp,
): OperationCountClaim[] {
  const claims: OperationCountClaim[] = [];
  for (const [index, line] of source.split('\n').entries()) {
    for (const match of line.matchAll(pattern)) {
      claims.push({ claimed: Number(match[1]), file, line: index + 1, text: match[0].trim() });
    }
  }
  return claims;
}

const operationGroupings = registryOperationGroupings(opDefinitionsByCategory());
const guideFiles = markdownFiles.filter(
  (file) => file === 'docs/USER_GUIDE.md' || file.startsWith('docs/manual/'),
);
const readGuide = (file: string): string => markdownByFile.get(file) ?? '';

const staleGuideCounts = [
  ...guideFiles
    .flatMap((file) => guideOperationCountClaims(file, readGuide(file), GUIDE_OPERATION_COUNT))
    .filter(({ claimed }) => !operationGroupings.has(claimed))
    .map((claim) => ({ ...claim, wanted: 'a registry-derived grouping' })),
  ...guideFiles
    .flatMap((file) => guideOperationCountClaims(file, readGuide(file), GUIDE_CATALOG_COUNT))
    .filter(({ claimed }) => claimed !== featureCounts.operations)
    .map((claim) => ({ ...claim, wanted: `${n(featureCounts.operations)} — "catalog" is the whole set` })),
];

if (staleGuideCounts.length > 0) {
  const legend = [...operationGroupings.entries()]
    .sort(([a], [b]) => b - a)
    .map(([count, grouping]) => `  ${count.toString()} — ${grouping}`);
  throw new Error(
    [
      'User-guide operation counts are out of sync with the runtime registries.',
      ...staleGuideCounts.map(
        ({ claimed, file, line, text, wanted }) =>
          `  - ${file}:${line.toString()} says ${JSON.stringify(text)} (${claimed.toString()}); expected ${wanted}`,
      ),
      'Registry-derived totals a guide may state:',
      ...legend,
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
// The token mirror and the documented tree moved out of AGENTS.md so that file stays short enough for every
// agent to read whole; the two documents below are what a reader is sent to, so they are what is checked.
const designSystemSource =
  markdownByFile.get('docs/DESIGN_SYSTEM.md') ?? (await readFile(resolve(root, 'docs/DESIGN_SYSTEM.md'), 'utf8'));
const agentsSource =
  markdownByFile.get('docs/DIRECTORY_LAYOUT.md') ?? (await readFile(resolve(root, 'docs/DIRECTORY_LAYOUT.md'), 'utf8'));
const missingTokens = declaredTokens.filter((token) => !designSystemSource.includes(`${token}:`));
if (missingTokens.length > 0) {
  throw new Error(
    [
      'docs/DESIGN_SYSTEM.md no longer mirrors every token in src/theme/tokens.css :root.',
      'Add these to its design-system block (tokens.css is the source of truth):',
      ...missingTokens.map((token) => `  - ${token}`),
    ].join('\n'),
  );
}

/** Direct docs:check and full gates retain completeness; landing checks retain document truth. */
export function documentationCompletenessRequired(
  argv: readonly string[] = process.argv,
  scope: string | undefined = process.env.GATE_SCOPE,
): boolean {
  return !argv.includes('--landing') && scope !== 'scoped';
}

// Named architecture paths are citations even when directory coverage is deferred.
await checkArchitectureMap({
  repositoryRoot: root,
  architectureSource: markdownByFile.get('docs/ARCHITECTURE.md'),
  documentedDirectories: documentedSourceDirectories(agentsSource),
  completeness: documentationCompletenessRequired(),
});

let documentedDirectoryCount = 0;
let indexedEntryCount = 0;
let glossaryPathCount = 0;
if (documentationCompletenessRequired()) {
  const actualSourceDirectories = await sourceDirectories(root);
  assertSourceDirectoryLayout(agentsSource, actualSourceDirectories);
  await checkSectionMaps({ repositoryRoot: root });
  documentedDirectoryCount = documentedSourceDirectories(agentsSource).length;

  for (const spec of DOCUMENTATION_INDEXES) {
    const entries = await indexedDirectoryEntries(root, spec);
    assertIndexComplete(spec, await readFile(resolve(root, spec.index), 'utf8'), entries);
    indexedEntryCount += entries.length;
  }
  assertPackageScriptAliasesIndexed(
    await readFile(resolve(root, 'package.json'), 'utf8'),
    await readFile(resolve(root, 'scripts/README.md'), 'utf8'),
  );

  const glossarySource = await readFile(resolve(root, 'docs/GLOSSARY.md'), 'utf8');
  const glossaryPaths = glossaryReferencePaths(glossarySource);
  assertGlossaryPathsExist(await missingGlossaryPaths(root, glossaryPaths));
  glossaryPathCount = glossaryPaths.length;
} else {
  const documented = documentedSourceDirectories(agentsSource);
  const existing = await Promise.all(documented.map(async (path) =>
    await stat(resolve(root, path)).then((entry) => entry.isDirectory() ? path : null, () => null),
  ));
  assertSourceDirectoryLayout(agentsSource, existing.filter((path): path is string => path !== null), false);
  console.log('Documentation completeness deferred to gate:full: source-directory inventory, architecture coverage, section maps, documentation indexes, package-script aliases and glossary paths.');
}

// ---------------------------------------------------------------------------
// Source citations from the specification and decision record into the tree.
//
// `.codex/`, `docs/adr/` and `docs/plan/` cite source by `path/file.ts:NNN` as
// a binding written position, and nothing checked either half:
// `assertSourcePinTargetsExist` verifies DECLARED pin paths only. The TRIM1
// audit found 123 cited paths that no longer exist at all — a reader following
// one lands nowhere, and an ADR that cites a moved file states a policy about
// a file the tree does not have.
//
// The PATH is checked and the line number is not. A line number cannot be
// verified without re-reading history, and a citation into the right file is
// still useful when the block has drifted a few lines; a citation into a path
// that no longer exists is not useful at all. Comment-side citations are the
// other half of the same defect and are gated by `comments:check` rule 1.
//
// The backlog is per document and ratcheted BOTH ways, like the UI contract's
// rule 13: a document that gains a dangling citation fails, and one that drops
// below its recorded number fails until the entry is lowered in the same
// commit. Repointing a citation is a documentation edit, so the list shrinks
// by ordinary work rather than by a sweep.
// ---------------------------------------------------------------------------
const CITING_DOCUMENT_ROOTS = ['.codex', 'docs/adr', 'docs/plan'] as const;

export const SOURCE_CITATION_PATTERN =
  /\b((?:src|scripts|tests|supabase)\/[\w./-]+\.(?:ts|tsx|mjs|js|sql)):\d+/gu;

/** Every `path/file.ts:NNN` target cited by one document, in order, duplicates kept. */
export function citedSourcePaths(markdown: string): string[] {
  return [...markdown.matchAll(SOURCE_CITATION_PATTERN)].map((match) => match[1] ?? '');
}

/**
 * Dangling citations per document, measured on the tree TRIM1 landed on.
 * Every entry is a path that no longer exists; repoint it and lower the number
 * in the same commit. ADR 0068's and ADR 0058's rows are the ones the audit
 * verified by hand: both cite `AgentRunWorkspace.tsx` at its pre-move path.
 */
export const DANGLING_SOURCE_CITATION_BACKLOG: Readonly<Record<string, number>> = {
  '.codex/ax11-decision-surfaces.md': 2,
  '.codex/ax13-reference-attachments.md': 9,
  '.codex/ax14-region-briefs.md': 6,
  '.codex/ax15-standing-project-brief.md': 5,
  '.codex/ax16-scope-pill.md': 7,
  '.codex/ax17-project-fanout.md': 4,
  '.codex/ax18-review-inbox.md': 12,
  '.codex/ax2-region-seam.md': 1,
  '.codex/ax20-overnight-shift.md': 1,
  '.codex/ax21-library-restore-point.md': 1,
  '.codex/ax22-numeric-verification.md': 1,
  '.codex/ax23-segment-consent.md': 3,
  '.codex/ax25-informed-repair.md': 1,
  '.codex/ax29-ghost-run.md': 1,
  '.codex/ax30-critic-bench.md': 1,
  '.codex/ax32-procedure-provenance.md': 2,
  '.codex/ax33-touch-review.md': 1,
  '.codex/ax4-authority-round.md': 7,
  '.codex/ax5-brief-object-and-queue.md': 2,
  '.codex/ax6-assignment-record.md': 2,
  '.codex/ax7-trust-track-record.md': 1,
  '.codex/ax8-cost-disclosure.md': 6,
  '.codex/ax9-park-and-resume.md': 5,
  '.codex/fa1a-deadline.md': 3,
  '.codex/fa7-task-success-benchmark.md': 1,
  '.codex/fa7a-benchmark.md': 4,
  '.codex/imp13-a-automation-unpin.md': 2,
  '.codex/imp13-c-retinex-surround.md': 1,
  '.codex/imp16-a-tonal-brushes.md': 1,
  '.codex/imp16-b-brush-engine.md': 1,
  '.codex/imp16-e-vector-paths.md': 1,
  '.codex/imp17-a-green-loop.md': 2,
  '.codex/imp17-e-print-metadata.md': 1,
  '.codex/imp17-sweep-brief.md': 1,
  '.codex/imp18-a-parity-gate.md': 3,
  '.codex/imp18-d-checkpoint-rewind.md': 2,
  '.codex/imp18-e-structured-params.md': 2,
  '.codex/imp18-f-agent-policy.md': 4,
  '.codex/imp18-g-mcp-companion.md': 1,
  '.codex/imp19-a-incremental-compositing.md': 1,
  '.codex/imp19-b-color-managed-tiff.md': 3,
  '.codex/imp19-c-human-byte-admission.md': 5,
  '.codex/imp19-d-quick-mask.md': 2,
  '.codex/imp19-e-structure-hygiene.md': 11,
  '.codex/imp20-f-carried-debt.md': 1,
  '.codex/imp28-pixel-provenance-inspector.md': 1,
  '.codex/imp32-photo-action-parameters.md': 1,
  '.codex/imp33-editable-pen-anchors.md': 5,
  '.codex/imp48-blend-if.md': 1,
  '.codex/imp53-tool-registry.md': 2,
  '.codex/imp55-audit-remainder.md': 1,
  '.codex/imp57-on-device-cognition-and-autonomy.md': 2,
  '.codex/imp59-the-remainder.md': 2,
  '.codex/imp60b-budget.md': 12,
  '.codex/imp60d-blur.md': 11,
  '.codex/imp61b-plan-observation-budget.md': 9,
  '.codex/imp61c-undo-net-scale.md': 6,
  '.codex/imp61e-provider-cliffs.md': 10,
  '.codex/imp61f-proposal-identity-and-grammar.md': 10,
  '.codex/j1-response-plan.md': 8,
  // SPLIT (2026-09-17): `tests/e2e/editor-canary.spec.ts` became three
  // `<topic>.editor-canary.spec.ts` shards (see nightly.yml's browser matrix).
  // Historical specs that cite the old file are not rewritten, so the four
  // entries below carry one dangling citation each for it (north-star's one
  // on top of its thirty).
  '.codex/north-star-ux-agent-improvements.md': 33,
  '.codex/rh1-consumer-audit/verify-docs-tests.md': 35,
  '.codex/ux5-20260914-finish-what-you-start.md': 3,
  '.codex/ux6-20260914-check-the-thing-itself.md': 3,
  // OAS M2 (ADR 0088): this RH1 audit file pins seven citations to commit
  // ff15e7f8's tree, where the region rung still lived at
  // `src/ui/automation/localRegion/`. Historical audit evidence is not
  // repointed, so it is recorded here rather than rewritten.
  '.codex/rh1-consumer-audit/baseline-candidates.txt': 35,
  '.codex/tsp5-source-worker-scaling-and-browser-hardware.md': 3,
  'docs/adr/0056-bounded-transport-retry-on-rate-limit.md': 4,
  'docs/adr/0058-agent-assignment-record.md': 5,
  'docs/adr/0060-per-document-interactive-review.md': 1,
  'docs/adr/0061-segment-scoped-preview-consent.md': 2,
  'docs/adr/0062-preauthorized-repair-default-posture.md': 1,
  'docs/adr/0065-durable-trust-graduation.md': 3,
  'docs/adr/0066-centaur-turn-human-step.md': 2,
  'docs/adr/0067-numeric-verification-evidence.md': 2,
  'docs/plan/08-creative-studio-and-designer-team.md': 2,
  'docs/plan/17-comment-audit-2026-09-16.md': 2,
  // Historical citations retain their pre-retirement source revision in the retirement import map.
  '.codex/ac1-turn-two-consent-fence.md': 1,
  '.codex/ax10-goal-composition.md': 1,
  '.codex/cr1-canvas-reply.md': 14,
  '.codex/cr2-numbers-are-our-job.md': 16,
  '.codex/cr3-the-handle.md': 26,
  '.codex/cr4-undo-is-the-consent.md': 17,
  '.codex/cr5-the-fan.md': 15,
  '.codex/cr6-marks-on-the-photo.md': 29,
  '.codex/cr7-circle-it.md': 15,
  '.codex/cr8-the-critics-speak.md': 16,
  '.codex/north-star-canvas-reply.md': 1,
  '.codex/north-star-frontier-agency-plan.md': 1,
  '.codex/rh1-consumer-audit/REPORT.md': 6,
  '.codex/rh1-consumer-audit/service-worker.md': 7,
  '.codex/rh1-consumer-audit/scripts.md': 1,
  '.codex/rh1-consumer-audit/verify-scripts-sw.md': 3,
  '.codex/rh1-consumer-audit/tests.md': 10,
  '.codex/rh1-consumer-audit/verify-package-dotfiles.md': 1,
  // Historical citations retain their pre-retirement source revision in the retirement import map.
  '.codex/cc3-continuous-canvas-experience.md': 1,
  '.codex/cc6-references-and-series-memory.md': 4,
  // +2 after retiring the dormant AX17 project fan-out substrate (agentProjectFanOutPlan.ts citations).
  '.codex/imp60c-cassette.md': 8,
  '.codex/imp61d-workspace-decomposition-scanner-first.md': 1,
  '.codex/cr9-do-this-to-the-rest.md': 5,
  '.codex/north-star-creative-continuity.md': 2,
  '.codex/ux7-20260915-feel-finished.md': 1,
  '.codex/ux9-20260916-close-the-census.md': 3,
  // Historical citations retain their pre-retirement source revision in the retirement import map.
  '.codex/cc0-contracts-and-authority.md': 1,
  '.codex/cc4-instruments-and-directions.md': 1,
  '.codex/cc9-integration-and-wave-execution.md': 1,
  '.codex/ns1-namespaced-process-globals.md': 1,
  // Earlier reports retain the Playwright and census citations from ADR 0142’s pre-removal tree.
  '.codex/gia-multitask-assignments.md': 1,
  '.codex/gia-steerable-assignment.md': 1,
  '.codex/mkt2-marketplace-editor-ui.md': 7,
  '.codex/ux166-delayed-review-presentation-ownership.md': 1,
  '.codex/ux4-20260914-name-the-thing.md': 1,
  // Specs that cite tests or modules deleted in the 2026-12-22 library test cull.
  '.codex/cc2-regions-and-preservation.md': 1,
  '.codex/imp61a-fa7-benchmark-landing.md': 1,
};

export interface DanglingCitation {
  document: string;
  target: string;
}

export function danglingCitationCounts(
  citations: readonly DanglingCitation[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { document } of citations) counts.set(document, (counts.get(document) ?? 0) + 1);
  return counts;
}

export function danglingCitationFailures(
  citations: readonly DanglingCitation[],
  documents: readonly string[],
  backlog: Readonly<Record<string, number>> = DANGLING_SOURCE_CITATION_BACKLOG,
): string[] {
  const counts = danglingCitationCounts(citations);
  const failures: string[] = [];
  for (const [document, found] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
    const allowed = backlog[document] ?? 0;
    if (found <= allowed) continue;
    const targets = citations
      .filter((citation) => citation.document === document)
      .map(({ target }) => target);
    failures.push(
      `  - ${document}: ${found.toString()} dangling citation(s), ${allowed.toString()} recorded. `
      + `Repoint: ${[...new Set(targets)].join(', ')}`,
    );
  }
  for (const [document, allowed] of Object.entries(backlog).sort(([a], [b]) => a.localeCompare(b))) {
    if (!documents.includes(document)) {
      failures.push(`  - ${document}: recorded in the backlog and no longer a cited document. Delete the entry.`);
      continue;
    }
    const found = counts.get(document) ?? 0;
    if (found >= allowed) continue;
    failures.push(
      `  - ${document}: ${allowed.toString()} recorded and ${found.toString()} remain. `
      + `Lower that entry to ${found.toString()} (or delete it at zero) in the same commit that repointed them.`,
    );
  }
  return failures;
}

const citingDocuments: string[] = [];
for (const directory of CITING_DOCUMENT_ROOTS) {
  const entries = await readdir(resolve(root, directory), { encoding: 'utf8', recursive: true });
  for (const entry of entries) {
    const path = `${directory}/${entry.split(sep).join('/')}`;
    if (!(await stat(resolve(root, path))).isFile()) continue;
    citingDocuments.push(path);
  }
}
citingDocuments.sort();

const danglingCitations: DanglingCitation[] = [];
let citedSourceCount = 0;
const citationTargetExists = new Map<string, boolean>();
for (const document of citingDocuments) {
  for (const target of citedSourcePaths(await readFile(resolve(root, document), 'utf8'))) {
    citedSourceCount += 1;
    let exists = citationTargetExists.get(target);
    if (exists === undefined) {
      exists = await stat(resolve(root, target)).then(() => true, () => false);
      citationTargetExists.set(target, exists);
    }
    if (!exists) danglingCitations.push({ document, target });
  }
}

const citationFailures = danglingCitationFailures(danglingCitations, citingDocuments);
if (citationFailures.length > 0) {
  throw new Error(
    [
      'Source citations from .codex/, docs/adr/ and docs/plan/ no longer resolve.',
      'A cited path must exist; the line number is not checked.',
      ...citationFailures,
    ].join('\n'),
  );
}

// ---------------------------------------------------------------------------
// Instruction-doc enforcement (scripts/docs-check/): stale references
// (anchors, backticked repo paths, `npm run` names) with a shrink-only
// backlog, private paths in tracked Markdown and the agent kit, additive
// package.json scripts against the merge base, and the dependency policy.
// `.claude/agents/*.md` also gets the local-link check the guides get.
// Tracked files with the same name but for capitals or .ts/.tsx fail here too.
// ---------------------------------------------------------------------------
const tracked = trackedFiles(root);
const sameNames = sameNameFailures(tracked);
if (sameNames.length > 0) throw new Error(sameNames.join('\n'));
for (const file of referenceCheckedFiles(markdownFiles, tracked)) {
  if (markdownByFile.has(file)) continue;
  await checkMarkdownReferences(root, file, await readFile(resolve(root, file), 'utf8'), runListings);
}
const instructionDocs = runInstructionDocChecks(root, markdownFiles);
for (const notice of instructionDocs.notices) console.log(notice);

console.log(
  `Documentation checks passed: ${markdownFiles.length.toString()} Markdown files, ${canonicalScreenshotNames.length.toString()} canonical screenshots, ${liveEvidenceFrameCount.toString()} dated live-evidence frames, the social card, ${declaredTokens.length.toString()} mirrored design tokens, ${documentedDirectoryCount.toString()} documented source directories, ${indexedEntryCount.toString()} entries across ${DOCUMENTATION_INDEXES.length.toString()} indexes, ${glossaryPathCount.toString()} verified glossary paths, ${citedSourceCount.toString()} checked source citations across ${citingDocuments.length.toString()} specification and decision documents, and ${derivedClaims.length.toString()} registry-derived feature counts (${featureCounts.operations.toString()} ops / ${featureCounts.blendModes.toString()} blend modes).`,
);
console.log(
  `Instruction-doc checks passed: ${instructionDocs.referenceFiles.toString()} files checked for stale references (${instructionDocs.staleBacklog.toString()} in the shrink-only backlog), ${instructionDocs.privacyFiles.toString()} tracked text and agent-kit files free of new private paths (${instructionDocs.privacyBacklogLines.toString()} backlog lines), package scripts additive against ${instructionDocs.scriptsBase}, ${instructionDocs.dependencies.toString()} dependencies within policy.`,
);
