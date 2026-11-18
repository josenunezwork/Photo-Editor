/**
 * Cross-project look reuse and portable CLI-compatible `general-image-method-v6` file I/O.
 *
 * Neither path carries sample proofs as execution authority: another project's photos have not
 * proved this project's photos, and a look file contains only the look's schema version, name,
 * and recipe settings—never thumbnails, filenames, paths, or sample witnesses.
 */
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import { installedLocalMethodCatalog } from '@/lib/automation/generalImage/methodLocalCompatibility';
import { runLocalMethod } from '@/lib/automation/generalImage/methodLocalRunner';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import type { MethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import type { GeneralImageMethodDefinition, GeneralImageMethodScalar, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodJobs } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { loadProjectsStrict, readProjectLookLabels } from '@/lib/library/libraryDb';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { localThumbnailDataUrl, readSavedProjectMethods, type ProjectSampleTrial, type SavedProjectMethod, type SavedProjectMethodVersion } from './projectMethodFlow';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion, handBuiltSettingsOf, handBuiltSizeIssue, newProjectMethodVersion, validHandBuiltBackground, type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { projectMethodSettingsSummary } from './ProjectMethodRequest';
import { downscaleRgba, type RgbaPixels } from './RgbaView';

export const MAX_PROJECT_LOOK_FILE_BYTES = 200_000;

const PREVIEW_EDGES = [160, 128, 96, 64, 48, 32] as const;
const FALLBACK_SAMPLE_EDGE = 240;

const clip = (value: string, max: number) => value.replace(/\s+/g, ' ').trim().slice(0, max);

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}

/** Encodes straight-alpha preview pixels directly to PNG without a 2D canvas round-trip. */
export function rgbaPreviewDataUrl(pixels: RgbaPixels | null | undefined): string | null {
  if (!pixels || pixels.width < 1 || pixels.height < 1 || pixels.rgba.length !== pixels.width * pixels.height * 4) return null;
  let previousWidth = 0;
  for (const edge of PREVIEW_EDGES) {
    const scaled = downscaleRgba(pixels, edge);
    if (scaled.width === previousWidth) continue;
    previousWidth = scaled.width;
    const png = encodeRgba8Png({ width: scaled.width, height: scaled.height, data: scaled.rgba });
    const dataUrl = `data:image/png;base64,${bytesToBase64(png)}`;
    if (isBoundedLocalLibraryThumbnail(dataUrl)) return dataUrl;
  }
  return null;
}

export function sampleTrialPreviewDataUrl(trials: readonly ProjectSampleTrial[]): string | null {
  for (const entry of trials) {
    if (entry.trial?.result.status === 'checks-passed') {
      const url = rgbaPreviewDataUrl(entry.trial.result.candidate.preview);
      if (url) return url;
    }
  }
  return null;
}

function definitionWithParameters(
  definition: GeneralImageMethodDefinition,
  name: string,
  parameters: Readonly<Record<string, GeneralImageMethodScalar>>,
): Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v6' }> | null {
  const updated = parseStoredGeneralImageMethodDefinition({
    ...definition,
    name: clip(name, 80) || definition.name,
    parameters: definition.parameters.map(parameter => ({
      ...parameter,
      default: Object.hasOwn(parameters, parameter.name) ? parameters[parameter.name]! : parameter.default,
    })),
  });
  return updated?.schema === 'general-image-method-v6' ? updated : null;
}

export interface ImportedProjectLook {
  readonly name: string;
  readonly settings: HandBuiltMethodSettings;
  readonly next: GeneralImageMethodVersion | null;
  readonly sourceProjectName?: string;
}

export async function prepareImportedProjectLook(
  definition: GeneralImageMethodDefinition,
  options: {
    readonly name?: string;
    readonly parameters?: Readonly<Record<string, GeneralImageMethodScalar>>;
    readonly sourceProjectName?: string;
    readonly model?: string;
  } = {},
): Promise<ImportedProjectLook | null> {
  if (definition.schema !== 'general-image-method-v6') return null;
  const resolvedName = clip(options.name ?? definition.name, 80) || 'Consistent set';
  const updated = definitionWithParameters(definition, resolvedName, options.parameters ?? {});
  if (!updated) return null;
  const placeholderVersion: GeneralImageMethodVersion = {
    methodId: 'method-import-preview',
    version: 1,
    contentDigest: '0'.repeat(64),
    parentDigest: null,
    definition: updated,
    provenance: { model: options.model ?? 'on-device', route: 'routine' },
  };
  const rawSettings = handBuiltSettingsOf(placeholderVersion);
  if (!rawSettings) return null;
  const settings: HandBuiltMethodSettings = {
    ...rawSettings,
    name: resolvedName,
    request: projectMethodSettingsSummary(rawSettings),
  };

  const catalog = await installedLocalMethodCatalog();
  const { artifact } = updated;
  const withIdentity = <T extends { revision: string; digest: string }>(step: T, identity: Pick<T, 'revision' | 'digest'> | undefined) =>
    identity?.revision === step.revision ? { ...step, digest: identity.digest } : null;
  const helpers = artifact.helpers.map(step => withIdentity(step, catalog.helpers.find(current => current.op === step.op)));
  const checks = artifact.checks.map(step => withIdentity(step, catalog.checks.find(current => current.metric === step.metric)));

  let next: GeneralImageMethodVersion | null = null;
  if (artifact.targetProfile.tone.mode !== 'reference' && artifact.capabilityRevision === catalog.revision
    && helpers.every(Boolean) && checks.every(Boolean)) {
    const invocation = await resolveLocalMethodInvocation({
      ...updated,
      artifact: { ...artifact, helpers, checks },
    }).catch(() => null);
    if (invocation) {
      next = await newProjectMethodVersion(invocation.method, options.model === 'on-device' || !options.model ? 'on-device' : options.model);
    }
  }
  if (!next && !handBuiltSizeIssue(settings.size ?? HAND_BUILT_DEFAULTS.size) && validHandBuiltBackground(settings.background)) {
    next = await handBuiltMethodVersion(settings).catch(() => null);
  }

  const trimmedSource = options.sourceProjectName?.trim().slice(0, 256);
  return {
    name: resolvedName,
    settings,
    next,
    ...(trimmedSource ? { sourceProjectName: trimmedSource } : {}),
  };
}

export interface OtherProjectSavedLook {
  readonly projectId: string;
  readonly projectName: string;
  readonly methodId: string;
  readonly name: string;
  readonly version: GeneralImageMethodVersion;
  readonly proof: MethodSampleProof;
  readonly stale: boolean;
  readonly settings: HandBuiltMethodSettings;
  readonly settingsSummary: string;
  readonly samplePreviewDataUrl: string | null;
}

export async function hasOtherProjectMethods(currentProjectId: string, projects?: readonly LibraryProject[]): Promise<boolean> {
  try {
    const allProjects = projects ?? await loadProjectsStrict();
    const otherIds = allProjects.filter(project => project.id !== currentProjectId).map(project => project.id);
    if (!otherIds.length) return false;
    if (typeof IDBKeyRange !== 'undefined') {
      const labels = await readProjectLookLabels(otherIds);
      for (const entries of labels.values()) {
        if (entries.length > 0) return true;
      }
      return false;
    }
    for (const otherId of otherIds) {
      const saved = await readSavedProjectMethods(otherId);
      if (saved?.methods.length) return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function decodeLocalThumbnailRgba(ref: Pick<LibraryDocumentRef, 'thumbnail'>): Promise<RgbaPixels | null> {
  if (typeof Image === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
  const dataUrl = await localThumbnailDataUrl(ref);
  if (!dataUrl) return null;
  try {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const scale = Math.min(1, FALLBACK_SAMPLE_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(2, Math.round(image.naturalWidth * scale));
    const height = Math.max(2, Math.round(image.naturalHeight * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, width, height);
    const data = context.getImageData(0, 0, width, height).data;
    return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  } catch {
    return null;
  }
}

async function fallbackSampleResultPreview(
  project: LibraryProject,
  methodId: string,
  entry: SavedProjectMethodVersion,
): Promise<string | null> {
  try {
    const jobs = projectMethodJobs((await automationJobsDatabase.list()).jobs, project)
      .filter(job => job.plan.recipeId === methodId)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    for (const job of jobs) {
      const { items } = await automationJobsDatabase.listItems(job.id);
      const passed = items.find(item => item.status === 'succeeded' && item.methodResult);
      if (!passed) continue;
      const candidate = await automationJobsDatabase.readMethodCandidate(job.id, passed.ordinal);
      const url = rgbaPreviewDataUrl(candidate?.candidate.preview);
      if (url) return url;
    }
  } catch { /* Fall back to the sample thumbnail below if job candidates are unavailable. */ }

  for (const trial of entry.proof.trials) {
    const ref = project.documents.find(doc => doc.id === trial.sample.id);
    if (!ref) continue;
    if (!entry.stale) {
      const thumbPixels = await decodeLocalThumbnailRgba(ref);
      if (thumbPixels) {
        const rendered = await runLocalMethod(
          entry.version.definition,
          {
            identity: ref.id,
            revision: 'thumbnail',
            width: thumbPixels.width,
            height: thumbPixels.height,
            rgba: thumbPixels.rgba,
            decoder: 'thumbnail',
            orientation: 1,
            profile: 'srgb',
          },
          entry.proof.parameters,
        ).catch(() => null);
        const candidate = rendered?.status === 'checks-passed' ? rendered.candidate : rendered?.draft;
        const url = rgbaPreviewDataUrl(candidate?.preview);
        if (url) return url;
      }
    }
    const rawThumb = await localThumbnailDataUrl(ref);
    if (rawThumb) return rawThumb;
  }
  return null;
}

export async function readOtherProjectMethods(
  currentProjectId: string,
  projects?: readonly LibraryProject[],
): Promise<readonly OtherProjectSavedLook[]> {
  const allProjects = projects ?? await loadProjectsStrict();
  const others = allProjects
    .filter(project => project.id !== currentProjectId)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
  const collected: OtherProjectSavedLook[] = [];
  for (const other of others) {
    const saved = await readSavedProjectMethods(other.id);
    if (!saved?.methods.length) continue;
    for (const method of saved.methods) {
      const latest = method.versions.at(-1);
      if (!latest) continue;
      const updated = definitionWithParameters(latest.version.definition, method.name, latest.proof.parameters);
      const settings = updated ? handBuiltSettingsOf({ ...latest.version, definition: updated }) : null;
      if (!settings) continue;
      const storedPreview = [...method.versions].reverse().find(v => v.samplePreviewDataUrl)?.samplePreviewDataUrl ?? null;
      const samplePreviewDataUrl = (storedPreview && isBoundedLocalLibraryThumbnail(storedPreview) ? storedPreview : null)
        ?? await fallbackSampleResultPreview(other, method.methodId, latest);
      collected.push({
        projectId: other.id,
        projectName: other.name,
        methodId: method.methodId,
        name: method.name,
        version: latest.version,
        proof: latest.proof,
        stale: latest.stale,
        settings: { ...settings, name: method.name },
        settingsSummary: projectMethodSettingsSummary(settings),
        samplePreviewDataUrl,
      });
    }
  }
  return collected;
}

export function projectLookFileName(name: string): string {
  const stem = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${stem || 'catalogue-look'}.look.json`;
}

/**
 * Exports a saved look in the exact `general-image-method-v6` JSON format accepted by `npm run method`.
 * Free-text fields and reference tone are replaced with deterministic settings-derived values so no
 * source photo thumbnail, filename, path, witness, or project name can travel in the file.
 */
export async function serializeProjectLookFile(
  method: Pick<SavedProjectMethod, 'name'>,
  entry: Pick<SavedProjectMethodVersion, 'version' | 'proof'>,
): Promise<string> {
  const name = clip(method.name || entry.version.definition.name, 80) || 'Consistent set';
  const updated = definitionWithParameters(entry.version.definition, name, entry.proof.parameters);
  if (!updated) throw new Error('The look cannot be saved to a file.');
  const settings = handBuiltSettingsOf({ ...entry.version, definition: updated });
  if (!settings) throw new Error('The look cannot be saved to a file.');
  const purpose = projectMethodSettingsSummary(settings);
  const appliesWhen = settings.anchorClipped
    ? 'One whole product, or a product cut off by the frame on a transparent background'
    : 'One whole product the photo shows completely, on a plain or separable background';
  const excludes = settings.anchorClipped
    ? 'Several products, busy scenes, or outlines that cannot be separated'
    : 'Several products, busy scenes, products cut off at the photo edge, or outlines that cannot be separated';

  if (entry.version.provenance.model !== 'on-device' && updated.artifact.targetProfile.tone.mode === 'preserve') {
    const catalog = await installedLocalMethodCatalog();
    const { artifact } = updated;
    const withIdentity = <T extends { revision: string; digest: string }>(step: T, identity: Pick<T, 'revision' | 'digest'> | undefined) =>
      identity?.revision === step.revision ? { ...step, digest: identity.digest } : null;
    const helpers = artifact.helpers.map(step => withIdentity(step, catalog.helpers.find(current => current.op === step.op)));
    const checks = artifact.checks.map(step => withIdentity(step, catalog.checks.find(current => current.metric === step.metric)));
    if (artifact.capabilityRevision === catalog.revision && helpers.every(Boolean) && checks.every(Boolean)) {
      const sanitized = parseStoredGeneralImageMethodDefinition({
        schema: 'general-image-method-v6',
        name,
        purpose,
        appliesWhen,
        excludes,
        guidance: '',
        parameters: updated.parameters,
        referenceSlots: [],
        artifact: {
          kind: 'recipe',
          execution: 'device-local',
          capabilityRevision: catalog.revision,
          referenceProfileDigest: null,
          targetProfile: { ...artifact.targetProfile, tone: { mode: 'preserve' } },
          limits: catalog.limits,
          helpers,
          recipe: { id: 'consistent-set', name, description: purpose, loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
          checks,
          onCheckFailure: 'needs-check',
          ...(artifact.subjectPrompt ? { subjectPrompt: artifact.subjectPrompt } : {}),
        },
      });
      const validated = sanitized ? await resolveLocalMethodInvocation(sanitized).catch(() => null) : null;
      if (validated) return `${JSON.stringify(validated.method, null, 2)}\n`;
    }
  }

  const clean = await handBuiltMethodVersion({ ...settings, name, request: purpose });
  const validated = await resolveLocalMethodInvocation(clean.definition);
  return `${JSON.stringify(validated.method, null, 2)}\n`;
}

export type OpenProjectLookFileResult =
  | {
      readonly status: 'ready';
      readonly look: ImportedProjectLook;
      readonly definition: Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v6' }>;
    }
  | { readonly status: 'too-large' | 'invalid' | 'read-failed' };

export async function parseProjectLookFileText(text: string): Promise<OpenProjectLookFileResult> {
  if (new TextEncoder().encode(text).byteLength > MAX_PROJECT_LOOK_FILE_BYTES) return { status: 'too-large' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { status: 'invalid' };
  }
  const definition = parseStoredGeneralImageMethodDefinition(raw);
  if (!definition || definition.schema !== 'general-image-method-v6') return { status: 'invalid' };
  const look = await prepareImportedProjectLook(definition);
  if (!look) return { status: 'invalid' };
  return { status: 'ready', look, definition };
}

export async function openProjectLookFile(file: Blob): Promise<OpenProjectLookFileResult> {
  if (file.size > MAX_PROJECT_LOOK_FILE_BYTES) return { status: 'too-large' };
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { status: 'read-failed' };
  }
  return parseProjectLookFileText(text);
}
