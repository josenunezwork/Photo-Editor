import { lstat, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import { KEEP_SIZE_MIN_FILL } from '@/lib/automation/generalImage/methodRecipeTypes';
import {
  GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET,
  GENERAL_IMAGE_METHOD_PORTABLE_FILE_MAX_BYTES,
} from '@/lib/automation/generalImage/methodJsonBudgets';
import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import { installedLocalMethodCatalog } from '@/lib/automation/generalImage/methodLocalCompatibility';
import {
  digestGeneralImageMethodDefinition,
  parseStoredGeneralImageMethodDefinition,
} from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import {
  HAND_BUILT_DEFAULTS,
  HAND_BUILT_LOGOS_DEFAULT,
  HAND_BUILT_MAX_ENLARGEMENT_DEFAULT,
  handBuiltMethodVersion,
  handBuiltSettingsOf,
  handBuiltSizeIssue,
  validHandBuiltBackground,
} from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { readRegularMethodFile } from './methodFileIO';

const HELD_OUT_PATH = /hold[-_]?out|held[-_]?out/iu;
const ROLE_METHOD_FILE_MAX_BYTES = 250_000;

export interface UpgradeMethodFileOptions {
  readonly input: string;
  readonly out: string;
  /** A folder of sample photos the refreshed look is run on before it is written. */
  readonly sample?: string;
}

export interface UpgradeMethodFileResult {
  readonly file: string;
  readonly previousDigest: string;
  readonly methodDigest: string;
  readonly changed: boolean;
  /**
   * The sample run of a changed look: how many photos it finished, why it held the rest, and the folder of results to look at.
   * A look file holds no earlier output, so nothing was compared; `note` says so.
   */
  readonly sample?: { readonly photos: number; readonly written: number; readonly held: readonly string[]; readonly results: string; readonly note: string };
}

function refuseHeldOut(path: string): void {
  if (HELD_OUT_PATH.test(path)) throw new Error('Method upgrade cannot use held-out paths.');
}

function rejectUnsupportedSchema(raw: unknown): void {
  const schema = typeof raw === 'object' && raw !== null && 'schema' in raw ? raw.schema : undefined;
  if (typeof schema !== 'string') return;
  if (/^general-image-method-v[1-5]$/.test(schema)) {
    throw new Error(
      `This is an older look (${schema}). Older looks are read-only and cannot be upgraded: recreate it as a current look (general-image-method-v6) in the editor or with method create.`,
    );
  }
  if (schema === 'recorded-automation-v1') {
    throw new Error('This is a recorded automation file, not a look. Run it with npm run automation:run -- --automation FILE --in DIR --out DIR.');
  }
  if (schema === 'project-role-method-v1') {
    throw new Error('Role methods cannot be upgraded with method upgrade. Save a new role method from the editor.');
  }
}

/** The run-relevant parts of a v6 Look with step identities, catalog limits and runtime defaults normalised away. */
function runSettings(definition: GeneralImageMethodDefinition): string {
  if (definition.schema !== 'general-image-method-v6') return '';
  const { capabilityRevision: _revision, limits: _limits, helpers, checks, ...artifact } = definition.artifact;
  const step = <T extends { revision: string; digest: string }>({ revision: _r, digest: _d, ...rest }: T) => rest;
  return JSON.stringify(sortKeys({
    parameters: definition.parameters,
    artifact: {
      ...artifact,
      logos: artifact.logos ?? HAND_BUILT_LOGOS_DEFAULT,
      maxEnlargement: artifact.maxEnlargement ?? HAND_BUILT_MAX_ENLARGEMENT_DEFAULT,
      ...(artifact.whenTooSmall === 'keep-size' ? { keepSizeMinFill: artifact.keepSizeMinFill ?? KEEP_SIZE_MIN_FILL } : {}),
      recipe: { ...artifact.recipe, name: '', description: '' },
      helpers: helpers.map(step),
      checks: checks.map(step),
    },
  }));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortKeys((value as Record<string, unknown>)[key])]));
}

function sameRunSettings(before: GeneralImageMethodDefinition, after: GeneralImageMethodDefinition): boolean {
  return runSettings(before) !== '' && runSettings(before) === runSettings(after);
}

/** Runs the refreshed look on the sample photos. It must finish at least one; the ones it holds are reported, as in any run. */
async function trySample(method: GeneralImageMethodDefinition, sample: string | undefined, outCanonical: string) {
  if (!sample) {
    throw new Error('This look was made with other code, so it must be tried on photos before it is upgraded. Add --sample PHOTO_DIR with photos it is meant for: at least three different ones if it removes logos.');
  }
  refuseHeldOut(sample);
  const results = `${outCanonical.slice(0, -'.look.json'.length)}-sample`;
  if (await lstat(results).catch(() => null)) throw new Error(`The sample results folder already exists: ${results}. Remove it or choose another --out.`);
  const { runMethodFiles } = await import('./methodRun');
  const run = await runMethodFiles({ method, input: sample, out: results });
  const held = [...new Set(run.rows.flatMap(row => row.failures))];
  if (!run.written) {
    throw new Error(`The refreshed look finished none of the ${run.count} sample photos (${held.slice(0, 5).join(', ')}), so no look file was written. See ${results}, or open the look in Make These Consistent.`);
  }
  return { photos: run.count, written: run.written, held, results,
    note: 'The results were not compared with what the old look made. Look at them before you use the new look.' };
}

/**
 * Refreshes a saved `general-image-method-v6` Look against the installed local catalog and writes a new `.look.json`.
 * Reference-tone Looks and non-hand-built Looks that cannot be validated against the current catalog are refused before
 * any look file is written. New step identities are written only after the look has run on sample photos with this code.
 */
export async function upgradeMethodFile(options: UpgradeMethodFileOptions): Promise<UpgradeMethodFileResult> {
  if (!options.out.endsWith('.look.json')) throw new Error('--out must end in .look.json.');
  const inputResolved = resolve(options.input);
  const outResolved = resolve(options.out);
  for (const candidate of [options.input, options.out, inputResolved, outResolved]) refuseHeldOut(candidate);

  const outParentReal = await realpath(dirname(outResolved));
  refuseHeldOut(outParentReal);
  const outCanonical = join(outParentReal, basename(outResolved));
  refuseHeldOut(outCanonical);

  const existingOut = await lstat(outResolved).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existingOut) throw new Error('--out must be a new file; existing files are not overwritten.');

  const inputBytes = await readRegularMethodFile(inputResolved, ROLE_METHOD_FILE_MAX_BYTES);
  const inputCanonical = await realpath(inputResolved);
  refuseHeldOut(inputCanonical);
  if (inputCanonical === outCanonical) throw new Error('--in and --out must name different files.');

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(inputBytes);
  } catch {
    throw new Error('Method file is not valid UTF-8.');
  }
  if (!hasNoDuplicateJsonKeys(text, GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET.maxDepth)) {
    throw new Error('Method file contains invalid JSON or duplicate keys.');
  }
  const raw: unknown = JSON.parse(text);
  rejectUnsupportedSchema(raw);
  if (inputBytes.length > GENERAL_IMAGE_METHOD_PORTABLE_FILE_MAX_BYTES) {
    throw new Error('Method file exceeds the size limit.');
  }

  const definition = parseStoredGeneralImageMethodDefinition(raw);
  if (!definition || definition.schema !== 'general-image-method-v6') {
    throw new Error('Input is not a valid general-image-method-v6 look file.');
  }
  if (definition.artifact.targetProfile.tone.mode === 'reference') {
    throw new Error(
      'Looks with a reference tone cannot be upgraded automatically because the reference photo must be measured again. Recreate the look with method create --reference-photo FILE or open it in Make These Consistent.',
    );
  }

  const previousDigest = await digestGeneralImageMethodDefinition(definition);
  const catalog = await installedLocalMethodCatalog();
  const { artifact } = definition;
  const withIdentity = <T extends { revision: string; digest: string }>(
    step: T,
    identity: Pick<T, 'revision' | 'digest'> | undefined,
  ) => (identity?.revision === step.revision ? { ...step, digest: identity.digest } : null);
  const helpers = artifact.helpers.map(step => withIdentity(step, catalog.helpers.find(current => current.op === step.op)));
  const checks = artifact.checks.map(step => withIdentity(step, catalog.checks.find(current => current.metric === step.metric)));

  let upgraded = null as Awaited<ReturnType<typeof resolveLocalMethodInvocation>> | null;
  if (artifact.capabilityRevision === catalog.revision && helpers.every(Boolean) && checks.every(Boolean)) {
    upgraded = await resolveLocalMethodInvocation({
      ...definition,
      artifact: {
        ...artifact,
        helpers,
        checks,
        logos: artifact.logos ?? HAND_BUILT_LOGOS_DEFAULT,
        maxEnlargement: artifact.maxEnlargement ?? HAND_BUILT_MAX_ENLARGEMENT_DEFAULT,
      },
    }).catch(() => null);
  }

  if (!upgraded) {
    const placeholder: GeneralImageMethodVersion = {
      methodId: 'method-cli-upgrade',
      version: 1,
      contentDigest: previousDigest,
      parentDigest: null,
      definition,
      provenance: { model: 'on-device', route: 'routine' },
    };
    const settings = handBuiltSettingsOf(placeholder);
    const rebuildable = settings !== null
      && !artifact.capabilities?.length
      && !artifact.subjectPrompt
      && !handBuiltSizeIssue(settings.size ?? HAND_BUILT_DEFAULTS.size)
      && validHandBuiltBackground(settings.background);
    if (rebuildable) {
      const rebuilt = await handBuiltMethodVersion({
        ...settings,
        logos: settings.logos ?? HAND_BUILT_LOGOS_DEFAULT,
        maxEnlargement: settings.maxEnlargement ?? HAND_BUILT_MAX_ENLARGEMENT_DEFAULT,
      }).catch(() => null);
      // Write a rebuild only when it keeps every setting the old file ran with, apart from step identities and limits.
      if (rebuilt && sameRunSettings(definition, rebuilt.definition)) {
        upgraded = await resolveLocalMethodInvocation(rebuilt.definition).catch(() => null);
      }
    }
  }

  if (!upgraded) {
    throw new Error(
      'This look uses settings or capabilities that cannot be upgraded automatically. Open it in Make These Consistent to try it on samples again and save a new look file.',
    );
  }

  const changed = previousDigest !== upgraded.methodDigest;
  const sample = changed ? await trySample(upgraded.method, options.sample, outCanonical) : undefined;
  await writeFile(options.out, JSON.stringify(upgraded.method, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return {
    file: options.out,
    previousDigest,
    methodDigest: upgraded.methodDigest,
    changed,
    ...(sample ? { sample } : {}),
  };
}
