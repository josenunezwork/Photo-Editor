import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BLEND_MODES, type BlendModeDefinition } from '../src/engine/blendModes';
import { LAYER_STYLE_PRESETS } from '../src/engine/layerStylePresets';
import { OP_DEFINITIONS, opDefinitionsByCategory } from '../src/engine/ops/registry';
import { OP_PRESETS } from '../src/engine/ops/presets';
import { LAYER_STYLE_LABELS } from '../src/lib/layerStyleMeta';
import { canonicalScreenshotNames, docsScreenshotManualHomes } from './docs-screenshot-manifest';

const root = fileURLToPath(new URL('../', import.meta.url));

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
    const currentStats = await lstat(current);
    if (currentStats.isSymbolicLink()) {
      throw new Error(`Documentation target must not traverse a symbolic link: ${current}`);
    }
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
const actualScreenshots = (await readdir(screenshotDirectory))
  .filter((name) => /\.(?:avif|gif|jpe?g|png|webp)$/iu.test(name))
  .sort();

if (JSON.stringify(actualScreenshots) !== JSON.stringify(canonicalScreenshotNames)) {
  throw new Error(`docs/screenshots must contain exactly the canonical raster-image set. Found: ${actualScreenshots.join(', ')}`);
}

for (const { name: screenshot, manual } of docsScreenshotManualHomes) {
  await assertJpeg('docs/screenshots/' + screenshot, { height: 720, width: 1280 }, 500_000);
  const referenced = markdownByFile.get(manual)?.includes('screenshots/' + screenshot) ?? false;

  if (!referenced) {
    throw new Error(`Documentation screenshot ${screenshot} must be embedded in its manual home: ${manual}`);
  }
}

// Dated live-provider evidence is deliberately outside the deterministic
// canonical atlas, but it is still published documentation. Every retained
// frame must be a whole-window 1440x900 JPEG, stay within the same 500 kB
// review budget, and be explained by its run-local README. The capture harness
// atomically publishes complete nested scenario directories; this gate binds
// retained bytes to the dated source/evaluator record and catches later drift.
const liveEvidenceRoot = resolve(root, 'docs/evidence/live-gemini');
await assertExactPath(liveEvidenceRoot);
const liveEvidenceRunEntries = await readdir(liveEvidenceRoot, { withFileTypes: true });
const invalidLiveEvidenceRunEntry = liveEvidenceRunEntries.find((entry) => !entry.isDirectory());
if (invalidLiveEvidenceRunEntry) {
  throw new Error(
    `docs/evidence/live-gemini may contain only real dated run directories. Found: ${invalidLiveEvidenceRunEntry.name}`,
  );
}
const liveEvidenceRuns = liveEvidenceRunEntries
  .map((entry) => entry.name)
  .sort();
const liveEvaluatorSourceFiles = [
  'playwright.agent-live.config.ts',
  'scripts/agent-run-live-admission.ts',
  'scripts/agent-run-live-browser-eval.ts',
  'tests/e2e/agent-run-live-fixtures.ts',
  'tests/e2e/agent-run-live-score.ts',
  'tests/e2e/agent-run.live-gemini.spec.ts',
  'tests/e2e/live-gemini-evidence-publication.ts',
].sort();
let liveEvidenceFrameCount = 0;
for (const run of liveEvidenceRuns) {
  if (!/^\d{4}-\d{2}-\d{2}(?:-[a-z0-9-]+)?$/u.test(run)) {
    throw new Error(`Live Gemini evidence directory must use a date label: ${run}`);
  }
  const runPath = `docs/evidence/live-gemini/${run}`;
  const runReadme = await readFile(resolve(root, runPath, 'README.md'), 'utf8');
  const manifestValue = JSON.parse(
    await readFile(resolve(root, runPath, 'evidence.json'), 'utf8'),
  ) as unknown;
  if (!manifestValue || typeof manifestValue !== 'object' || Array.isArray(manifestValue)) {
    throw new Error(`${runPath}/evidence.json must contain one evidence object.`);
  }
  const manifest = manifestValue as Record<string, unknown>;
  if (manifest.version !== 2 || !manifest.frames || typeof manifest.frames !== 'object' || Array.isArray(manifest.frames)) {
    throw new Error(`${runPath}/evidence.json must contain version 2 and a frame manifest.`);
  }
  const sourceRevision = manifest.sourceRevision;
  const sourceRevisionRecord = sourceRevision as Record<string, unknown>;
  if (
    manifest.capturedOn !== run.slice(0, 10) ||
    typeof manifest.model !== 'string' ||
    typeof manifest.profile !== 'string' ||
    typeof manifest.fixture !== 'string' ||
    typeof manifest.reviewerDisposition !== 'string' ||
    !sourceRevision ||
    typeof sourceRevision !== 'object' ||
    Array.isArray(sourceRevision) ||
    !/^[a-f0-9]{40}$/u.test(String(sourceRevisionRecord.commit ?? '')) ||
    sourceRevisionRecord.state !== 'clean-committed-harness'
  ) {
    throw new Error(`${runPath}/evidence.json must pin its date, model/profile, fixture, source revision, and reviewer disposition.`);
  }
  const evaluatorSourceSha256 = sourceRevisionRecord.evaluatorSourceSha256;
  if (
    !evaluatorSourceSha256 ||
    typeof evaluatorSourceSha256 !== 'object' ||
    Array.isArray(evaluatorSourceSha256)
  ) {
    throw new Error(`${runPath}/evidence.json must pin the committed evaluator source digests.`);
  }
  const evaluatorSourceRecords = evaluatorSourceSha256 as Record<string, unknown>;
  if (
    JSON.stringify(Object.keys(evaluatorSourceRecords).sort()) !== JSON.stringify(liveEvaluatorSourceFiles) ||
    Object.values(evaluatorSourceRecords).some((digest) => !/^[a-f0-9]{64}$/u.test(String(digest)))
  ) {
    throw new Error(`${runPath}/evidence.json must pin exactly the approved evaluator sources with SHA-256 digests.`);
  }
  const sourceCommit = String(sourceRevisionRecord.commit);
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', sourceCommit, 'HEAD'], {
      cwd: root,
      stdio: 'ignore',
    });
    for (const sourceFile of liveEvaluatorSourceFiles) {
      const sourceBytes = execFileSync('git', ['show', `${sourceCommit}:${sourceFile}`], {
        cwd: root,
        encoding: 'buffer',
        maxBuffer: 5_000_000,
      });
      const sourceDigest = createHash('sha256').update(sourceBytes).digest('hex');
      if (evaluatorSourceRecords[sourceFile] !== sourceDigest) {
        throw new Error(`${sourceFile} does not match its committed evaluator SHA-256 digest.`);
      }
    }
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${runPath}/evidence.json does not resolve to its exact committed evaluator sources: ${detail}`);
  }
  if (!Array.isArray(manifest.scenarios) || manifest.scenarios.length === 0) {
    throw new Error(`${runPath}/evidence.json must contain at least one scenario record.`);
  }
  const expectedScenarioFrames: string[] = [];
  const captureFramesByPath = new Map<string, Record<string, unknown>>();
  const seenScenarioSlugs = new Set<string>();
  for (const scenarioValue of manifest.scenarios) {
    if (!scenarioValue || typeof scenarioValue !== 'object' || Array.isArray(scenarioValue)) {
      throw new Error(`${runPath}/evidence.json contains an invalid scenario record.`);
    }
    const scenario = scenarioValue as Record<string, unknown>;
    const slug = scenario.slug;
    const receiptScore = scenario.receiptScore;
    const receiptScoreRecord = receiptScore as Record<string, unknown>;
    if (
      typeof slug !== 'string' ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug) ||
      seenScenarioSlugs.has(slug) ||
      typeof scenario.testTitle !== 'string' ||
      scenario.result !== 'passed' ||
      scenario.companionTurnPosts !== 1 ||
      typeof scenario.upstreamGeminiDispatches !== 'number' ||
      !Number.isSafeInteger(scenario.upstreamGeminiDispatches) ||
      Number(scenario.upstreamGeminiDispatches) < 1 ||
      Number(scenario.upstreamGeminiDispatches) > 2 ||
      typeof scenario.proof !== 'string' ||
      !receiptScore ||
      typeof receiptScore !== 'object' ||
      Array.isArray(receiptScore) ||
      JSON.stringify(Object.keys(receiptScoreRecord).sort()) !==
        JSON.stringify(['clean', 'mutationAuthority', 'mutationCount', 'visualCount']) ||
      receiptScoreRecord.clean !== true ||
      receiptScoreRecord.mutationAuthority !== 1 ||
      receiptScoreRecord.mutationCount !== 1 ||
      receiptScoreRecord.visualCount !== 2
    ) {
      throw new Error(`${runPath}/evidence.json contains an incomplete or out-of-policy scenario record.`);
    }
    seenScenarioSlugs.add(slug);
    const expectedBasenames = [
      `${slug}-01-preview-before-consent.jpg`,
      `${slug}-02-proposal-before-approval.jpg`,
      `${slug}-03-result-awaiting-decision.jpg`,
      `${slug}-04-receipt-ledger.jpg`,
    ];
    const scenarioDirectory = resolve(root, runPath, slug);
    const scenarioEntries = await readdir(scenarioDirectory, { withFileTypes: true });
    if (
      scenarioEntries.some((entry) => !entry.isFile()) ||
      JSON.stringify(scenarioEntries.map((entry) => entry.name).sort()) !==
        JSON.stringify([...expectedBasenames, 'capture.json'].sort())
    ) {
      throw new Error(`${runPath}/${slug} must be one complete atomically published scenario directory.`);
    }
    const captureValue = JSON.parse(
      await readFile(resolve(scenarioDirectory, 'capture.json'), 'utf8'),
    ) as unknown;
    if (!captureValue || typeof captureValue !== 'object' || Array.isArray(captureValue)) {
      throw new Error(`${runPath}/${slug}/capture.json must contain one capture object.`);
    }
    const capture = captureValue as Record<string, unknown>;
    const captureFrames = capture.frames;
    if (
      JSON.stringify(Object.keys(capture).sort()) !== JSON.stringify([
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
      ]) ||
      capture.version !== 1 ||
      capture.scenario !== slug ||
      capture.result !== scenario.result ||
      capture.reviewStatus !== 'captured-awaiting-human-review' ||
      capture.testTitle !== scenario.testTitle ||
      capture.companionTurnPosts !== scenario.companionTurnPosts ||
      capture.upstreamGeminiDispatches !== scenario.upstreamGeminiDispatches ||
      capture.proof !== scenario.proof ||
      JSON.stringify(capture.receiptScore) !== JSON.stringify(receiptScore) ||
      !captureFrames ||
      typeof captureFrames !== 'object' ||
      Array.isArray(captureFrames) ||
      JSON.stringify(Object.keys(captureFrames as Record<string, unknown>).sort()) !==
        JSON.stringify(expectedBasenames.sort())
    ) {
      throw new Error(`${runPath}/${slug}/capture.json no longer matches its reviewed scenario record.`);
    }
    for (const basename of expectedBasenames) {
      const relativeImage = `${slug}/${basename}`;
      expectedScenarioFrames.push(relativeImage);
      const captureFrame = (captureFrames as Record<string, unknown>)[basename];
      if (!captureFrame || typeof captureFrame !== 'object' || Array.isArray(captureFrame)) {
        throw new Error(`${runPath}/${slug}/capture.json has no metadata for ${basename}.`);
      }
      captureFramesByPath.set(relativeImage, captureFrame as Record<string, unknown>);
    }
  }
  const topLevelEntries = await readdir(resolve(root, runPath), { withFileTypes: true });
  const expectedTopLevelEntries = [
    'README.md',
    'evidence.json',
    ...seenScenarioSlugs,
  ].sort();
  if (
    JSON.stringify(topLevelEntries.map((entry) => entry.name).sort()) !==
      JSON.stringify(expectedTopLevelEntries) ||
    topLevelEntries.some((entry) =>
      seenScenarioSlugs.has(entry.name) ? !entry.isDirectory() : !entry.isFile(),
    )
  ) {
    throw new Error(`${runPath} contains an unknown, staged, symlinked, or incomplete evidence entry.`);
  }
  const manifestFrames = manifest.frames as Record<string, unknown>;
  const images = expectedScenarioFrames.sort();
  if (images.length === 0) {
    throw new Error(`${runPath} must contain at least one reviewed evidence frame.`);
  }
  if (JSON.stringify(Object.keys(manifestFrames).sort()) !== JSON.stringify(images)) {
    throw new Error(`${runPath}/evidence.json must list exactly the retained evidence frames.`);
  }
  for (const image of images) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*\.jpg$/u.test(image)) {
      throw new Error(`${runPath}/${image} must be a lowercase kebab-case JPEG.`);
    }
    await assertJpeg(`${runPath}/${image}`, { height: 900, width: 1440 }, 500_000);
    const frame = manifestFrames[image];
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) {
      throw new Error(`${runPath}/evidence.json has no metadata for ${image}.`);
    }
    const frameRecord = frame as Record<string, unknown>;
    const bytes = await readFile(resolve(root, runPath, image));
    const digest = createHash('sha256').update(bytes).digest('hex');
    const captureFrame = captureFramesByPath.get(image);
    if (
      frameRecord.bytes !== bytes.length ||
      frameRecord.sha256 !== digest ||
      !captureFrame ||
      captureFrame.bytes !== bytes.length ||
      captureFrame.sha256 !== digest
    ) {
      throw new Error(`${runPath}/${image} no longer matches its byte count and SHA-256 manifest.`);
    }
    if (!runReadme.includes(`](${image})`)) {
      throw new Error(`${runPath}/${image} must be embedded in ${runPath}/README.md.`);
    }
  }
  liveEvidenceFrameCount += images.length;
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

console.log(
  `Documentation checks passed: ${markdownFiles.length.toString()} Markdown files, ${canonicalScreenshotNames.length.toString()} canonical screenshots, ${liveEvidenceFrameCount.toString()} dated live-evidence frames, the social card, ${declaredTokens.length.toString()} mirrored design tokens, and ${derivedClaims.length.toString()} registry-derived feature counts (${featureCounts.operations.toString()} ops / ${featureCounts.blendModes.toString()} blend modes).`,
);
