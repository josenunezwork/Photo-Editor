import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import {
  buildCatalogueFramingRoleProgram,
  compileMethodV6ToRoleProgram,
  parseRoleProgram,
} from '@/lib/automation/generalImage/roleProgram';
import {
  createFallbackCataloguePorts,
  InMemoryLayerRenderCache,
  runRoleProgramCatalogue,
  type CataloguePhotoInput,
  type RunRoleProgramCatalogueResult,
} from '@/lib/automation/generalImage/catalogueLayerRunner';
import type {
  LayerProgramCataloguePorts,
  RoleProgram,
  RoleProgramParameters,
  RoleProgramRuntimeTier,
} from '@/lib/automation/generalImage/roleProgramTypes';
import { encodePngBytes } from '../engine-eval/imageIo';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { readRegularMethodFile } from './methodFileIO';
import { resolveCatalogueSubject } from './localMethod';
import { inside } from './storage';

export interface RunRoleProgramFilesInput {
  /** Either a parsed `RoleProgram` or a `general-image-method-v6` definition object. */
  readonly programOrMethod: unknown;
  readonly photoPaths: readonly string[];
  readonly outDir?: string;
  readonly tier?: RoleProgramRuntimeTier;
  readonly ports?: LayerProgramCataloguePorts;
  readonly parameters?: RoleProgramParameters;
  readonly perPhotoCapMicros?: number | null;
  readonly learnBrandMarks?: boolean;
  readonly matteMethod?: unknown;
  readonly matteDirectory?: string;
  readonly writeOutputs?: boolean;
  readonly signal?: AbortSignal;
}

export interface RunRoleProgramFilesResult extends RunRoleProgramCatalogueResult {
  readonly writtenFiles: readonly string[];
  readonly failedInputs: readonly { readonly photo: string; readonly reason: string }[];
}

export function resolveRoleProgramInput(programOrMethod: unknown, parameters?: RoleProgramParameters): RoleProgram {
  const direct = parseRoleProgram(programOrMethod);
  if (direct) return direct;
  return compileMethodV6ToRoleProgram(programOrMethod, { parameters });
}

/**
 * Runs a role-bound `LayerProgram` (or compiled saved v6 method) across image files on disk
 * at 0 LLM tokens per photo, computing set summary and measurement-driven outlier escalation.
 */
export async function runRoleProgramCatalogueFiles(
  input: RunRoleProgramFilesInput,
): Promise<RunRoleProgramFilesResult> {
  const template = resolveRoleProgramInput(input.programOrMethod, input.parameters);
  const photos: CataloguePhotoInput[] = [];
  const failedInputs: RunRoleProgramFilesResult['failedInputs'][number][] = [];
  const names = input.photoPaths.map(path => basename(path).replace(/\.[^.]+$/, ''));
  if (new Set(names.map(name => name.toLowerCase())).size !== names.length) throw new Error('Catalogue output names would collide.');
  let decoder: Promise<BrowserColorDecoder> | undefined;
  try {
    for (const filePath of input.photoPaths) {
      input.signal?.throwIfAborted();
      const abs = resolve(filePath);
      const photoId = basename(abs);
      try {
        const rawBytes = await readRegularMethodFile(abs, 128 * 1024 ** 2);
        const sourceSha256 = createHash('sha256').update(rawBytes).digest('hex');
        const decoded = await decodeSourceSrgb(rawBytes, () => decoder ??= startBrowserColorDecoder());
        if (!decoded.ok) {
          failedInputs.push({ photo: photoId, reason: decoded.reason });
          continue;
        }
        const { width, height, rgba } = decoded.source;
        const subject = input.matteDirectory && input.matteMethod
          ? await resolveCatalogueSubject(input.matteMethod, { width, height, rgba },
            sourceSha256, { matteDirectory: input.matteDirectory })
          : null;
        if (subject?.evidence.refusalReason) {
          failedInputs.push({ photo: photoId, reason: subject.evidence.refusalReason });
          continue;
        }
        photos.push({ photoId, source: { width, height, data: rgba }, sourceSha256,
          ...(subject?.evidence.alpha ? { subjectMask: subject.evidence.alpha } : {}) });
      } catch {
        failedInputs.push({ photo: photoId, reason: 'source-could-not-be-decoded' });
      }
    }
  } finally {
    // Failed decoder startup is already reflected in the affected inputs.
    await (await decoder?.catch(() => undefined))?.close();
  }

  const ports = input.ports ?? createFallbackCataloguePorts(input.tier ?? 'browser-only');
  const cache = new InMemoryLayerRenderCache(Math.max(32, photos.length * 4));
  const result = await runRoleProgramCatalogue({
    template,
    photos,
    ports,
    cache,
    parameters: input.parameters,
    learnBrandMarks: input.learnBrandMarks,
    perPhotoCapMicros: input.perPhotoCapMicros,
  });

  const writtenFiles: string[] = [];
  if (input.outDir && input.writeOutputs !== false) {
    const outDir = resolve(input.outDir);
    input.signal?.throwIfAborted();
    await mkdir(outDir);
    for (const row of result.photos) {
      const targetName = `${row.photoId.replace(/\.[^.]+$/, '')}-result.png`;
      // Only clean, non-outlier photos are published in the output root; held drafts go under needs-check/.
      const held = row.verdict.state !== 'clean' || row.outlier !== null;
      if (held) await mkdir(join(outDir, 'needs-check'), { recursive: true });
      const targetPath = join(outDir, held ? 'needs-check' : '', targetName);
      input.signal?.throwIfAborted();
      await writeFile(targetPath, encodePngBytes(row.raster), { flag: 'wx' });
      writtenFiles.push(targetPath);
    }
    const summaryPath = join(outDir, 'set-summary.json');
    await writeFile(
      summaryPath,
      JSON.stringify({
        templateDigest: result.templateDigest,
        summary: result.summary,
        outliers: result.outliers,
        escalationPlan: result.escalationPlan,
        failedInputs,
        tokensUsed: result.tokensUsed,
        providerCalls: result.providerCalls,
        spendMicros: result.spendMicros,
      }, null, 2) + '\n',
      { encoding: 'utf8', flag: 'wx' },
    );
    writtenFiles.push(summaryPath);
  }

  return { ...result, writtenFiles, failedInputs };
}

export async function runRoleProgramCatalogueDirectory(input: {
  readonly programOrMethod: unknown;
  readonly input: string;
  readonly outDir: string;
  readonly photoNames?: readonly string[];
  readonly parameters?: RoleProgramParameters;
  readonly learnBrandMarks?: boolean;
  readonly matteMethod?: unknown;
  readonly matteDirectory?: string;
  readonly signal?: AbortSignal;
  readonly dryRun?: boolean;
  readonly log?: (line: string) => void;
}): Promise<RunRoleProgramFilesResult | null> {
  const template = resolveRoleProgramInput(input.programOrMethod, input.parameters);
  const root = await realpath(input.input);
  const outDir = resolve(input.outDir);
  if (inside(root, outDir) || inside(outDir, root)) throw new Error('Input and output must be separate.');
  const supported = (name: string) => ['.jpeg', '.jpg', '.png', '.webp'].includes(extname(name).toLowerCase());
  const photos = input.photoNames?.length ? [...input.photoNames] :
    (await readdir(root, { withFileTypes: true })).filter(entry => entry.isFile() && supported(entry.name)).map(entry => entry.name).sort();
  if (!photos.length || new Set(photos).size !== photos.length || photos.some(name => basename(name) !== name || !supported(name))) {
    throw new Error('Provide a nonempty set of distinct photo filenames from the input directory.');
  }
  const photoPaths = photos.map(name => join(root, name));
  for (const path of photoPaths) {
    if (!(await lstat(path)).isFile() || await realpath(path) !== path) throw new Error('Catalogue input must be a regular photo file.');
  }
  if (input.dryRun) {
    input.log?.(JSON.stringify({ type: 'dry-run', photos, providerCalls: 0, spendMicros: 0 }));
    return null;
  }
  return runRoleProgramCatalogueFiles({
    programOrMethod: template,
    photoPaths,
    outDir,
    parameters: input.parameters,
    learnBrandMarks: input.learnBrandMarks,
    matteMethod: input.matteMethod,
    matteDirectory: input.matteDirectory,
    signal: input.signal,
  });
}

/**
 * Convenience builder matching the standard 1000 x 1000 white catalogue framing prompt
 * at 0 LLM tokens (no model authoring call required).
 */
export function catalogueFramingRoleProgramFromPrompt(prompt: string): RoleProgram {
  const size = /\b(\d+)\s*[×x]\s*(\d+)\s*px\b/i.exec(prompt);
  const padding = /\b(\d+)\s*px (?:of padding|on each end)/i.exec(prompt);
  if (!size || !padding) {
    throw new Error('Catalogue framing prompt requires explicit dimensions and pixel padding.');
  }
  const width = Number(size[1]);
  const height = Number(size[2]);
  const margin = Number(padding[1]) / Math.max(width, height);
  const removeCornerMarks = /(?:^|[.!?]\s+)remove (?:the|any|a|an) (?:[a-z-]+ ){0,3}corner (?:brand )?(?:badge|logo)\b/i.test(prompt);
  return buildCatalogueFramingRoleProgram({
    name: 'Catalogue framing',
    width,
    height,
    margin,
    background: [255, 255, 255],
    removeCornerMarks,
    shadow: 'remove',
  });
}
