import { parseLocalMethodRequest, type AutomationLocalMethodRequest } from './localMethodCommand';
import {
  parseCompileLayerProgramRequest,
  parseRunLayerProgramRequest,
  type AutomationCompileLayerProgramRequest,
  type AutomationRunLayerProgramRequest,
} from './layerProgramCommand';
import { parseProjectManagementRequest, isProjectManagementCommand, type ProjectManagementPanelCommand } from './projectManagement';
import { parseTonePolicy, type TonePolicy } from './tonePolicySchema';
import { errorMessage } from '@/lib/platform/errors';
import { isRecord } from '@/lib/guards';
import { AUTOMATION_AGENT_COMMAND_EXAMPLES } from './agentCommandSchema';
import { automationCommandDescriptor, type AutomationCommandPayloadBinding } from './commandManifest';
import { parseAiTreatmentPlanArtifact, type AiTreatmentPlanArtifact } from '@/lib/automation/project/aiTreatmentPlan';
import { automationCreativeBriefFromUnknown, type AutomationCreativeBrief } from './briefs';
import type { AutomationRecipeVariables, AutomationVariantJob } from './recipeTypes';
import { automationVariablesFromUnknown } from './recipeVariables';
import type {
  AutomationEditorCommandListRequest,
  AutomationEditorCommandRequest,
  AutomationEditorCommandRunRequest,
} from './editorCommands';

export interface AutomationCreateBlankDocumentPayload {
  dpi?: number;
  height: number;
  name?: string;
  width: number;
}

export interface AutomationCreateAndRunRecipeJsonPayload {
  document: AutomationCreateBlankDocumentPayload;
  json: string;
  variables?: AutomationRecipeVariables;
}

export interface AutomationCreateAndRunRecipeJsonVariantsPayload {
  document: AutomationCreateBlankDocumentPayload;
  jobs: AutomationVariantJob[];
  json: string;
}

export interface AutomationRunProjectBatchPayload {
  idempotencyKey?: string;
  projectId: string;
  recipe: string;
  variables: AutomationRecipeVariables;
}

export interface AutomationRunAiTreatmentArtifactPayload {
  artifact: AiTreatmentPlanArtifact;
}

export interface AutomationProjectMetadataPatchPayload {
  /** `null` clears the color tag; the closed 8-value set is enforced at execution. */
  colorTag?: string | null;
  notes?: string;
  projectId: string;
}

export type AutomationOpenImageMode = 'open' | 'place';

export interface AutomationOpenImageDataUrlPayload {
  dataUrl: string;
  mode?: AutomationOpenImageMode;
  name?: string;
}

export interface AutomationRunOpenAiEditPayload {
  document?: AutomationCreateBlankDocumentPayload;
  includeImageContext?: boolean;
  instruction: string;
  maxRounds?: number;
  model?: string;
  sourceImage?: AutomationOpenImageDataUrlPayload;
}

export type AutomationPanelCommand =
  | { command: 'run-local-method'; request: AutomationLocalMethodRequest }
  | { command: 'compile-layer-program'; request: AutomationCompileLayerProgramRequest }
  | { command: 'run-layer-program'; request: AutomationRunLayerProgramRequest }
  | ProjectManagementPanelCommand
  | { command: 'create-and-run-recipe-json'; document: AutomationCreateBlankDocumentPayload; json: string; variables: AutomationRecipeVariables }
  | { command: 'create-and-run-recipe-json-variants'; document: AutomationCreateBlankDocumentPayload; jobs: AutomationVariantJob[]; json: string }
  | { command: 'create-blank-document'; document: AutomationCreateBlankDocumentPayload }
  | { command: 'delete-custom-recipe'; id: string }
  | { command: 'get-creative-brief-example' }
  | { command: 'get-task-pack-command'; id: string }
  | { command: 'get-manifest' }
  | { command: 'get-project-analytics'; projectId: string }
  | { command: 'get-project-photo-measurements'; projectId: string }
  | { command: 'list-projects' }
  | { command: 'create-project'; name: string }
  | { command: 'update-project-metadata'; colorTag?: string | null; notes?: string; projectId: string }
  | { command: 'get-openai-edit-status' }
  | { command: 'get-prompt' }
  | { command: 'get-status' }
  | { command: 'list-editor-commands'; request: AutomationEditorCommandListRequest }
  | { command: 'preview-editor-command'; request: AutomationEditorCommandRequest }
  | { command: 'correct-photo-tone'; policy: TonePolicy }
  | { command: 'run-editor-command'; request: AutomationEditorCommandRunRequest }
  | { command: 'import-recipe-json'; json: string }
  | { command: 'list-recipes' }
  | { command: 'list-task-packs' }
  | { command: 'open-image-data-url'; image: AutomationOpenImageDataUrlPayload }
  | { command: 'plan-creative-brief'; brief: AutomationCreativeBrief }
  | { command: 'run-recipe-by-id'; id: string; variables: AutomationRecipeVariables }
  | { command: 'run-recipe-json'; json: string; variables: AutomationRecipeVariables }
  | { command: 'run-ai-treatment-artifact'; artifact: AiTreatmentPlanArtifact }
  | { command: 'run-recipe-variants-by-id'; id: string; jobs: AutomationVariantJob[] }
  | { command: 'run-recipe-json-variants'; jobs: AutomationVariantJob[]; json: string }
  | { command: 'run-project-batch'; idempotencyKey?: string; projectId: string; recipe: string; variables: AutomationRecipeVariables }
  | { command: 'run-openai-mock-edit'; document?: AutomationCreateBlankDocumentPayload; includeImageContext: boolean; instruction: string; maxRounds?: number; model?: string; sourceImage?: AutomationOpenImageDataUrlPayload }
  | { command: 'run-openai-edit'; document?: AutomationCreateBlankDocumentPayload; includeImageContext: boolean; instruction: string; maxRounds?: number; model?: string; sourceImage?: AutomationOpenImageDataUrlPayload }
  | { command: 'run-task-pack-by-id'; id: string }
  | { command: 'validate-recipe'; json: string };

/** The command surface reads an absent or rejected variables block as `{}`, never `undefined`. */
function variablesFromUnknown(value: unknown, errors: string[], path: string): AutomationRecipeVariables {
  return automationVariablesFromUnknown(value, path, errors) ?? {};
}

function jobsFromUnknown(value: unknown, errors: string[]): AutomationVariantJob[] {
  if (!Array.isArray(value)) {
    errors.push('jobs must be an array.');
    return [];
  }

  return value.map((item, index): AutomationVariantJob => {
    const path = 'jobs[' + index.toString() + ']';

    if (!isRecord(item)) {
      errors.push(path + ' must be an object.');
      return { variables: {} };
    }

    if (Object.prototype.hasOwnProperty.call(item, 'variables')) {
      if (item.name !== undefined && typeof item.name !== 'string') {
        errors.push(path + '.name must be a string.');
      }
      errors.push(...unreadFields(item, ['name', 'variables']).map((key) => path + '.' + key + ' must be inside ' + path + '.variables.'));

      return {
        name: typeof item.name === 'string' && item.name.trim().length > 0 ? item.name.trim() : undefined,
        variables: variablesFromUnknown(item.variables, errors, path + '.variables'),
      };
    }

    return { variables: variablesFromUnknown(item, errors, path) };
  });
}

/**
 * What a recipe-running command reads from its payload. Any other field is refused, as the published schema says:
 * a dropped `documentIds` would run on the whole project, a dropped `variables` would put the recipe's old words on
 * every photo, and neither would be noticed.
 */
const RECIPE_RUN_PAYLOAD_FIELDS: Partial<Record<AutomationCommandPayloadBinding, readonly string[]>> = {
  'create-and-run-recipe-json': ['document', 'json', 'variables'],
  'create-and-run-recipe-json-variants': ['document', 'jobs', 'json'],
  'project-batch': ['idempotencyKey', 'json', 'projectId', 'recipe', 'variables'],
  'recipe-id-jobs': ['id', 'jobs'],
  'recipe-id-variables': ['id', 'variables'],
  'recipe-json-jobs': ['jobs', 'json'],
  'recipe-json-variables': ['json', 'variables'],
};
/** `id` beside `command` is also the request id of a DOM event. */
const COMMAND_ENVELOPE_FIELDS = ['command', 'id', 'payload'];

function unreadFields(value: Record<string, unknown>, read: readonly string[]): string[] {
  return Object.keys(value).filter((key) => value[key] !== undefined && !read.includes(key));
}

function unreadRecipeRunFieldErrors(parsed: Record<string, unknown>, payload: unknown, binding: AutomationCommandPayloadBinding): string[] {
  const fields = RECIPE_RUN_PAYLOAD_FIELDS[binding];

  if (!fields) {
    return [];
  }
  // Without an object payload the parser reads its fields from beside `command`.
  if (!isRecord(payload)) {
    return unreadFields(parsed, [...COMMAND_ENVELOPE_FIELDS, ...fields]).map((key) => key + ' is not supported here.');
  }

  const isWholeRecipe = binding === 'recipe-json-variables' && payload.json === undefined;

  return [
    ...unreadFields(parsed, COMMAND_ENVELOPE_FIELDS).map((key) => key + (fields.includes(key) ? ' must be inside payload.' : ' is not supported here.')),
    ...(isWholeRecipe ? [] : unreadFields(payload, fields)).map((key) => 'payload.' + key + ' is not supported.'
      + (binding === 'project-batch' && key === 'documentIds' ? ' run-project-batch runs on every photo; use run-project-selection to choose photos.' : '')),
  ];
}

function recipeJsonFromUnknown(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }

  if (isRecord(value)) {
    return JSON.stringify(value);
  }

  return null;
}

function looksLikeRecipe(value: unknown): boolean {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.name === 'string'
    && Array.isArray(value.steps);
}

function recipeIdFromUnknown(value: unknown, command: string, errors: string[]): string | null {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value;
  }

  if (isRecord(value) && typeof value.id === 'string' && value.id.trim().length > 0) {
    return value.id;
  }

  errors.push(command + ' requires a recipe id string or payload.id.');

  return null;
}

function taskPackIdFromUnknown(value: unknown, command: string, errors: string[]): string | null {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }

  if (isRecord(value) && typeof value.id === 'string' && value.id.trim().length > 0) {
    return value.id.trim();
  }

  errors.push(command + ' requires a task pack id string or payload.id.');

  return null;
}

function editorCommandIdFromUnknown(value: unknown, command: string, errors: string[]): string | null {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }

  if (isRecord(value) && typeof value.id === 'string' && value.id.trim().length > 0) {
    return value.id.trim();
  }

  errors.push(command + ' requires an editor command id string or payload.id.');
  return null;
}

function editorCommandListRequestFromUnknown(value: unknown, errors: string[]): AutomationEditorCommandListRequest {
  if (value === undefined) {
    return {};
  }
  if (!isRecord(value)) {
    errors.push('list-editor-commands payload must be an object when provided.');
    return {};
  }

  const request: AutomationEditorCommandListRequest = {};

  if (value.query !== undefined) {
    if (typeof value.query !== 'string') {
      errors.push('list-editor-commands payload.query must be a string.');
    } else {
      request.query = value.query;
    }
  }
  if (value.group !== undefined) {
    if (typeof value.group !== 'string') {
      errors.push('list-editor-commands payload.group must be a string.');
    } else {
      request.group = value.group;
    }
  }
  if (value.includeDisabled !== undefined) {
    if (typeof value.includeDisabled !== 'boolean') {
      errors.push('list-editor-commands payload.includeDisabled must be a boolean.');
    } else {
      request.includeDisabled = value.includeDisabled;
    }
  }
  if (value.limit !== undefined) {
    if (typeof value.limit !== 'number' || !Number.isFinite(value.limit) || value.limit < 1 || value.limit > 500) {
      errors.push('list-editor-commands payload.limit must be between 1 and 500.');
    } else {
      request.limit = Math.round(value.limit);
    }
  }

  return request;
}

function editorCommandRunRequestFromUnknown(value: unknown, errors: string[]): AutomationEditorCommandRunRequest | null {
  const id = editorCommandIdFromUnknown(value, 'run-editor-command', errors);

  if (!id) {
    return null;
  }

  const request: AutomationEditorCommandRunRequest = { id };

  if (isRecord(value)) {
    if (value.allowUi !== undefined && typeof value.allowUi !== 'boolean') {
      errors.push('run-editor-command payload.allowUi must be a boolean.');
    } else if (typeof value.allowUi === 'boolean') {
      request.allowUi = value.allowUi;
    }
    if (value.confirmed !== undefined && typeof value.confirmed !== 'boolean') {
      errors.push('run-editor-command payload.confirmed must be a boolean.');
    } else if (typeof value.confirmed === 'boolean') {
      request.confirmed = value.confirmed;
    }
    // Carried through unvalidated on purpose: only the resolved command knows
    // its declared schema, so `prepareEditorCommandExecution` is the one place
    // that may accept or refuse a value. Transport checks only the container.
    if (value.parameters !== undefined) {
      if (!isRecord(value.parameters) || Array.isArray(value.parameters)) {
        errors.push('run-editor-command payload.parameters must be an object.');
      } else {
        request.parameters = value.parameters;
      }
    }
  }

  return errors.length === 0 ? request : null;
}

function positiveIntegerFromUnknown(value: unknown, path: string, errors: string[]): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    errors.push(path + ' must be a positive number.');
    return null;
  }

  const rounded = Math.round(value);

  if (rounded > 16384) {
    errors.push(path + ' must be 16384 or smaller.');
    return null;
  }

  return rounded;
}

function optionalDpiFromUnknown(value: unknown, errors: string[], path: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    errors.push(path + ' must be a positive number.');
    return undefined;
  }

  return Math.round(value);
}

const SUPPORTED_IMAGE_DATA_URL_PATTERN = /^data:image\/(?:png|jpe?g|webp);base64,/i;
const RUN_OPENAI_EDIT_SECRET_FIELD_NAMES = new Set([
  'apiKey',
  'authorization',
  'bearerToken',
  'geminiApiKey',
  'GeminiApiKey',
  'GEMINI_API_KEY',
  'googleApiKey',
  'GoogleApiKey',
  'GOOGLE_API_KEY',
  'openAiApiKey',
  'openaiApiKey',
  'OPENAI_API_KEY',
]);

function openImageDataUrlFromUnknown(value: unknown, errors: string[], path = 'payload'): AutomationOpenImageDataUrlPayload | null {
  if (!isRecord(value)) {
    errors.push('open-image-data-url requires ' + path + '.dataUrl.');
    return null;
  }

  const dataUrl = typeof value.dataUrl === 'string' ? value.dataUrl.trim() : '';

  if (!SUPPORTED_IMAGE_DATA_URL_PATTERN.test(dataUrl)) {
    errors.push(path + '.dataUrl must be a PNG, JPEG, or WebP data URL.');
  }

  let mode: AutomationOpenImageMode | undefined;

  if (value.mode !== undefined) {
    if (value.mode !== 'open' && value.mode !== 'place') {
      errors.push(path + '.mode must be "open" or "place" when provided.');
    } else {
      mode = value.mode;
    }
  }

  let name: string | undefined;

  if (value.name !== undefined) {
    if (typeof value.name !== 'string' || value.name.trim().length === 0) {
      errors.push(path + '.name must be a non-empty string when provided.');
    } else {
      name = value.name.trim();
    }
  }

  if (errors.length > 0) {
    return null;
  }

  return {
    dataUrl,
    ...(mode === undefined ? {} : { mode }),
    ...(name === undefined ? {} : { name }),
  };
}

function createBlankDocumentFromUnknown(value: unknown, errors: string[], path = 'payload'): AutomationCreateBlankDocumentPayload | null {
  if (!isRecord(value)) {
    errors.push('create-blank-document requires ' + path + '.width and ' + path + '.height.');
    return null;
  }

  const width = positiveIntegerFromUnknown(value.width, path + '.width', errors);
  const height = positiveIntegerFromUnknown(value.height, path + '.height', errors);
  const dpi = optionalDpiFromUnknown(value.dpi, errors, path + '.dpi');

  if (value.name !== undefined && typeof value.name !== 'string') {
    errors.push(path + '.name must be a string.');
  }

  if (width === null || height === null || errors.length > 0) {
    return null;
  }

  const name = typeof value.name === 'string' && value.name.trim().length > 0 ? value.name.trim() : undefined;

  return {
    ...(dpi === undefined ? {} : { dpi }),
    height,
    ...(name === undefined ? {} : { name }),
    width,
  };
}

function createAndRunRecipeJsonFromUnknown(value: unknown, errors: string[]): AutomationCreateAndRunRecipeJsonPayload | null {
  if (!isRecord(value)) {
    errors.push('create-and-run-recipe-json requires a payload object.');
    return null;
  }

  const document = createBlankDocumentFromUnknown(value.document, errors, 'payload.document');
  const json = recipeJsonFromUnknown(value.json);

  if (!json) {
    errors.push('create-and-run-recipe-json requires payload.json.');
  }

  const variables = variablesFromUnknown(value.variables, errors, 'payload.variables');

  return document && json && errors.length === 0 ? { document, json, variables } : null;
}

function createAndRunRecipeJsonVariantsFromUnknown(value: unknown, errors: string[]): AutomationCreateAndRunRecipeJsonVariantsPayload | null {
  if (!isRecord(value)) {
    errors.push('create-and-run-recipe-json-variants requires a payload object.');
    return null;
  }

  const document = createBlankDocumentFromUnknown(value.document, errors, 'payload.document');
  const json = recipeJsonFromUnknown(value.json);

  if (!json) {
    errors.push('create-and-run-recipe-json-variants requires payload.json.');
  }

  const jobs = jobsFromUnknown(value.jobs, errors);

  return document && json && errors.length === 0 ? { document, jobs, json } : null;
}

function runProjectBatchFromUnknown(value: unknown, errors: string[]): AutomationRunProjectBatchPayload | null {
  if (!isRecord(value)) {
    errors.push('run-project-batch requires a payload object.');
    return null;
  }

  const projectId = typeof value.projectId === 'string' ? value.projectId.trim() : '';

  if (projectId.length === 0) {
    errors.push('run-project-batch requires payload.projectId.');
  }

  const recipe = recipeJsonFromUnknown(value.recipe ?? value.json);

  if (!recipe) {
    errors.push('run-project-batch requires payload.recipe.');
  }

  const variables = variablesFromUnknown(value.variables, errors, 'payload.variables');
  const idempotencyKey = typeof value.idempotencyKey === 'string' ? value.idempotencyKey : undefined;

  // Dropping an unusable key would turn a retry into a second run.
  if (value.idempotencyKey !== undefined && idempotencyKey === undefined) {
    errors.push('payload.idempotencyKey must be a string.');
  }

  return projectId.length > 0 && recipe && errors.length === 0
    ? { ...(idempotencyKey === undefined ? {} : { idempotencyKey }), projectId, recipe, variables }
    : null;
}

function runAiTreatmentArtifactFromUnknown(value: unknown, errors: string[]): AutomationRunAiTreatmentArtifactPayload | null {
  if (!isRecord(value) || typeof value.artifact !== 'string') {
    errors.push('run-ai-treatment-artifact requires a serialized payload.artifact.');
    return null;
  }
  const parsed = parseAiTreatmentPlanArtifact(value.artifact);
  if (!parsed.artifact) {
    errors.push(...parsed.errors.map((error) => 'run-ai-treatment-artifact ' + error));
    return null;
  }
  return { artifact: parsed.artifact };
}

/** Accepts a bare id string or `{ projectId }`, matching the id conventions above. */
function projectIdFromUnknown(value: unknown, command: string, errors: string[]): string | null {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }

  if (isRecord(value) && typeof value.projectId === 'string' && value.projectId.trim().length > 0) {
    return value.projectId.trim();
  }

  errors.push(command + ' requires a project id string or payload.projectId.');

  return null;
}

/** Accepts a bare name string or `{ name }`. */
function projectNameFromUnknown(value: unknown, command: string, errors: string[]): string | null {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }

  if (isRecord(value) && typeof value.name === 'string' && value.name.trim().length > 0) {
    return value.name.trim();
  }

  errors.push(command + ' requires a project name string or payload.name.');

  return null;
}

/**
 * Shape-checks a project metadata patch. The color tag's closed 8-value set is
 * deliberately not re-declared here: `src/lib/automation` is UI-neutral and the
 * tag list lives with the Library summaries, so the execution path keeps
 * enforcing it with its existing message. This parser rejects anything that is
 * not a string or an explicit `null`.
 */
function projectMetadataPatchFromUnknown(value: unknown, command: string, errors: string[]): AutomationProjectMetadataPatchPayload | null {
  if (!isRecord(value)) {
    errors.push(command + ' requires a payload object with projectId.');
    return null;
  }

  const projectId = projectIdFromUnknown(value, command, errors);
  let colorTag: string | null | undefined;
  let notes: string | undefined;

  if (value.colorTag !== undefined) {
    if (value.colorTag !== null && typeof value.colorTag !== 'string') {
      errors.push(command + ' payload.colorTag must be a color tag string or null.');
    } else {
      colorTag = value.colorTag;
    }
  }

  if (value.notes !== undefined) {
    if (typeof value.notes !== 'string') {
      errors.push(command + ' payload.notes must be a string.');
    } else {
      notes = value.notes;
    }
  }

  if (colorTag === undefined && notes === undefined) {
    errors.push(command + ' requires payload.notes or payload.colorTag.');
  }

  if (projectId === null || errors.length > 0) {
    return null;
  }

  return {
    ...(colorTag === undefined ? {} : { colorTag }),
    ...(notes === undefined ? {} : { notes }),
    projectId,
  };
}

function creativeBriefFromUnknown(value: unknown, errors: string[]): AutomationCreativeBrief | null {
  let source = value;

  if (typeof source === 'string') {
    try {
      source = JSON.parse(source) as unknown;
    } catch (error) {
      errors.push(errorMessage(error, 'plan-creative-brief payload JSON could not be parsed.'));
      return null;
    }
  }

  if (isRecord(source) && source.brief !== undefined) {
    source = source.brief;
  }

  const parsed = automationCreativeBriefFromUnknown(source);

  errors.push(...parsed.errors);

  return parsed.brief;
}

function runOpenAiEditFromUnknown(value: unknown, errors: string[], commandName: 'run-openai-edit' | 'run-openai-mock-edit'): AutomationRunOpenAiEditPayload | null {
  const source = typeof value === 'string' ? { instruction: value } : value;

  if (!isRecord(source)) {
    errors.push(commandName + ' requires an instruction string or payload.instruction.');
    return null;
  }

  Object.keys(source).forEach((key) => {
    if (RUN_OPENAI_EDIT_SECRET_FIELD_NAMES.has(key)) {
      errors.push(commandName + ' must not include API keys or bearer tokens; browser commands never accept provider credentials. Use the external Node CLI handoff for provider-backed work.');
    }
  });

  const instruction = typeof source.instruction === 'string' ? source.instruction.trim() : '';

  if (instruction.length === 0) {
    errors.push(commandName + ' requires a non-empty instruction.');
  }

  let model: string | undefined;

  if (source.model !== undefined) {
    if (typeof source.model !== 'string' || source.model.trim().length === 0) {
      errors.push(commandName + ' model must be a non-empty string when provided.');
    } else {
      model = source.model.trim();
    }
  }

  let maxRounds: number | undefined;

  if (source.maxRounds !== undefined) {
    if (typeof source.maxRounds !== 'number' || !Number.isFinite(source.maxRounds) || source.maxRounds <= 0) {
      errors.push(commandName + ' maxRounds must be a positive number when provided.');
    } else {
      maxRounds = Math.max(1, Math.min(Math.round(source.maxRounds), 8));
    }
  }

  let includeImageContext = true;

  if (source.includeImageContext !== undefined) {
    if (typeof source.includeImageContext !== 'boolean') {
      errors.push(commandName + ' includeImageContext must be a boolean when provided.');
    } else {
      includeImageContext = source.includeImageContext;
    }
  }

  let document: AutomationCreateBlankDocumentPayload | undefined;

  if (source.document !== undefined) {
    const documentErrors: string[] = [];
    const parsedDocument = createBlankDocumentFromUnknown(source.document, documentErrors, 'payload.document');

    errors.push(...documentErrors);

    if (parsedDocument) {
      document = parsedDocument;
    }
  }

  let sourceImage: AutomationOpenImageDataUrlPayload | undefined;

  if (source.sourceImage !== undefined) {
    const imageErrors: string[] = [];
    const parsedImage = openImageDataUrlFromUnknown(source.sourceImage, imageErrors, 'payload.sourceImage');

    errors.push(...imageErrors);

    if (parsedImage) {
      sourceImage = parsedImage;
    }
  }

  return instruction.length > 0 && errors.length === 0
    ? {
      ...(document === undefined ? {} : { document }),
      includeImageContext,
      instruction,
      ...(maxRounds === undefined ? {} : { maxRounds }),
      ...(model === undefined ? {} : { model }),
      ...(sourceImage === undefined ? {} : { sourceImage }),
    }
    : null;
}

export function automationCommandExample(): string {
  return JSON.stringify(AUTOMATION_AGENT_COMMAND_EXAMPLES[0].command, null, 2);
}

/**
 * Parses one agent command. The command surface is not re-declared here: the
 * command name is resolved to its `AUTOMATION_COMMAND_MANIFEST` descriptor, and
 * the descriptor's `payload` binding selects the branch below. Narrowing on the
 * binding gives each branch exactly the command names it serves, so a manifest
 * entry with no branch (or a branch with no manifest entry) is a compile error.
 *
 * The switch stays exhaustive and fail-closed on purpose: an unknown command
 * has no descriptor and is rejected before any payload is read.
 */
export function parseAutomationCommand(value: unknown): { command: AutomationPanelCommand | null; errors: string[] } {
  const parsed = value;

  if (!isRecord(parsed) || typeof parsed.command !== 'string') {
    return { command: null, errors: ['Agent command must be an object with a command string.'] };
  }

  const errors: string[] = [];
  const payload = parsed.payload;
  const command = parsed.command;
  const descriptor = automationCommandDescriptor(command);

  if (!descriptor) {
    return { command: null, errors: ['Unsupported agent command: ' + command] };
  }

  const unread = unreadRecipeRunFieldErrors(parsed, payload, descriptor.payload);

  if (unread.length > 0) {
    return { command: null, errors: unread };
  }

  switch (descriptor.payload) {
    case 'not-parseable': {
      // Window-API-only methods have no command name, so this branch is only
      // reachable if a manifest entry gains one without gaining a parser.
      return { command: null, errors: ['Unsupported agent command: ' + command] };
    }

    case 'none': {
      return { command: { command: descriptor.command }, errors: [] };
    }

    case 'task-pack-id': {
      const id = taskPackIdFromUnknown(payload ?? parsed.id, command, errors);

      return { command: id && errors.length === 0 ? { command: descriptor.command, id } : null, errors };
    }

    case 'editor-command-list': {
      const request = editorCommandListRequestFromUnknown(payload, errors);
      return { command: errors.length === 0 ? { command: descriptor.command, request } : null, errors };
    }

    case 'editor-command-preview': {
      const id = editorCommandIdFromUnknown(payload ?? parsed.id, command, errors);
      return { command: id && errors.length === 0 ? { command: descriptor.command, request: { id } } : null, errors };
    }

    case 'editor-command-run': {
      const request = editorCommandRunRequestFromUnknown(payload ?? parsed, errors);
      return { command: request && errors.length === 0 ? { command: descriptor.command, request } : null, errors };
    }

    case 'local-method': {
      try { return { command: { command: descriptor.command, request: parseLocalMethodRequest(payload) }, errors: [] }; }
      catch { return { command: null, errors: ['Invalid local method request.'] }; }
    }

    case 'layer-program-compile': {
      try { return { command: { command: descriptor.command, request: parseCompileLayerProgramRequest(payload) }, errors: [] }; }
      catch { return { command: null, errors: ['Invalid layer program compile request.'] }; }
    }

    case 'layer-program-run': {
      try { return { command: { command: descriptor.command, request: parseRunLayerProgramRequest(payload) }, errors: [] }; }
      catch { return { command: null, errors: ['Invalid layer program run request.'] }; }
    }

    case 'tone-policy': {
      const policy = parseTonePolicy(payload ?? parsed.policy);
      return policy ? { command: { command: descriptor.command, policy }, errors: [] }
        : { command: null, errors: ['Invalid tone policy.'] };
    }

    case 'blank-document': {
      const document = createBlankDocumentFromUnknown(payload ?? parsed.document, errors);

      return { command: document && errors.length === 0 ? { command: descriptor.command, document } : null, errors };
    }

    case 'image-data-url': {
      const image = openImageDataUrlFromUnknown(payload ?? parsed.image, errors);

      return { command: image && errors.length === 0 ? { command: descriptor.command, image } : null, errors };
    }

    case 'creative-brief': {
      const brief = creativeBriefFromUnknown(payload ?? parsed.brief, errors);

      return { command: brief && errors.length === 0 ? { command: descriptor.command, brief } : null, errors };
    }

    case 'openai-edit': {
      const request = runOpenAiEditFromUnknown(payload ?? parsed, errors, descriptor.command);

      return {
        command: request && errors.length === 0
          ? {
            command: descriptor.command,
            ...(request.document === undefined ? {} : { document: request.document }),
            includeImageContext: request.includeImageContext ?? true,
            instruction: request.instruction,
            ...(request.maxRounds === undefined ? {} : { maxRounds: request.maxRounds }),
            ...(request.model === undefined ? {} : { model: request.model }),
            ...(request.sourceImage === undefined ? {} : { sourceImage: request.sourceImage }),
          }
          : null,
        errors,
      };
    }

    case 'create-and-run-recipe-json': {
      const request = createAndRunRecipeJsonFromUnknown(payload, errors);

      return {
        command: request && errors.length === 0
          ? { command: descriptor.command, document: request.document, json: request.json, variables: request.variables ?? {} }
          : null,
        errors,
      };
    }

    case 'create-and-run-recipe-json-variants': {
      const request = createAndRunRecipeJsonVariantsFromUnknown(payload, errors);

      return {
        command: request && errors.length === 0
          ? { command: descriptor.command, document: request.document, jobs: request.jobs, json: request.json }
          : null,
        errors,
      };
    }

    case 'recipe-id': {
      const id = recipeIdFromUnknown(payload ?? parsed.id, command, errors);

      return { command: id && errors.length === 0 ? { command: descriptor.command, id } : null, errors };
    }

    case 'recipe-id-variables': {
      const id = recipeIdFromUnknown(payload ?? parsed.id, command, errors);
      const variables = variablesFromUnknown(isRecord(payload) ? payload.variables : isRecord(parsed) ? parsed.variables : undefined, errors, 'variables');

      return { command: id && errors.length === 0 ? { command: descriptor.command, id, variables } : null, errors };
    }

    case 'recipe-json-variables': {
      const source = isRecord(payload) ? payload : parsed;
      const recipeSource = isRecord(source) && source.json !== undefined
        ? source.json
        : looksLikeRecipe(payload)
          ? payload
          : undefined;
      const json = recipeJsonFromUnknown(recipeSource);

      if (!json) {
        errors.push('run-recipe-json requires payload.json or payload as recipe JSON.');
      }

      const variables = variablesFromUnknown(isRecord(source) ? source.variables : undefined, errors, 'variables');

      return { command: json && errors.length === 0 ? { command: descriptor.command, json, variables } : null, errors };
    }

    case 'ai-treatment-artifact': {
      const request = runAiTreatmentArtifactFromUnknown(payload, errors);
      return { command: request && errors.length === 0 ? { command: descriptor.command, artifact: request.artifact } : null, errors };
    }

    case 'recipe-id-jobs': {
      const source = isRecord(payload) ? payload : parsed;
      const id = recipeIdFromUnknown(source, command, errors);
      const jobs = jobsFromUnknown(isRecord(source) ? source.jobs : undefined, errors);

      return { command: id && errors.length === 0 ? { command: descriptor.command, id, jobs } : null, errors };
    }

    case 'recipe-json-jobs': {
      const source = isRecord(payload) ? payload : parsed;
      const json = recipeJsonFromUnknown(isRecord(source) ? source.json : undefined);

      if (!json) {
        errors.push('run-recipe-json-variants requires payload.json.');
      }

      const jobs = jobsFromUnknown(isRecord(source) ? source.jobs : undefined, errors);

      return { command: json && errors.length === 0 ? { command: descriptor.command, jobs, json } : null, errors };
    }

    case 'project-management': {
      if (!isProjectManagementCommand(descriptor.command)) return { command: null, errors: ['Unknown project management command.'] };
      try {
        const request = parseProjectManagementRequest(descriptor.command, payload);
        return { command: { command: descriptor.command, request } as ProjectManagementPanelCommand, errors: [] };
      } catch (error) { return { command: null, errors: [errorMessage(error, 'Invalid project management request.')] }; }
    }
    case 'project-batch': {
      const request = runProjectBatchFromUnknown(payload, errors);

      return {
        command: request && errors.length === 0
          ? {
            command: descriptor.command,
            ...(request.idempotencyKey === undefined ? {} : { idempotencyKey: request.idempotencyKey }),
            projectId: request.projectId,
            recipe: request.recipe,
            variables: request.variables,
          }
          : null,
        errors,
      };
    }

    case 'project-name': {
      const name = projectNameFromUnknown(payload ?? parsed.name, command, errors);

      return { command: name && errors.length === 0 ? { command: descriptor.command, name } : null, errors };
    }

    case 'project-id': {
      const projectId = projectIdFromUnknown(payload ?? parsed.projectId, command, errors);

      return { command: projectId && errors.length === 0 ? { command: descriptor.command, projectId } : null, errors };
    }

    case 'project-metadata-patch': {
      const patch = projectMetadataPatchFromUnknown(payload ?? parsed, command, errors);

      return {
        command: patch && errors.length === 0
          ? {
            command: descriptor.command,
            ...(patch.colorTag === undefined ? {} : { colorTag: patch.colorTag }),
            ...(patch.notes === undefined ? {} : { notes: patch.notes }),
            projectId: patch.projectId,
          }
          : null,
        errors,
      };
    }

    case 'recipe-json': {
      const json = recipeJsonFromUnknown(payload ?? parsed.json);

      if (!json) {
        errors.push(command + ' requires a recipe JSON payload.');
      }

      return { command: json && errors.length === 0 ? { command: descriptor.command, json } : null, errors };
    }

    default: {
      // Closed-enum guard: adding a payload binding to the manifest without a
      // branch above stops compiling here instead of silently failing at runtime.
      const unhandled: never = descriptor;

      void unhandled;

      return { command: null, errors: [...errors, 'Unsupported agent command: ' + command] };
    }
  }
}

export function parseAutomationCommandJson(text: string): { command: AutomationPanelCommand | null; errors: string[] } {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      command: null,
      errors: [errorMessage(error, 'Agent command JSON could not be parsed.')],
    };
  }

  return parseAutomationCommand(parsed);
}
