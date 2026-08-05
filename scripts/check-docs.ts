import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const markdownFiles = [
  'README.md',
  'docs/ARCHITECTURE.md',
  'docs/USER_GUIDE.md',
  'docs/screenshots/README.md',
  'docs/DATABASE_ARCHITECTURE.md',
  'docs/DEPLOYMENT.md',
  'docs/HOSTED_COSTS.md',
  'docs/HOSTED_DEPLOYMENT.md',
  'docs/adr/0001-hosted-control-plane-database.md',
  'docs/agents/verify-baseline.md',
  'docs/agents/bundle-audit.md',
  'docs/agents/e2e-discipline.md',
  'docs/agents/spec-authoring.md',
  'docs/agents/gpu-op-recipe.md',
  'docs/agents/automation-contracts.md',
] as const;
const userFacingMarkdownFiles = markdownFiles.slice(0, 3);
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

const indexHtml = await readFile(resolve(root, 'index.html'), 'utf8');
const ogSource = await readFile(resolve(root, 'public/og-image.svg'), 'utf8');

if (!indexHtml.includes('60 non-destructive ops, 61 blend modes')) {
  throw new Error('index.html social metadata is out of sync with the runtime feature counts.');
}

if (!ogSource.includes('60 operations') || !ogSource.includes('61 blend modes')) {
  throw new Error('public/og-image.svg is out of sync with the runtime feature counts.');
}

console.log(`Documentation checks passed: ${markdownFiles.length.toString()} Markdown files, ${expectedScreenshots.length.toString()} screenshots, and the social card.`);
