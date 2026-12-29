/**
 * Cross-project look reuse and portable CLI-compatible `general-image-method-v6` file I/O.
 *
 * Neither path carries sample proofs as execution authority: another project's photos have not
 * proved this project's photos, and a look file contains only the look's schema version, name,
 * and recipe settings—never thumbnails, filenames, paths, or sample witnesses.
 */
import { canonicalStableJson, hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import {
  GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET,
  GENERAL_IMAGE_METHOD_PORTABLE_FILE_MAX_BYTES,
} from '@/lib/automation/generalImage/methodJsonBudgets';
import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import { installedLocalMethodCatalog } from '@/lib/automation/generalImage/methodLocalCompatibility';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import type { SavedCapability } from '@/lib/automation/generalImage/capability/capabilityProof';
import type { StoredCapabilityVerificationBundle } from '@/lib/automation/generalImage/methodLibrary';
import type { MethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import { KEEP_SIZE_MIN_FILL } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodDefinition, GeneralImageMethodScalar, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { readBrandKits } from '@/lib/library/brandKitStore';
import { loadProjectsStrict, readProjectLookLabels } from '@/lib/library/libraryDb';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectStartLook } from '@/ui/projects/projectMethodsRequest';
import { readSavedProjectMethods, type ProjectSampleTrial, type SavedProjectMethod, type SavedProjectMethodVersion } from './projectMethodFlow';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_LOGOS_DEFAULT, HAND_BUILT_MARGIN_TEXT_DEFAULT, HAND_BUILT_MAX_ENLARGEMENT_DEFAULT, HAND_BUILT_WHEN_TOO_SMALL_DEFAULT, handBuiltMethodVersion, handBuiltSettingsOf, handBuiltSizeIssue, newProjectMethodVersion, validHandBuiltBackground, type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { rgbaPreviewDataUrl } from './projectMethodPreviewThumb';
import { projectMethodSettingsSummary } from './ProjectMethodRequest';

export { rgbaPreviewDataUrl } from './projectMethodPreviewThumb';
export const MAX_PROJECT_LOOK_FILE_BYTES = GENERAL_IMAGE_METHOD_PORTABLE_FILE_MAX_BYTES;
const OTHER_PROJECT_READ_CONCURRENCY = 3;

const clip = (value: string, max: number) => value.replace(/\s+/g, ' ').trim().slice(0, max);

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
  options: { readonly keepDeclaredTextDefaults?: boolean } = {},
): Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v6' }> | null {
  const updated = parseStoredGeneralImageMethodDefinition({
    ...definition,
    name: clip(name, 80) || definition.name,
    parameters: definition.parameters.map(parameter => ({
      ...parameter,
      default: !(options.keepDeclaredTextDefaults && parameter.type === 'text') && Object.hasOwn(parameters, parameter.name)
        ? parameters[parameter.name]!
        : parameter.default,
    })),
  });
  return updated?.schema === 'general-image-method-v6' ? updated : null;
}

/** What a look can lose when it is rebuilt from its settings because its own steps have other revisions here. */
export type LookPartLeftOut = 'product' | 'checks' | 'margin' | 'background' | 'steps' | 'other';
type RecipeDefinition = Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v6' }>;

/**
 * A look's recipe as what it does: values instead of parameter names, defaults written out, and no step revisions,
 * digests, limits or wording. A field nobody named here is compared under `other`, so a new one is never lost unsaid.
 */
function lookParts({ artifact, parameters }: RecipeDefinition): Record<LookPartLeftOut | 'lighting', unknown> {
  const { capabilityRevision: _revision, limits: _limits, recipe, referenceProfileDigest, targetProfile, helpers, checks, subjectPrompt, ...other } = artifact;
  const { tone, ...target } = targetProfile;
  const matchesLighting = tone.mode === 'reference';
  const fields = ({ revision: _stepRevision, digest: _digest, ...step }: { readonly revision: string; readonly digest: string }) =>
    Object.fromEntries(Object.entries(step).map(([key, value]: [string, unknown]) => [key, value !== null && typeof value === 'object' && 'parameter' in value
      ? parameters.find(parameter => parameter.name === value.parameter)?.default ?? null : value]));
  // Measuring a photo changes nothing in it, and the lighting match brings a step and a check of its own.
  const steps = helpers.filter(step => step.op !== 'measure-source' && !(matchesLighting && step.op === 'reference-tone'))
    .map(step => step.op === 'frame-subject' ? { edgeClipped: 'needs-check', ...fields(step), margin: null } : fields(step));
  const frame = helpers.find(step => step.op === 'frame-subject');
  return {
    lighting: [tone, referenceProfileDigest],
    product: subjectPrompt ?? null,
    checks: checks.filter(check => !(matchesLighting && check.metric === 'tone-clipping'))
      .sort((a, b) => a.metric < b.metric ? -1 : 1).map(fields),
    margin: frame ? fields(frame).margin : null,
    background: { ...target, background: target.background.toLowerCase() },
    steps: [steps, recipe.steps],
    other: { logos: HAND_BUILT_LOGOS_DEFAULT, maxEnlargement: HAND_BUILT_MAX_ENLARGEMENT_DEFAULT, whenTooSmall: HAND_BUILT_WHEN_TOO_SMALL_DEFAULT,
      keepSizeMinFill: KEEP_SIZE_MIN_FILL, marginText: HAND_BUILT_MARGIN_TEXT_DEFAULT, ...other },
  };
}

/** The parts of a look that its copy no longer has. */
function lookPartsLeftOut(from: RecipeDefinition, to: RecipeDefinition): readonly (LookPartLeftOut | 'lighting')[] {
  const before = lookParts(from), after = lookParts(to);
  const text = (value: unknown) => canonicalStableJson(value, GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET);
  return (Object.keys(before) as (keyof typeof before)[]).filter(part => text(before[part]) !== text(after[part]));
}

export interface ImportedProjectLook {
  readonly name: string;
  readonly settings: HandBuiltMethodSettings;
  readonly next: GeneralImageMethodVersion | null;
  readonly sourceProjectName?: string;
  /** True when the imported look omitted `maxEnlargement` and received the 1.25x default on import. */
  readonly maxEnlargementDefaulted?: boolean;
  /** The look matched lighting to a photo of the project it was made in. That photo stays there, so the copy keeps each photo's lighting. */
  readonly lightingLeftOut?: boolean;
  /** Everything else the copy lost: the look came from a version of the editor whose steps this one no longer has. */
  readonly partsLeftOut?: readonly LookPartLeftOut[];
  readonly capabilityProofs?: Readonly<Record<string, SavedCapability>>;
  readonly capabilityVerificationBundles?: Readonly<Record<string, StoredCapabilityVerificationBundle>>;
}

export async function prepareImportedProjectLook(
  definition: GeneralImageMethodDefinition,
  options: {
    readonly name?: string;
    readonly parameters?: Readonly<Record<string, GeneralImageMethodScalar>>;
    readonly sourceProjectName?: string;
    readonly model?: string;
    readonly capabilityProofs?: Readonly<Record<string, SavedCapability>>;
    readonly capabilityVerificationBundles?: Readonly<Record<string, StoredCapabilityVerificationBundle>>;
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
  const decodedSettings = handBuiltSettingsOf(placeholderVersion);
  if (!decodedSettings) return null;
  const { referenceTone: _privateReference, ...rawSettings } = decodedSettings;
  const maxEnlargementDefaulted = definition.artifact.maxEnlargement === undefined;
  const settings: HandBuiltMethodSettings = {
    ...rawSettings,
    logos: rawSettings.logos ?? HAND_BUILT_LOGOS_DEFAULT,
    maxEnlargement: rawSettings.maxEnlargement ?? HAND_BUILT_MAX_ENLARGEMENT_DEFAULT,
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
      artifact: {
        ...artifact,
        helpers,
        checks,
        logos: artifact.logos ?? HAND_BUILT_LOGOS_DEFAULT,
        maxEnlargement: artifact.maxEnlargement ?? HAND_BUILT_MAX_ENLARGEMENT_DEFAULT,
      },
    }).catch(() => null);
    if (invocation) {
      next = await newProjectMethodVersion(invocation.method, options.model === 'on-device' || !options.model ? 'on-device' : options.model);
    }
  }
  if (!next && !handBuiltSizeIssue(settings.size ?? HAND_BUILT_DEFAULTS.size) && validHandBuiltBackground(settings.background)) {
    next = await handBuiltMethodVersion(settings).catch(() => null);
  }

  const leftOut = next?.definition.schema === 'general-image-method-v6' ? lookPartsLeftOut(updated, next.definition)
    : updated.artifact.targetProfile.tone.mode === 'reference' ? ['lighting' as const] : [];
  const partsLeftOut = leftOut.filter(part => part !== 'lighting');
  const trimmedSource = options.sourceProjectName?.trim().slice(0, 256);
  return {
    name: resolvedName,
    settings,
    next,
    ...(trimmedSource ? { sourceProjectName: trimmedSource } : {}),
    ...(maxEnlargementDefaulted ? { maxEnlargementDefaulted: true } : {}),
    ...(leftOut.includes('lighting') ? { lightingLeftOut: true } : {}),
    ...(partsLeftOut.length ? { partsLeftOut } : {}),
    ...(options.capabilityProofs ? { capabilityProofs: options.capabilityProofs } : {}),
    ...(options.capabilityVerificationBundles ? { capabilityVerificationBundles: options.capabilityVerificationBundles } : {}),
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
  readonly capabilityProofs?: Readonly<Record<string, SavedCapability>>;
  readonly capabilityVerificationBundles?: Readonly<Record<string, StoredCapabilityVerificationBundle>>;
}

function otherProjectLookFromMethod(
  other: Pick<LibraryProject, 'id' | 'name'>,
  method: SavedProjectMethod,
): OtherProjectSavedLook | null {
  const latest = method.versions.at(-1);
  if (!latest || latest.stale) return null;
  const updated = definitionWithParameters(latest.version.definition, method.name, latest.proof.parameters);
  const settings = updated ? handBuiltSettingsOf({ ...latest.version, definition: updated }) : null;
  if (!settings) return null;
  // Only the version that would be used: an earlier version's picture can show settings this one no longer has.
  const storedPreview = latest.samplePreviewDataUrl ?? null;
  const samplePreviewDataUrl = storedPreview && isBoundedLocalLibraryThumbnail(storedPreview) ? storedPreview : null;
  return {
    projectId: other.id,
    projectName: other.name,
    methodId: method.methodId,
    name: method.name,
    version: latest.version,
    proof: latest.proof,
    stale: false,
    settings: {
      ...settings,
      logos: settings.logos ?? HAND_BUILT_LOGOS_DEFAULT,
      maxEnlargement: settings.maxEnlargement ?? HAND_BUILT_MAX_ENLARGEMENT_DEFAULT,
      name: method.name,
    },
    settingsSummary: projectMethodSettingsSummary(settings),
    samplePreviewDataUrl,
    ...(latest.capabilityProofs ? { capabilityProofs: latest.capabilityProofs } : {}),
    ...(latest.capabilityVerificationBundles ? { capabilityVerificationBundles: latest.capabilityVerificationBundles } : {}),
  };
}

/**
 * Pre-filters candidate projects in one readonly IndexedDB transaction so projects with no
 * non-stale Looks never open per-project transactions that restore file handles. Falls back to
 * scanning every candidate only if the batch label read throws.
 */
async function projectsWithReusableLookCandidates(others: readonly LibraryProject[]): Promise<readonly LibraryProject[]> {
  if (!others.length) return [];
  try {
    const labels = await readProjectLookLabels(others.map(project => project.id));
    return others.filter(project => labels.get(project.id)?.some(label => !label.stale) === true);
  } catch {
    return others;
  }
}

export async function hasOtherProjectMethods(currentProjectId: string, projects?: readonly LibraryProject[]): Promise<boolean> {
  try {
    const allProjects = projects ?? await loadProjectsStrict();
    const others = await projectsWithReusableLookCandidates(
      allProjects.filter(project => project.id !== currentProjectId && project.deletedAt === undefined),
    );
    if (!others.length) return false;
    let found = false;
    let nextIndex = 0;
    const worker = async () => {
      while (!found) {
        const index = nextIndex++;
        if (index >= others.length) return;
        const other = others[index]!;
        const saved = await readSavedProjectMethods(other.id);
        if (found || !saved?.methods.length) continue;
        if (saved.methods.some(method => otherProjectLookFromMethod(other, method) !== null)) {
          found = true;
          return;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(OTHER_PROJECT_READ_CONCURRENCY, others.length) }, () => worker()));
    return found;
  } catch {
    return false;
  }
}

export async function readOtherProjectMethods(
  currentProjectId: string,
  projects?: readonly LibraryProject[],
  signal?: AbortSignal,
): Promise<readonly OtherProjectSavedLook[]> {
  if (signal?.aborted) return [];
  const allProjects = projects ?? await loadProjectsStrict();
  if (signal?.aborted) return [];
  const others = await projectsWithReusableLookCandidates(
    allProjects
      .filter(project => project.id !== currentProjectId && project.deletedAt === undefined)
      .sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name)),
  );
  if (signal?.aborted || !others.length) return [];
  const perProject: OtherProjectSavedLook[][] = Array.from({ length: others.length }, () => []);
  let nextIndex = 0;
  const worker = async () => {
    while (!signal?.aborted) {
      const index = nextIndex++;
      if (index >= others.length) return;
      const other = others[index]!;
      const saved = await readSavedProjectMethods(other.id);
      if (signal?.aborted || !saved?.methods.length) continue;
      for (const method of saved.methods) {
        const entry = otherProjectLookFromMethod(other, method);
        if (entry) perProject[index]!.push(entry);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(OTHER_PROJECT_READ_CONCURRENCY, others.length) }, () => worker()));
  return signal?.aborted ? [] : perProject.flat();
}

/** The look a new project was started with, as an import: it still has to be tried on this project's own photos. Null when it is gone or cannot be used. */
export async function readProjectStartLook(start: ProjectStartLook): Promise<ImportedProjectLook | null> {
  if (start.kind === 'brand-kit') {
    const read = readBrandKits();
    const kit = read.status === 'ok' ? read.kits.find(entry => entry.id === start.kitId) : undefined;
    const parsed = kit?.lookText !== undefined ? await parseProjectLookFileText(kit.lookText) : null;
    return parsed?.status === 'ready' ? parsed.look : null;
  }
  const owner = (await loadProjectsStrict()).find(project => project.id === start.projectId
    && project.createdAt === start.projectCreatedAt && project.deletedAt === undefined);
  const method = owner && (await readSavedProjectMethods(owner.id))?.methods.find(entry => entry.methodId === start.methodId);
  const look = owner && method ? otherProjectLookFromMethod(owner, method) : null;
  return look ? importOtherProjectLook(look) : null;
}

export function importOtherProjectLook(look: OtherProjectSavedLook): Promise<ImportedProjectLook | null> {
  return prepareImportedProjectLook(look.version.definition, {
    name: look.name,
    parameters: look.proof.parameters,
    sourceProjectName: look.projectName,
    model: look.version.provenance.model,
    ...(look.capabilityProofs ? { capabilityProofs: look.capabilityProofs } : {}),
    ...(look.capabilityVerificationBundles ? { capabilityVerificationBundles: look.capabilityVerificationBundles } : {}),
  });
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
  const updated = definitionWithParameters(entry.version.definition, name, entry.proof.parameters, { keepDeclaredTextDefaults: true });
  if (!updated) throw new Error('The look cannot be saved to a file.');
  const decodedSettings = handBuiltSettingsOf({ ...entry.version, definition: updated });
  if (!decodedSettings) throw new Error('The look cannot be saved to a file.');
  const { referenceTone: _privateReference, ...settings } = decodedSettings;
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
          ...(artifact.logos !== undefined ? { logos: artifact.logos } : {}),
          maxEnlargement: artifact.maxEnlargement ?? HAND_BUILT_MAX_ENLARGEMENT_DEFAULT,
          ...(artifact.whenTooSmall !== undefined ? { whenTooSmall: artifact.whenTooSmall } : {}),
          ...(artifact.keepSizeMinFill !== undefined ? { keepSizeMinFill: artifact.keepSizeMinFill } : {}),
          ...(artifact.marginText !== undefined ? { marginText: artifact.marginText } : {}),
          ...(artifact.capabilities !== undefined ? { capabilities: artifact.capabilities } : {}),
        },
      });
      const validated = sanitized ? await resolveLocalMethodInvocation(sanitized).catch(() => null) : null;
      if (validated) return `${JSON.stringify(validated.method, null, 2)}\n`;
    }
  }

  const clean = await handBuiltMethodVersion({ ...settings, name, request: purpose });
  const exportDefinition = updated.artifact.capabilities?.length && clean.definition.schema === 'general-image-method-v6'
    ? parseStoredGeneralImageMethodDefinition({
        ...clean.definition,
        artifact: {
          ...clean.definition.artifact,
          capabilities: updated.artifact.capabilities,
        },
      }) ?? clean.definition
    : clean.definition;
  const validated = await resolveLocalMethodInvocation(exportDefinition);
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
  if (!hasNoDuplicateJsonKeys(text, GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET.maxDepth)) return { status: 'invalid' };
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

function readBlobText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
    reader.readAsText(file, 'utf-8');
  });
}

export async function openProjectLookFile(file: Blob): Promise<OpenProjectLookFileResult> {
  if (file.size > MAX_PROJECT_LOOK_FILE_BYTES) return { status: 'too-large' };
  let text: string;
  try {
    text = await readBlobText(file);
  } catch {
    return { status: 'read-failed' };
  }
  return parseProjectLookFileText(text);
}
