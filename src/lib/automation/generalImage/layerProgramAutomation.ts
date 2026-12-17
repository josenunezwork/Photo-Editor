import { sha256Bytes } from '@/lib/automation/core/digest';
import { hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  parseCompileLayerProgramRequest,
  parseRunLayerProgramRequest,
  type AutomationCompileLayerProgramRequest,
  type AutomationLayerProgramSource,
  type AutomationRunLayerProgramRequest,
  type AutomationRunRoleProgramRequest,
  type AutomationRunSpotHealRequest,
} from '@/lib/automation/recipe/layerProgramCommand';
import type { Raster } from './layerProgramTypes';
import {
  compileMethodV6ToRoleProgram,
  compileRoleProgramToLayerProgram,
  digestRoleProgram,
  parseRoleProgram,
} from './roleProgram';
import { createFallbackCataloguePorts, runRoleProgramPhoto } from './catalogueLayerRunner';
import type { RoleProgram, RoleProgramParameters } from './roleProgramTypes';
import { applySpotHealPatches, copySpotHealRegion, solveMarkedSpotHeal } from './markedSpotHeal';

function decodeSourceRaster(source: AutomationLayerProgramSource): Raster {
  const binary = atob(source.rgbaBase64);
  const data = Uint8Array.from(binary, ch => ch.charCodeAt(0));
  if (data.length !== source.width * source.height * 4) {
    throw new Error('invalid-layer-program-source');
  }
  return { width: source.width, height: source.height, data };
}

function resolveTemplate(
  request: { readonly roleProgramJson?: string; readonly methodJson?: string; readonly parameters?: RoleProgramParameters },
): RoleProgram {
  if (request.roleProgramJson !== undefined) {
    if (!hasNoDuplicateJsonKeys(request.roleProgramJson, 20)) throw new Error('invalid-role-program');
    const parsed = parseRoleProgram(JSON.parse(request.roleProgramJson));
    if (!parsed) throw new Error('invalid-role-program');
    return parsed;
  }
  if (request.methodJson !== undefined) {
    if (!hasNoDuplicateJsonKeys(request.methodJson, 24)) throw new Error('invalid-method-json');
    return compileMethodV6ToRoleProgram(JSON.parse(request.methodJson), { parameters: request.parameters });
  }
  throw new Error('invalid-layer-program-request');
}

function bytesToBase64Chunked(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32_768) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  }
  return btoa(binary);
}

/**
 * Detached compilation of a role-bound LayerProgram against caller-supplied straight-alpha sRGB pixels.
 * Zero LLM tokens, zero document/History mutations, zero provider/network calls.
 */
export async function compileAutomationLayerProgram(raw: AutomationCompileLayerProgramRequest) {
  const request = parseCompileLayerProgramRequest(raw);
  const template = resolveTemplate(request);
  const templateDigest = await digestRoleProgram(template);
  const source = decodeSourceRaster(request.source);
  const sourceSha256 = await sha256Bytes(source.data);
  const ports = createFallbackCataloguePorts(request.tier ?? 'browser-only');
  const atlas = await ports.buildAtlas(source, sourceSha256);
  const compiled = compileRoleProgramToLayerProgram(template, {
    sourceSha256,
    atlas,
    tier: ports.tier,
    parameters: request.parameters,
  });
  // A fixed place that could not be placed drops its layer or its protection: refuse rather than hand back that program.
  if (compiled.boxHolds?.length) throw new Error(compiled.boxHolds[0]);
  const checks = [...compiled.program.pre, ...compiled.program.post].flatMap(layer => ports.deriveChecks(layer));
  return {
    templateDigest,
    program: compiled.program,
    boundRoles: compiled.boundRoles,
    skippedOptionalLayerIds: compiled.skippedOptionalLayerIds,
    missingRequiredRoles: compiled.missingRequiredRoles,
    degradations: compiled.degradations,
    checks,
    tokensUsed: 0 as const,
    providerCalls: 0 as const,
  };
}

/**
 * Detached execution of a role-bound LayerProgram on caller-supplied straight-alpha sRGB pixels.
 * Returns detached PNG bytes, digests, verdict, and measurements; never mutates the document or contacts providers.
 */
async function runDetachedRoleProgram(request: AutomationRunRoleProgramRequest) {
  const template = resolveTemplate(request);
  const templateDigest = await digestRoleProgram(template);
  const source = decodeSourceRaster(request.source);
  const sourceSha256 = await sha256Bytes(source.data);
  const ports = createFallbackCataloguePorts(request.tier ?? 'browser-only');
  const result = await runRoleProgramPhoto({
    photoId: request.source.identity,
    source,
    sourceSha256,
    template,
    ports,
    target: request.target ?? 'native-keep',
    parameters: request.parameters,
  });
  const pngBytes = encodeRgba8Png({
    width: result.raster.width,
    height: result.raster.height,
    data: result.raster.data,
  });
  const pngSha256 = await sha256Bytes(pngBytes);
  return {
    templateDigest,
    program: result.program,
    verdict: result.verdict,
    measurement: result.measurement,
    degradations: result.degradations,
    output: {
      width: result.raster.width,
      height: result.raster.height,
      sha256: pngSha256,
      pngBase64: bytesToBase64Chunked(pngBytes),
    },
    tokensUsed: 0 as const,
    providerCalls: 0 as const,
    spendMicros: 0 as const,
  };
}

async function runDetachedSpotHeal(request: AutomationRunSpotHealRequest) {
  const source = decodeSourceRaster(request.source);
  const { points, exclude = [] } = request.spotHeal;
  const draft = solveMarkedSpotHeal({
    size: source, points,
    readRegion: rect => copySpotHealRegion(source.data, source.width, rect),
    coverageAt: (x, y) => exclude.some(rect => x >= rect.x && x < rect.x + rect.w
      && y >= rect.y && y < rect.y + rect.h) ? 0 : 1,
  });
  let output = null;
  if (draft.patches) {
    applySpotHealPatches(source.data, { x: 0, y: 0, w: source.width, h: source.height }, draft.patches);
    const pngBytes = encodeRgba8Png(source);
    output = {
      width: source.width,
      height: source.height,
      sha256: await sha256Bytes(pngBytes),
      pngBase64: bytesToBase64Chunked(pngBytes),
    };
  }
  return {
    target: request.target ?? 'native-keep',
    verdict: { state: draft.patches ? 'clean' as const : 'partial' as const },
    components: draft.components,
    output,
    tokensUsed: 0 as const,
    providerCalls: 0 as const,
    spendMicros: 0 as const,
  };
}

export function runAutomationLayerProgram(raw: AutomationRunRoleProgramRequest): ReturnType<typeof runDetachedRoleProgram>;
export function runAutomationLayerProgram(raw: AutomationRunSpotHealRequest): ReturnType<typeof runDetachedSpotHeal>;
export function runAutomationLayerProgram(raw: AutomationRunLayerProgramRequest): Promise<
  Awaited<ReturnType<typeof runDetachedRoleProgram>> | Awaited<ReturnType<typeof runDetachedSpotHeal>>
>;
export async function runAutomationLayerProgram(raw: AutomationRunLayerProgramRequest) {
  const request = parseRunLayerProgramRequest(raw);
  return request.spotHeal ? runDetachedSpotHeal(request) : runDetachedRoleProgram(request);
}
