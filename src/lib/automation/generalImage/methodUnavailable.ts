import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readExactDataRecord, type ExactDataRecord } from '@/lib/automation/core/exactData';
import { parseStoredGeneralImageMethodVersion } from './methodProtocol';

export interface GeneralImageUnavailableMethod {
  readonly methodId: string;
  readonly version: number;
  readonly contentDigest: string;
  readonly name: string;
  readonly schema: string;
  readonly artifactKind: string;
  readonly status: 'unavailable';
  readonly reason: 'unsupported-artifact-kind' | 'unsupported-method-schema' | 'requires-local-recipe-support';
}
export interface GeneralImageUnavailableMethodRow {
  readonly summary: GeneralImageUnavailableMethod;
  readonly record: ExactDataRecord;
  readonly bytes: string;
  readonly definitionBytes: string;
}
/** Every key a saved-look row may carry beside its required ones, shared by the readable and the unavailable reader. */
export const OPTIONAL_METHOD_ROW_KEYS = ['evidenceDigest', 'learningObservations', 'sourceProjectName', 'samplePreviewDataUrl',
  'markLearningDocumentIds', 'provedWithLearnedMarks', 'capabilityVerificationBundles', 'savedAt', 'capabilityUpdatedAt'] as const;
const RECIPE_ONLY_ROW_KEYS = ['markLearningDocumentIds', 'provedWithLearnedMarks', 'capabilityVerificationBundles', 'savedAt', 'capabilityUpdatedAt'] as const;

/**
 * Whether a look has a stored version that could not be read. That version may be its newest, so a caller about to
 * treat a readable version as the current one, or a missing look as deleted, must refuse instead.
 */
export const lookHasUnreadableVersion = (list: { readonly unreadableMethodIds?: readonly string[] }, methodId: string): boolean =>
  list.unreadableMethodIds?.includes(methodId) ?? false;

const budget = { maxDepth: 16, maxNodes: 5000, maxStringCodeUnits: 80000, maxUtf8Bytes: 200000 };
/** Only unknown grammar is quarantined here; malformed known artifacts still fail storage validation. */
export function readUnavailableMethodRow(value: unknown, projectId: string): GeneralImageUnavailableMethodRow | null {
  try {
    const bytes = canonicalStableJson(value, budget);
    const row = readExactDataRecord(value, { required: ['id', 'projectId', 'version', 'evidence'], optional: OPTIONAL_METHOD_ROW_KEYS });
    const version = row && readExactDataRecord(row.version, { required: ['methodId', 'version', 'contentDigest', 'parentDigest', 'definition', 'provenance'] });
    const definition = version && readExactDataRecord(version.definition, { required: ['schema', 'name', 'purpose', 'appliesWhen', 'excludes', 'guidance', 'parameters', 'referenceSlots', 'artifact'], optional: ['regionPreparation'] });
    if (!row || row.projectId !== projectId || !version || !definition || typeof definition.schema !== 'string' || !/^general-image-method-v[1-9][0-9]{0,3}$/.test(definition.schema)) return null;
    const artifact = definition.artifact;
    const keys = artifact && typeof artifact === 'object' ? Object.getOwnPropertyNames(artifact) : [];
    const head = readExactDataRecord(artifact, { required: ['kind'], optional: keys.filter(k => k !== 'kind') });
    if (!head || typeof head.kind !== 'string' || !/^[a-z][a-z0-9-]{0,79}$/.test(head.kind)) return null;
    const unknownSchema = Number(definition.schema.slice('general-image-method-v'.length)) > 6;
    const localRecipe = definition.schema === 'general-image-method-v6' && head.kind === 'recipe';
    // A recipe with these members was saved with its proof by a build that runs recipes: `parseRow` judges it.
    if (localRecipe && RECIPE_ONLY_ROW_KEYS.some(key => Object.hasOwn(row, key))) return null;
    if (localRecipe && readExactDataRecord(row.evidence, { required: ['basis', 'requirementCount', 'sampleProof'] })) return null;
    if (localRecipe ? !parseStoredGeneralImageMethodVersion(row.version) : !unknownSchema && ['python', 'composition', 'image-service', 'recipe'].includes(head.kind)) return null;
    const { regionPreparation: _preparation, ...base } = definition;
    // Reuse envelope and scalar validation without interpreting future artifact data.
    const identity = parseStoredGeneralImageMethodVersion({ ...version, definition: { ...base, schema: 'general-image-method-v1', artifact: { kind: 'python', program: 'inert' } } });
    if (!identity || row.id !== JSON.stringify(['image-method', projectId, identity.methodId, identity.contentDigest])) return null;
    return { record: row, bytes, definitionBytes: canonicalStableJson(definition, budget), summary: Object.freeze({ methodId: identity.methodId, version: identity.version, contentDigest: identity.contentDigest, name: identity.definition.name, schema: definition.schema, artifactKind: head.kind, status: 'unavailable', reason: localRecipe ? 'requires-local-recipe-support' : unknownSchema ? 'unsupported-method-schema' : 'unsupported-artifact-kind' }) };
  } catch { return null; }
}
export async function verifyUnavailableMethodRow(row: GeneralImageUnavailableMethodRow): Promise<boolean> {
  return await sha256Text(row.definitionBytes, { domain: row.summary.schema }) === row.summary.contentDigest;
}
