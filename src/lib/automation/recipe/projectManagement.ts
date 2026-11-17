import { isRecord } from '@/lib/guards';

export interface ProjectRequest { projectId: string }
export interface ProjectDocumentsRequest extends ProjectRequest { documentIds: string[] }
export interface ProjectDocumentRequest extends ProjectRequest { documentId: string }
export interface ProjectPhotoQueryInput {
  title?: string; flag?: 'any' | 'pick' | 'reject' | 'unflagged'; rating?: 'any' | 'unrated' | 1 | 2 | 3 | 4 | 5;
  camera?: string; capture?: 'any' | 'known' | 'unknown'; from?: string; to?: string;
  source?: 'any' | 'snapshot' | 'handle' | 'remote-pending' | 'remote-handle';
  structure?: 'any' | 'editable' | 'flattened' | 'unspecified'; versions?: 'any' | 'recorded' | 'none';
}
export interface ProjectListRequest extends ProjectRequest {
  offset?: number; limit?: number; thumbnails?: boolean; query?: ProjectPhotoQueryInput;
  sort?: 'added' | 'capture' | 'rating' | 'title';
}
export interface ProjectBriefInput { objective: string; keep: string[]; avoid: string[]; successChecks: string[] }
export interface ProjectManagementRequests {
  'get-project-batch-status': ProjectRequest & { jobId: string };
  'list-project-documents': ProjectListRequest;
  'query-project-documents': ProjectListRequest;
  'add-photos-to-project': ProjectRequest & { photos: { name: string; dataUrl: string; storage?: 'snapshot' | 'local-original' }[] };
  'set-document-rating': ProjectDocumentsRequest & { rating: number | null };
  'set-document-flag': ProjectDocumentsRequest & { flag: 'pick' | 'reject' | null };
  'rename-documents': ProjectDocumentsRequest & { pattern: string };
  'undo-rename-documents': ProjectRequest & { undoToken: string };
  'save-document-version': ProjectDocumentRequest;
  'list-versions': ProjectDocumentRequest;
  'restore-version': ProjectDocumentRequest & { versionId: string };
  'export-documents': ProjectDocumentsRequest & { preset: { format: 'jpeg' | 'png' | 'webp'; longEdge: number; quality?: number } };
  'archive-project': ProjectRequest;
  'unarchive-project': ProjectRequest;
  'delete-project': ProjectRequest;
  'restore-project': ProjectRequest;
  'get-project-brief': ProjectRequest;
  'set-project-brief': ProjectRequest & { brief: ProjectBriefInput | null };
  'rename-project': ProjectRequest & { name: string };
  'run-project-selection': ProjectDocumentsRequest & { recipe: string; variables?: Record<string, string>; idempotencyKey?: string };
}
export type ProjectManagementCommand = keyof ProjectManagementRequests;
export type ProjectManagementPanelCommand = { [K in ProjectManagementCommand]: { command: K; request: ProjectManagementRequests[K] } }[ProjectManagementCommand];

export interface Schema {
  type?: string | readonly string[]; properties?: Readonly<Record<string, Schema>>; required?: readonly string[];
  additionalProperties?: boolean | Schema; items?: Schema; enum?: readonly unknown[];
  minLength?: number; maxLength?: number; minItems?: number; maxItems?: number; uniqueItems?: boolean;
  minimum?: number; maximum?: number;
}
const id: Schema = { type: 'string', minLength: 1, maxLength: 256 };
const ids: Schema = { type: 'array', items: id, minItems: 1, maxItems: 1000, uniqueItems: true };
const object = (properties: Record<string, Schema>, required: string[]): Schema => ({ type: 'object', additionalProperties: false, properties, required });
const project = { projectId: id };
const document = { ...project, documentId: id };
const documents = { ...project, documentIds: ids };
const query = object({
  title: { type: 'string', maxLength: 512 }, flag: { enum: ['any', 'pick', 'reject', 'unflagged'] },
  rating: { enum: ['any', 'unrated', 1, 2, 3, 4, 5] }, camera: { type: 'string', minLength: 1, maxLength: 512 },
  capture: { enum: ['any', 'known', 'unknown'] }, from: { type: 'string', maxLength: 10 }, to: { type: 'string', maxLength: 10 },
  source: { enum: ['any', 'snapshot', 'handle', 'remote-pending', 'remote-handle'] },
  structure: { enum: ['any', 'editable', 'flattened', 'unspecified'] }, versions: { enum: ['any', 'recorded', 'none'] },
}, []);
const list = object({ ...project, offset: { type: 'integer', minimum: 0, maximum: 1000000 },
  limit: { type: 'integer', minimum: 1, maximum: 100 }, thumbnails: { type: 'boolean' }, query,
  sort: { enum: ['added', 'capture', 'rating', 'title'] } }, ['projectId']);
const briefLines: Schema = { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 240 } };
const brief = object({ objective: { type: 'string', maxLength: 400 }, keep: briefLines, avoid: briefLines, successChecks: briefLines }, ['objective', 'keep', 'avoid', 'successChecks']);

export const PROJECT_MANAGEMENT_SCHEMAS = {
  'get-project-batch-status': object({ ...project, jobId: id }, ['projectId', 'jobId']),
  'list-project-documents': list,
  'query-project-documents': list,
  'add-photos-to-project': object({ ...project, photos: { type: 'array', minItems: 1, maxItems: 100,
    items: object({ name: { type: 'string', minLength: 1, maxLength: 256 }, dataUrl: { type: 'string', minLength: 1, maxLength: 100000000 }, storage: { enum: ['snapshot', 'local-original'] } }, ['name', 'dataUrl']) } }, ['projectId', 'photos']),
  'set-document-rating': object({ ...documents, rating: { enum: [null, 1, 2, 3, 4, 5] } }, ['projectId', 'documentIds', 'rating']),
  'set-document-flag': object({ ...documents, flag: { enum: [null, 'pick', 'reject'] } }, ['projectId', 'documentIds', 'flag']),
  'rename-documents': object({ ...documents, pattern: { type: 'string', minLength: 1, maxLength: 256 } }, ['projectId', 'documentIds', 'pattern']),
  'undo-rename-documents': object({ ...project, undoToken: id }, ['projectId', 'undoToken']),
  'save-document-version': object(document, ['projectId', 'documentId']),
  'list-versions': object(document, ['projectId', 'documentId']),
  'restore-version': object({ ...document, versionId: id }, ['projectId', 'documentId', 'versionId']),
  'export-documents': object({ ...documents, preset: object({ format: { enum: ['jpeg', 'png', 'webp'] },
    longEdge: { type: 'integer', minimum: 1, maximum: 8192 }, quality: { type: 'number', minimum: 0.01, maximum: 1 } }, ['format', 'longEdge']) }, ['projectId', 'documentIds', 'preset']),
  'archive-project': object(project, ['projectId']), 'unarchive-project': object(project, ['projectId']),
  'delete-project': object(project, ['projectId']), 'restore-project': object(project, ['projectId']),
  'get-project-brief': object(project, ['projectId']),
  'set-project-brief': object({ ...project, brief: { ...brief, type: ['object', 'null'] } }, ['projectId', 'brief']),
  'rename-project': object({ ...project, name: { type: 'string', minLength: 1, maxLength: 256 } }, ['projectId', 'name']),
  'run-project-selection': object({ ...documents, recipe: { type: 'string', minLength: 1, maxLength: 1000000 },
    variables: { type: 'object', properties: {}, additionalProperties: { type: 'string', maxLength: 10000 } }, idempotencyKey: { type: 'string', minLength: 8, maxLength: 96 } }, ['projectId', 'documentIds', 'recipe']),
} as const satisfies Record<ProjectManagementCommand, Schema>;

export const PROJECT_MANAGEMENT_METHODS = {
  'get-project-batch-status': 'getProjectBatchStatus',
  'list-project-documents': 'listProjectDocuments', 'query-project-documents': 'queryProjectDocuments',
  'add-photos-to-project': 'addPhotosToProject', 'set-document-rating': 'setDocumentRating', 'set-document-flag': 'setDocumentFlag',
  'rename-documents': 'renameDocuments', 'undo-rename-documents': 'undoRenameDocuments',
  'save-document-version': 'saveDocumentVersion', 'list-versions': 'listVersions', 'restore-version': 'restoreVersion',
  'export-documents': 'exportDocuments', 'archive-project': 'archiveProject', 'unarchive-project': 'unarchiveProject',
  'delete-project': 'deleteProject', 'restore-project': 'restoreProject', 'get-project-brief': 'getProjectBrief',
  'set-project-brief': 'setProjectBrief', 'rename-project': 'renameProject', 'run-project-selection': 'runProjectSelection',
} as const satisfies Record<ProjectManagementCommand, string>;

export const PROJECT_MANAGEMENT_DESCRIPTIONS: Record<ProjectManagementCommand, string> = {
  'get-project-batch-status': 'Read the durable state and per-document outcomes of a local project batch without replaying it.',
  'list-project-documents': 'Read a page of local photo metadata, edited state, version counts and optional small thumbnails.',
  'query-project-documents': 'Resolve the same title, rating threshold, flag, capture, camera and source filters as the project UI. Returns an explicit page of IDs, never hidden selection authority.',
  'add-photos-to-project': 'Add local PNG, JPEG or WebP data URLs (snapshot by default, explicit local-original keeps original bytes in device storage) through the project UI ingestion path; report added IDs and independent skips with reasons.',
  'set-document-rating': 'Set or clear the star rating for an explicit selection of project documents.',
  'set-document-flag': 'Pick, reject or clear the cull flag for an explicit selection of project documents.',
  'rename-documents': 'Rename one photo or a selection atomically with a pattern; {n} is a one-based sequence. Returns one guarded Undo token.',
  'undo-rename-documents': 'Undo one atomic rename if the project incarnation and every renamed title still match.',
  'save-document-version': 'Save the edited open document to its exact linked project photo as an editable version. Refuses mismatched or changed documents.',
  'list-versions': 'List local saved version metadata without tile IDs or image bytes.',
  'restore-version': 'Restore one saved head through the Library store, retaining the outgoing head as a version.',
  'export-documents': 'Render a selection locally with an explicit format, long edge and quality. Returns requested download names; the CLI confirms files written.',
  'archive-project': 'Archive a local project while retaining all photos and versions.',
  'unarchive-project': 'Return an archived project to the active Library.',
  'delete-project': 'Move a project to Recently deleted, retaining its data. Permanent deletion is unavailable.',
  'restore-project': 'Restore a project from Recently deleted.',
  'get-project-brief': 'Read the local standing project brief.',
  'set-project-brief': 'Set the validated local standing brief; null clears it. Does not start editing or contact a provider.',
  'rename-project': 'Rename a saved local project through the same Library store action as the UI.',
  'run-project-selection': 'Queue the existing durable project batch for explicit document IDs in project order; returns a job receipt, not completion.',
};

export function isProjectManagementCommand(value: string): value is ProjectManagementCommand {
  return Object.hasOwn(PROJECT_MANAGEMENT_SCHEMAS, value);
}

function check(schema: Schema, value: unknown, path: string): void {
  if (schema.enum && !schema.enum.includes(value)) throw new Error(path + ' has an unsupported value.');
  const types = typeof schema.type === 'string' ? [schema.type] : schema.type;
  if (value === null && types?.includes('null')) return;
  if (types && !types.some(type => type === 'object' ? isRecord(value) : type === 'array' ? Array.isArray(value)
    : type === 'integer' ? typeof value === 'number' && Number.isSafeInteger(value) : typeof value === type)) throw new Error(path + ' has the wrong type.');
  if (typeof value === 'string' && ((schema.minLength !== undefined && value.trim().length < schema.minLength)
    || (schema.maxLength !== undefined && value.length > schema.maxLength))) throw new Error(path + ' has an invalid length.');
  if (typeof value === 'number' && (!Number.isFinite(value) || (schema.minimum !== undefined && value < schema.minimum)
    || (schema.maximum !== undefined && value > schema.maximum))) throw new Error(path + ' is outside its allowed range.');
  if (Array.isArray(value)) {
    if ((schema.minItems !== undefined && value.length < schema.minItems) || (schema.maxItems !== undefined && value.length > schema.maxItems)
      || (schema.uniqueItems && new Set(value).size !== value.length)) throw new Error(path + ' has an invalid count or duplicate IDs.');
    value.forEach((entry, index) => { if (schema.items) check(schema.items, entry, path + '[' + index + ']'); });
  }
  if (isRecord(value)) {
    for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) throw new Error(path + '.' + key + ' is required.');
    for (const [key, entry] of Object.entries(value)) {
      const child = Object.hasOwn(schema.properties ?? {}, key) ? schema.properties?.[key] : undefined;
      if (child) check(child, entry, path + '.' + key);
      else if (schema.additionalProperties === false) throw new Error(path + '.' + key + ' is not allowed.');
      else if (typeof schema.additionalProperties === 'object') check(schema.additionalProperties, entry, path + '.' + key);
    }
  }
}

/** The same closed validator runs on DOM, tools and direct browser calls before any side effect. */
export function parseProjectManagementRequest<K extends ProjectManagementCommand>(command: K, value: unknown): ProjectManagementRequests[K] {
  const detached = detachProjectData(value, new Set<object>(), 0);
  check(PROJECT_MANAGEMENT_SCHEMAS[command], detached, command);
  return detached as ProjectManagementRequests[K];
}

export function isProjectManagementPanelCommand(value: { command: string }): value is ProjectManagementPanelCommand {
  return isProjectManagementCommand(value.command);
}

function detachProjectData(value: unknown, ancestors: Set<object>, depth: number): unknown {
  if (depth > 12) throw new Error('Project request is nested too deeply.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value !== 'object' || ancestors.has(value)) throw new Error('Project request must contain plain JSON data.');
  const array = Array.isArray(value);
  if (Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype) && Object.getPrototypeOf(value) !== null) {
    throw new Error('Project request must contain plain JSON data.');
  }
  ancestors.add(value);
  try {
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const entries: [string, unknown][] = [];
    for (const key of Reflect.ownKeys(descriptors)) {
      if (array && key === 'length') continue;
      if (typeof key !== 'string') throw new Error('Project request must contain plain JSON data.');
      const descriptor = descriptors[key];
      if (!Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) throw new Error('Project request must contain plain JSON data.');
      entries.push([key, detachProjectData(descriptor.value, ancestors, depth + 1)]);
    }
    if (!array) return Object.fromEntries(entries);
    if (entries.length !== (value as unknown[]).length || entries.some(([key], index) => key !== String(index))) throw new Error('Project request arrays must be dense.');
    return entries.map(([, entry]) => entry);
  } finally { ancestors.delete(value); }
}

const resultBase = { projectId: id };
const photoResult = object({ id, displayName: { type: 'string' }, width: { type: 'integer' }, height: { type: 'integer' },
  rating: { enum: [null, 1, 2, 3, 4, 5] }, flag: { enum: [null, 'pick', 'reject'] }, edited: { type: 'boolean' },
  versionsCount: { type: 'integer' }, source: { enum: ['snapshot', 'handle', 'placeholder'] }, thumbnail: { type: ['string', 'null'] } },
['id', 'displayName', 'width', 'height', 'rating', 'flag', 'edited', 'versionsCount', 'source']);
const listResult = object({ ...resultBase, documents: { type: 'array', items: photoResult }, total: { type: 'integer' }, nextOffset: { type: ['integer', 'null'] } }, ['projectId', 'documents', 'total', 'nextOffset']);
const statusResult = object({ ...resultBase, status: { type: 'string' }, documentIds: { type: 'array', items: id }, undoToken: id, name: { type: 'string' } }, ['projectId', 'status']);
const briefResult = object({ ...resultBase, brief: { ...brief, type: ['object', 'null'], properties: { ...brief.properties, updatedAt: { type: 'number' } }, required: ['objective', 'keep', 'avoid', 'successChecks', 'updatedAt'] } }, ['projectId', 'brief']);
export const PROJECT_MANAGEMENT_OUTPUT_SCHEMAS: Record<ProjectManagementCommand, Schema> = {
  'get-project-batch-status': object({ ...resultBase, job: object({ id, status: { type: 'string' }, items: { type: 'array', items: object({ documentId: id, status: { type: 'string' } }, ['documentId', 'status']) } }, ['id', 'status', 'items']) }, ['projectId', 'job']),
  'list-project-documents': listResult, 'query-project-documents': listResult,
  'add-photos-to-project': object({ ...resultBase, added: { type: 'array', items: id }, skipped: { type: 'array', items: object({ name: { type: 'string' }, reason: { type: 'string' } }, ['name', 'reason']) } }, ['projectId', 'added', 'skipped']),
  'set-document-rating': statusResult, 'set-document-flag': statusResult, 'rename-documents': statusResult, 'undo-rename-documents': statusResult,
  'save-document-version': statusResult, 'restore-version': statusResult,
  'list-versions': object({ ...resultBase, versions: { type: 'array', items: object({ id, savedAt: { type: 'number' }, revision: { type: 'number' }, title: { type: ['string', 'null'] }, width: { type: ['number', 'null'] }, height: { type: ['number', 'null'] }, fidelity: { type: ['string', 'null'] } }, ['id', 'savedAt', 'revision', 'title', 'width', 'height', 'fidelity']) } }, ['projectId', 'versions']),
  'export-documents': object({ ...resultBase, files: { type: 'array', items: object({ documentId: id, fileName: { type: 'string' }, status: { enum: ['download-requested'] } }, ['documentId', 'fileName', 'status']) }, failed: { type: 'array', items: object({ documentId: id, reason: { type: 'string' } }, ['documentId', 'reason']) } }, ['projectId', 'files', 'failed']),
  'archive-project': statusResult, 'unarchive-project': statusResult, 'delete-project': statusResult, 'restore-project': statusResult,
  'get-project-brief': briefResult, 'set-project-brief': briefResult, 'rename-project': statusResult,
  'run-project-selection': object({ status: { enum: ['created', 'deduped'] }, jobId: id, durableStatus: { type: 'string' }, dedupeKey: { type: 'string' } }, ['status', 'jobId', 'durableStatus', 'dedupeKey']),
};
