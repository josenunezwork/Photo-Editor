import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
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
import { encodePngBytes, readImageRgba } from '../engine-eval/imageIo';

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
  readonly writeOutputs?: boolean;
}

export interface RunRoleProgramFilesResult extends RunRoleProgramCatalogueResult {
  readonly writtenFiles: readonly string[];
}

function resolveRoleProgramInput(programOrMethod: unknown, parameters?: RoleProgramParameters): RoleProgram {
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
  for (const filePath of input.photoPaths) {
    const abs = resolve(filePath);
    const rawBytes = await readFile(abs);
    const sourceSha256 = createHash('sha256').update(rawBytes).digest('hex');
    const source = await readImageRgba(abs);
    photos.push({
      photoId: basename(abs),
      source,
      sourceSha256,
    });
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
    await mkdir(outDir, { recursive: true });
    for (const row of result.photos) {
      const targetName = `${row.photoId.replace(/\.[^.]+$/, '')}-result.png`;
      const targetPath = join(outDir, targetName);
      await writeFile(targetPath, encodePngBytes(row.raster));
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
        tokensUsed: result.tokensUsed,
        providerCalls: result.providerCalls,
        spendMicros: result.spendMicros,
      }, null, 2) + '\n',
      'utf8',
    );
    writtenFiles.push(summaryPath);
  }

  return { ...result, writtenFiles };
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
