import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion } from './methodProtocol';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodScalar, type GeneralImageMethodVersion } from './methodTypes';
import { isIssuedMethodSampleProof, verifyMethodSampleProof, type MethodProofContext, type MethodSampleProof } from './methodSampleProof';
import type { GeneralImageMethodRecipeArtifact } from './methodRecipeTypes';
import { METHOD_MODEL_COPY, METHOD_STEP_COPY } from './methodModelCopy';

export interface MethodVersionEdit {
  readonly definition?: unknown;
  readonly parameters?: Readonly<Record<string, GeneralImageMethodScalar>>;
}
/** Editing detaches all data and creates a successor; no saved version or proof is mutated. */
export async function editMethodVersion(base: GeneralImageMethodVersion, history: readonly GeneralImageMethodVersion[], edit: MethodVersionEdit): Promise<GeneralImageMethodVersion | null> {
  const parent = parseStoredGeneralImageMethodVersion(base);
  if (!parent || parent.definition.schema !== 'general-image-method-v6' || await digestGeneralImageMethodDefinition(parent.definition) !== parent.contentDigest) return null;
  let definition = parseStoredGeneralImageMethodDefinition(edit.definition ?? parent.definition);
  if (!definition || definition.schema !== 'general-image-method-v6') return null;
  const values = edit.parameters;
  if (values) {
    const parameters = definition.parameters;
    if (Object.keys(values).some(name => !parameters.some(p => p.name === name))) return null;
    definition = parseStoredGeneralImageMethodDefinition({ ...definition, parameters: definition.parameters.map(p => ({ ...p, default: Object.hasOwn(values, p.name) ? values[p.name] : p.default })) });
  }
  if (!definition || definition.schema !== 'general-image-method-v6') return null;
  const contentDigest = await digestGeneralImageMethodDefinition(definition);
  if (contentDigest === parent.contentDigest) return null;
  const versions = history.filter(v => v.methodId === parent.methodId);
  const version = Math.max(parent.version, ...versions.map(v => v.version)) + 1;
  return parseStoredGeneralImageMethodVersion({ ...parent, version, parentDigest: parent.contentDigest, contentDigest, definition });
}
export interface MethodVersionView {
  readonly name: string;
  readonly version: number;
  readonly parameters: MethodProofContext['parameters'];
  readonly target: GeneralImageMethodRecipeArtifact['targetProfile'] | null;
  readonly steps: readonly string[];
  readonly saved: boolean;
  readonly appliesWhen: string;
  readonly excludes: string;
  readonly canSave: boolean;
  readonly proofStatus: 'proven' | 'stale' | 'needed';
  readonly message: string;
  readonly saveLabel: string;
  readonly proofLimit: string;
}
export async function methodVersionView(
  context: MethodProofContext,
  proof: MethodSampleProof | null,
  history: readonly GeneralImageMethodVersion[],
  options?: { readonly protectedContentDigests?: ReadonlySet<string> | readonly string[] },
): Promise<MethodVersionView> {
  const d = context.version.definition;
  const proven = proof !== null && await verifyMethodSampleProof(context.version, proof, context);
  const sameMethod = history.filter(v => v.methodId === context.version.methodId);
  const latestSameMethod = sameMethod.reduce<GeneralImageMethodVersion | null>(
    (best, candidate) => (!best || candidate.version > best.version ? candidate : best),
    null,
  );
  // Treat a digest as already saved only when it matches the same version or the current latest version;
  // reverting a step toggle or setting back to an earlier digest creates a valid proven successor (Version N+1).
  const saved = sameMethod.some(
    v => v.contentDigest === context.version.contentDigest
      && (v.version === context.version.version || v.version === latestSameMethod?.version),
  );
  const replacingEarlierVersion = !saved && sameMethod.some(
    v => v.contentDigest === context.version.contentDigest && context.version.version > v.version,
  );
  const atLimit = !saved && !replacingEarlierVersion && sameMethod.length >= GENERAL_IMAGE_METHOD_LIMITS.projectVersions;
  let full = atLimit;
  if (atLimit && d.schema === 'general-image-method-v6' && context.version.version > 1) {
    const protectedSet = options?.protectedContentDigests instanceof Set
      ? options.protectedContentDigests
      : new Set(options?.protectedContentDigests ?? []);
    const needed = sameMethod.length - GENERAL_IMAGE_METHOD_LIMITS.projectVersions + 1;
    const prunableCount = sameMethod.filter(
      v => v.contentDigest !== context.version.parentDigest && !protectedSet.has(v.contentDigest),
    ).length;
    full = prunableCount < needed;
  }
  const parameters = Object.fromEntries(d.parameters.map(p => [p.name, context.parameters[p.name] ?? p.default]));
  return { name: d.name, version: context.version.version, parameters, target: d.artifact.kind === 'recipe'
    ? JSON.parse(canonicalStableJson(d.artifact.targetProfile, { maxDepth: 8, maxNodes: 100, maxStringCodeUnits: 1000, maxUtf8Bytes: 4000 })) as GeneralImageMethodRecipeArtifact['targetProfile'] : null,
    steps: d.artifact.kind === 'recipe' ? d.artifact.helpers.map(helper => METHOD_STEP_COPY[helper.op]) : [], saved,
    appliesWhen: d.appliesWhen, excludes: d.excludes, canSave: proven && !full && !saved && isIssuedMethodSampleProof(proof), proofStatus: proven ? 'proven' : proof ? 'stale' : 'needed',
    message: full ? METHOD_MODEL_COPY.versionLimit : proven ? METHOD_MODEL_COPY.proven : proof ? METHOD_MODEL_COPY.staleProof : METHOD_MODEL_COPY.needsProof,
    saveLabel: context.version.version > 1 ? METHOD_MODEL_COPY.saveVersion : METHOD_MODEL_COPY.save, proofLimit: METHOD_MODEL_COPY.proofLimit };
}
