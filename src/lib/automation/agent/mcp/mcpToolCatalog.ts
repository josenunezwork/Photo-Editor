import { PROJECT_MANAGEMENT_SCHEMAS, isProjectManagementCommand } from '@/lib/automation/recipe/projectManagement';
/**
 * The MCP tool list, generated — never authored.
 *
 * An external, same-device agent process reaches the app through the
 * development-only loopback companion (`docs/adr/0015-mcp-companion-endpoint.md`).
 * What it may call is exactly the visible Agent Command inbox surface, so this
 * module derives the tool list mechanically from `AUTOMATION_COMMAND_MANIFEST`:
 *
 * - one tool per manifest row carrying the `visible-fallback` transport,
 * - plus exactly two fixed transport tools (poll / cancel) that are machinery,
 *   not commands, and cannot drift from the manifest because they carry no
 *   command payload at all.
 *
 * Two closed tables keep the generator honest, and both are compile-locked:
 *
 * - `PAYLOAD_SCHEMAS` is keyed on `AutomationCommandPayloadBinding`, so adding a
 *   24th payload binding stops compiling until its schema exists.
 * - `COMMAND_EFFECTS` is keyed on `McpToolCommandName` — the manifest's own
 *   visible-fallback command names — so a new inbox-reachable command stops
 *   compiling until it is classified read-only or mutating. Effect class cannot
 *   ride the payload binding: `task-pack-id` covers both `get-task-pack-command`
 *   (read) and `run-task-pack-by-id` (mutating).
 *
 * This module is pure and browser-safe: no DOM, no React, no I/O, no clock
 * except an injectable `generatedAt`. It deliberately imports only the command
 * manifest, so the companion can `ssrLoadModule` it without pulling the engine
 * registry into a dev-server module graph. Capability tiers are named in the
 * instructions text rather than imported; tier truth lives at the
 * editor-command layer, where the browser gates decide.
 *
 * Nothing here grants authority. A tool call only ever parks a command for a
 * human to load and run in the visible Agent Command inbox.
 */

import {
  AUTOMATION_COMMAND_MANIFEST,
  type AutomationCommandDescriptor,
  type AutomationCommandDescriptorShape,
  type AutomationCommandPayloadBinding,
} from '@/lib/automation/recipe/commandManifest';
import { APP_NAME } from '@/lib/brand';
import { countNoun } from '@/lib/shell/copyFormat';

/** The MCP revision this hand-rolled subset implements. */
export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const MCP_SERVER_NAME = 'gimpshop-web-companion';
export const MCP_SERVER_VERSION = '1';

/**
 * MCP tool names must match this. `mcpToolCatalogV1` checks every name it is
 * about to return — generated or fixed — and throws rather than emitting one
 * outside the charset (see `isMcpToolNameV1`).
 */
export const MCP_TOOL_NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const MCP_TOOL_NAME_MAX_CHARS = 64;

/**
 * `[T] extends [U]` keeps the probe non-distributive over the transport literal,
 * mirroring `commandManifest.ts`'s own derivation.
 */
type HasVisibleFallback<D> = D extends { readonly transports: readonly (infer U)[] }
  ? (['visible-fallback'] extends [U] ? D : never)
  : never;

/** Exactly the manifest command names the visible Agent Command inbox accepts. */
export type McpToolCommandName = NonNullable<HasVisibleFallback<AutomationCommandDescriptor>['command']>;

/**
 * Closed effect vocabulary. `read-only` means the command returns information
 * and changes no document, stored recipe, or Library state; everything else is
 * `mutating`. Unknown resolves to `mutating`, so an unclassified row is
 * advertised as destructive rather than as safe.
 */
export type McpToolEffectClass = 'read-only' | 'mutating';

export interface McpToolAnnotationsV1 {
  readonly destructiveHint: boolean;
  readonly idempotentHint: boolean;
  readonly openWorldHint: boolean;
  readonly readOnlyHint: boolean;
}

export interface McpJsonSchemaScalarV1 {
  readonly description?: string;
  readonly type: 'boolean' | 'integer' | 'number' | 'string';
}

export interface McpJsonSchemaArrayV1 {
  readonly description?: string;
  readonly items: McpJsonSchemaNodeV1;
  readonly type: 'array';
}

export interface McpJsonSchemaObjectV1 {
  readonly additionalProperties: boolean;
  readonly description?: string;
  readonly properties: Readonly<Record<string, McpJsonSchemaNodeV1>>;
  readonly required?: readonly string[];
  readonly type: 'object';
}

export type McpJsonSchemaNodeV1 = McpJsonSchemaArrayV1 | McpJsonSchemaObjectV1 | McpJsonSchemaScalarV1;

export interface McpToolV1 {
  readonly annotations: McpToolAnnotationsV1;
  /** `null` for the two fixed transport tools, which carry no manifest command. */
  readonly command: string | null;
  readonly description: string;
  readonly inputSchema: McpJsonSchemaObjectV1;
  readonly name: string;
}

export interface McpOmittedCommandRowV1 {
  /** Window API signature when the row has one; otherwise the command name. */
  readonly label: string;
  readonly reason: 'removed-provider' | 'window-api-only';
}

export interface McpToolCatalogPayloadV1 {
  readonly generatedAt: string;
  readonly instructions: string;
  readonly omittedCommands: readonly McpOmittedCommandRowV1[];
  readonly protocolVersion: string;
  readonly serverName: string;
  readonly serverVersion: string;
  readonly tools: readonly McpToolV1[];
}

/** Poll a submitted request; it never runs anything. */
export const MCP_REQUEST_STATUS_TOOL_NAME = 'gimpshop-request-status';
/** Remove not-yet-run work. Removing work is the one always-safe direction. */
export const MCP_REQUEST_CANCEL_TOOL_NAME = 'gimpshop-request-cancel';

export const MCP_TRANSPORT_TOOL_NAMES: readonly string[] = Object.freeze([
  MCP_REQUEST_STATUS_TOOL_NAME,
  MCP_REQUEST_CANCEL_TOOL_NAME,
]);

const READ_ONLY_ANNOTATIONS: McpToolAnnotationsV1 = Object.freeze({
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
  readOnlyHint: true,
});

const MUTATING_ANNOTATIONS: McpToolAnnotationsV1 = Object.freeze({
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
  readOnlyHint: false,
});

/**
 * Read-only means "returns information and changes nothing observable". Preview
 * and validate are read-only by contract. Detached local method computation also
 * changes no stored state; editor runs, recipe imports and Library writes are mutating.
 */
type LegacyEffectCommand = Exclude<McpToolCommandName, Extract<AutomationCommandDescriptor, { sideEffect: string }>['command']>;
const COMMAND_EFFECTS: Readonly<Record<LegacyEffectCommand, McpToolEffectClass>> = Object.freeze({
  'list-project-documents': 'read-only',
  'query-project-documents': 'read-only',
  'add-photos-to-project': 'mutating',
  'set-document-rating': 'mutating',
  'set-document-flag': 'mutating',
  'rename-documents': 'mutating',
  'undo-rename-documents': 'mutating',
  'save-document-version': 'mutating',
  'list-versions': 'read-only',
  'restore-version': 'mutating',
  'export-documents': 'mutating',
  'archive-project': 'mutating',
  'unarchive-project': 'mutating',
  'delete-project': 'mutating',
  'restore-project': 'mutating',
  'get-project-brief': 'read-only',
  'get-project-batch-status': 'read-only',
  'set-project-brief': 'mutating',
  'rename-project': 'mutating',
  'run-project-selection': 'mutating',

  'run-local-method': 'read-only',
  'compile-layer-program': 'read-only',
  'run-layer-program': 'read-only',
  'correct-photo-tone': 'mutating',
  'create-and-run-recipe-json': 'mutating',
  'create-and-run-recipe-json-variants': 'mutating',
  'create-blank-document': 'mutating',
  'create-project': 'mutating',
  'delete-custom-recipe': 'mutating',
  'get-creative-brief-example': 'read-only',
  'get-manifest': 'read-only',
  'get-project-analytics': 'read-only',
  'get-project-photo-measurements': 'read-only',
  'get-prompt': 'read-only',
  'get-status': 'read-only',
  'get-task-pack-command': 'read-only',
  'import-recipe-json': 'mutating',
  'list-editor-commands': 'read-only',
  'list-projects': 'read-only',
  'list-recipes': 'read-only',
  'list-task-packs': 'read-only',
  'open-image-data-url': 'mutating',
  'plan-creative-brief': 'read-only',
  'preview-editor-command': 'read-only',
  'run-ai-treatment-artifact': 'mutating',
  'run-editor-command': 'mutating',
  'run-openai-mock-edit': 'mutating',
  'run-project-batch': 'mutating',
  'run-recipe-by-id': 'mutating',
  'run-recipe-json': 'mutating',
  'run-recipe-json-variants': 'mutating',
  'run-recipe-variants-by-id': 'mutating',
  'run-task-pack-by-id': 'mutating',
  'update-project-metadata': 'mutating',
  'validate-recipe': 'read-only',
});

function objectSchema(
  properties: Readonly<Record<string, McpJsonSchemaNodeV1>>,
  required: readonly string[] = [],
  description?: string,
): McpJsonSchemaObjectV1 {
  return {
    additionalProperties: false,
    ...(description === undefined ? {} : { description }),
    properties,
    ...(required.length === 0 ? {} : { required }),
    type: 'object',
  };
}

const EMPTY_SCHEMA: McpJsonSchemaObjectV1 = objectSchema({}, [], 'This command takes no payload.');

const VARIABLES_SCHEMA: McpJsonSchemaObjectV1 = {
  additionalProperties: true,
  description: 'Recipe variables. Every value must be a string, number, or boolean.',
  properties: {},
  type: 'object',
};

const BLANK_DOCUMENT_SCHEMA: McpJsonSchemaObjectV1 = objectSchema(
  {
    dpi: { description: 'Optional dots per inch.', type: 'number' },
    height: { description: 'Document height in pixels.', type: 'integer' },
    name: { description: 'Optional document name.', type: 'string' },
    width: { description: 'Document width in pixels.', type: 'integer' },
  },
  ['height', 'width'],
);

const IMAGE_DATA_URL_SCHEMA: McpJsonSchemaObjectV1 = objectSchema(
  {
    dataUrl: { description: 'A PNG, JPEG, or WebP data URL.', type: 'string' },
    mode: { description: 'Either “open” for a new document or “place” for a layer.', type: 'string' },
    name: { description: 'Optional layer or document name.', type: 'string' },
  },
  ['dataUrl'],
);

const VARIANT_JOBS_SCHEMA: McpJsonSchemaArrayV1 = {
  description: 'One entry per variant run.',
  items: objectSchema({ name: { type: 'string' }, variables: VARIABLES_SCHEMA }, ['variables']),
  type: 'array',
};

const CREATIVE_BRIEF_SCHEMA: McpJsonSchemaObjectV1 = objectSchema(
  {
    accent: { type: 'string' },
    brand: { type: 'string' },
    campaign: { type: 'string' },
    client: { type: 'string' },
    deliverables: { items: { additionalProperties: true, properties: {}, type: 'object' }, type: 'array' },
    description: { type: 'string' },
    headline: { type: 'string' },
    headlines: { items: { type: 'string' }, type: 'array' },
    outputDir: { type: 'string' },
    proofLabel: { type: 'string' },
    thumbnailTitle: { type: 'string' },
    title: { description: 'The only required brief field.', type: 'string' },
  },
  ['title'],
);

const OPENAI_EDIT_SCHEMA: McpJsonSchemaObjectV1 = objectSchema(
  {
    document: BLANK_DOCUMENT_SCHEMA,
    includeImageContext: { type: 'boolean' },
    instruction: { description: 'The edit instruction to plan against.', type: 'string' },
    maxRounds: { type: 'integer' },
    model: { type: 'string' },
    sourceImage: IMAGE_DATA_URL_SCHEMA,
  },
  ['instruction'],
);

/**
 * Payload schemas, keyed on the closed binding union. A new binding is a
 * compile error here before it can reach a client as an untyped tool.
 *
 * Every schema describes the **object** form of the payload. The parsers also
 * accept a bare string for id-shaped payloads, but advertising both would need a
 * `oneOf`, which real MCP clients handle badly; the object form always works.
 */
const PAYLOAD_SCHEMAS: Readonly<Record<AutomationCommandPayloadBinding, McpJsonSchemaObjectV1>> = Object.freeze({
  'project-management': EMPTY_SCHEMA,
  'local-method': objectSchema({
    methodJson: { type: 'string' }, parameters: { type: 'object', properties: {}, additionalProperties: true, description: 'Bounded scalar parameters declared by the method.' },
    source: objectSchema({ width: { type: 'integer' }, height: { type: 'integer' }, rgbaBase64: { type: 'string' }, identity: { type: 'string' }, revision: { type: 'string' }, decoder: { type: 'string' }, orientation: { type: 'integer' }, profile: { type: 'string' } }, ['width', 'height', 'rgbaBase64', 'identity', 'revision', 'decoder', 'orientation', 'profile']),
  }, ['methodJson', 'source']),
  'layer-program-compile': objectSchema({
    roleProgramJson: { type: 'string', description: 'Serialized layer-program-role-template-v1 JSON. Mutually exclusive with methodJson.' },
    methodJson: { type: 'string', description: 'Serialized general-image-method-v6 JSON. Mutually exclusive with roleProgramJson.' },
    parameters: { type: 'object', properties: {}, additionalProperties: true, description: 'Bounded scalar parameter overrides.' },
    tier: { type: 'string', description: 'Runtime tier: browser-only or paired-worker.' },
    source: objectSchema({ width: { type: 'integer' }, height: { type: 'integer' }, rgbaBase64: { type: 'string' }, identity: { type: 'string' }, revision: { type: 'string' }, decoder: { type: 'string' }, orientation: { type: 'integer' }, profile: { type: 'string' } }, ['width', 'height', 'rgbaBase64', 'identity', 'revision', 'decoder', 'orientation', 'profile']),
  }, ['source']),
  'layer-program-run': objectSchema({
    roleProgramJson: { type: 'string', description: 'Serialized layer-program-role-template-v1 JSON. Mutually exclusive with methodJson.' },
    methodJson: { type: 'string', description: 'Serialized general-image-method-v6 JSON. Mutually exclusive with roleProgramJson.' },
    parameters: { type: 'object', properties: {}, additionalProperties: true, description: 'Bounded scalar parameter overrides.' },
    tier: { type: 'string', description: 'Runtime tier: browser-only or paired-worker.' },
    target: { type: 'string', description: 'Render target: preview or native-keep.' },
    source: objectSchema({ width: { type: 'integer' }, height: { type: 'integer' }, rgbaBase64: { type: 'string' }, identity: { type: 'string' }, revision: { type: 'string' }, decoder: { type: 'string' }, orientation: { type: 'integer' }, profile: { type: 'string' } }, ['width', 'height', 'rgbaBase64', 'identity', 'revision', 'decoder', 'orientation', 'profile']),
  }, ['source']),
  'tone-policy': objectSchema({
    allowed: { type: 'object', properties: {}, additionalProperties: true },
    caps: { type: 'object', properties: {}, additionalProperties: true },
    target: { type: 'object', properties: {}, additionalProperties: true },
    holdIfUncertain: { type: 'boolean' },
  }, ['allowed', 'caps', 'target', 'holdIfUncertain']),
  'ai-treatment-artifact': objectSchema(
    { artifact: { additionalProperties: true, description: 'A reviewed AI treatment plan artifact.', properties: {}, type: 'object' } },
    ['artifact'],
  ),
  'blank-document': BLANK_DOCUMENT_SCHEMA,
  'create-and-run-recipe-json': objectSchema(
    { document: BLANK_DOCUMENT_SCHEMA, json: { description: 'Recipe JSON, as a string.', type: 'string' }, variables: VARIABLES_SCHEMA },
    ['document', 'json'],
  ),
  'create-and-run-recipe-json-variants': objectSchema(
    { document: BLANK_DOCUMENT_SCHEMA, jobs: VARIANT_JOBS_SCHEMA, json: { description: 'Recipe JSON, as a string.', type: 'string' } },
    ['document', 'jobs', 'json'],
  ),
  'creative-brief': CREATIVE_BRIEF_SCHEMA,
  'editor-command-list': objectSchema({
    group: { description: 'Restrict results to one menu group.', type: 'string' },
    includeDisabled: { type: 'boolean' },
    limit: { type: 'integer' },
    query: { description: 'Free-text filter over command titles.', type: 'string' },
  }),
  'editor-command-preview': objectSchema({ id: { description: 'A pinned editor command id.', type: 'string' } }, ['id']),
  'editor-command-run': objectSchema(
    {
      allowUi: { description: 'Permit a command that opens a dialog.', type: 'boolean' },
      confirmed: { description: 'Operator confirmation for a gated command; the browser still decides.', type: 'boolean' },
      id: { description: 'A pinned editor command id.', type: 'string' },
    },
    ['id'],
  ),
  'image-data-url': IMAGE_DATA_URL_SCHEMA,
  // Unreachable on this transport: window-API-only rows are never emitted as
  // tools. The entry exists so the closed union stays covered.
  'not-parseable': EMPTY_SCHEMA,
  none: EMPTY_SCHEMA,
  'openai-edit': OPENAI_EDIT_SCHEMA,
  'project-batch': objectSchema(
    {
      idempotencyKey: { type: 'string' },
      projectId: { type: 'string' },
      recipe: { description: 'Recipe id or recipe JSON.', type: 'string' },
      variables: VARIABLES_SCHEMA,
    },
    ['projectId', 'recipe'],
  ),
  'project-id': objectSchema({ projectId: { description: 'A Library project id.', type: 'string' } }, ['projectId']),
  'project-metadata-patch': objectSchema(
    {
      colorTag: { description: 'One of the eight color tags; omit to leave unchanged.', type: 'string' },
      notes: { type: 'string' },
      projectId: { type: 'string' },
    },
    ['projectId'],
  ),
  'project-name': objectSchema({ name: { description: 'A new Library project name.', type: 'string' } }, ['name']),
  'recipe-id': objectSchema({ id: { description: 'A custom recipe id.', type: 'string' } }, ['id']),
  'recipe-id-jobs': objectSchema({ id: { type: 'string' }, jobs: VARIANT_JOBS_SCHEMA }, ['id', 'jobs']),
  'recipe-id-variables': objectSchema({ id: { type: 'string' }, variables: VARIABLES_SCHEMA }, ['id']),
  'recipe-json': objectSchema({ json: { description: 'Recipe JSON, as a string.', type: 'string' } }, ['json']),
  'recipe-json-jobs': objectSchema({ jobs: VARIANT_JOBS_SCHEMA, json: { description: 'Recipe JSON, as a string.', type: 'string' } }, ['jobs', 'json']),
  'recipe-json-variables': objectSchema(
    { json: { description: 'Recipe JSON, as a string.', type: 'string' }, variables: VARIABLES_SCHEMA },
    ['json'],
  ),
  'task-pack-id': objectSchema({ id: { description: 'A designer-loop task pack id.', type: 'string' } }, ['id']),
});

/**
 * The payload bindings the schema table covers, for the guard test. The union
 * is compile-time only, so the test asserts the runtime key set instead.
 */
export function mcpPayloadSchemaBindingsV1(): readonly string[] {
  return Object.freeze(Object.keys(PAYLOAD_SCHEMAS).sort());
}

/** The schema a payload binding advertises. Fail-closed: unknown has none. */
export function mcpPayloadSchemaV1(binding: string): McpJsonSchemaObjectV1 | undefined {
  return Object.prototype.hasOwnProperty.call(PAYLOAD_SCHEMAS, binding)
    ? PAYLOAD_SCHEMAS[binding as AutomationCommandPayloadBinding]
    : undefined;
}

const REQUEST_ID_SCHEMA: McpJsonSchemaObjectV1 = objectSchema(
  { requestId: { description: 'The opaque id returned when the command was submitted.', type: 'string' } },
  ['requestId'],
);

function effectClass(descriptor: AutomationCommandDescriptorShape): McpToolEffectClass {
  if (descriptor.sideEffect) return descriptor.sideEffect === 'none' ? 'read-only' : 'mutating';
  const command = descriptor.command ?? '';
  // Fail closed: anything the closed table does not classify is mutating.
  return Object.prototype.hasOwnProperty.call(COMMAND_EFFECTS, command)
    ? COMMAND_EFFECTS[command as LegacyEffectCommand]
    : 'mutating';
}

function commandDescription(descriptor: AutomationCommandDescriptorShape): string {
  const effect = effectClass(descriptor);
  const signature = descriptor.browserMethod === null ? '' : ' Browser API: ' + descriptor.browserMethod + '.';
  const posture = effect === 'read-only'
    ? 'Reads automation state and returns it; it changes no document, recipe, or project.'
    : 'Changes editor, recipe, or Library state once an operator runs it.';
  return APP_NAME + ' automation command “' + (descriptor.command ?? '') + '”. '
    + posture
    + ' Submitting it parks it for human review in the visible Agent Command inbox; it does not run.'
    + signature;
}

function annotationsFor(effect: McpToolEffectClass): McpToolAnnotationsV1 {
  return effect === 'read-only' ? READ_ONLY_ANNOTATIONS : MUTATING_ANNOTATIONS;
}

/** Widened view for runtime iteration; the literal tuple rejects `includes` probes. */
const MANIFEST_ENTRIES: readonly AutomationCommandDescriptorShape[] = AUTOMATION_COMMAND_MANIFEST;

/** True only for a name a strict MCP client will accept. Type first, then regex. */
export function isMcpToolNameV1(value: unknown): value is string {
  // A regex coerces its argument; a coerced match is a silent guess about a
  // value whose type was never established.
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > MCP_TOOL_NAME_MAX_CHARS) return false;
  return MCP_TOOL_NAME_PATTERN.test(value);
}

function commandTools(): McpToolV1[] {
  const tools: McpToolV1[] = [];

  for (const descriptor of MANIFEST_ENTRIES) {
    if (!descriptor.transports.includes('visible-fallback') || descriptor.command === null) continue;
    // Fail closed at generation. A manifest row whose name is outside the MCP
    // charset would make `tools/list` unparseable to a strict client — a total
    // loss of the surface, not a per-tool failure — so the generator refuses
    // rather than emitting it. This throws in the writer and in
    // `automation:artifacts:check`, where a human sees it.
    if (!isMcpToolNameV1(descriptor.command)) {
      throw new Error('Automation command "' + descriptor.command + '" is not a valid MCP tool name.');
    }

    tools.push({
      annotations: annotationsFor(effectClass(descriptor)),
      command: descriptor.command,
      description: commandDescription(descriptor),
      inputSchema: isProjectManagementCommand(descriptor.command)
        ? PROJECT_MANAGEMENT_SCHEMAS[descriptor.command] as unknown as McpJsonSchemaObjectV1
        : PAYLOAD_SCHEMAS[descriptor.payload],
      name: descriptor.command,
    });
  }

  return tools;
}

function transportTools(): McpToolV1[] {
  return [
    {
      annotations: READ_ONLY_ANNOTATIONS,
      command: null,
      description: 'Poll one previously submitted command for its terminal state. It runs nothing and returns the '
        + 'result text only after an operator ran the command in the browser tab.',
      inputSchema: REQUEST_ID_SCHEMA,
      name: MCP_REQUEST_STATUS_TOOL_NAME,
    },
    {
      annotations: Object.freeze({
        // Cancel only ever removes not-yet-run work, so it can waste an external
        // agent's time and never an operator's pixels.
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
        readOnlyHint: false,
      }),
      command: null,
      description: 'Withdraw a submitted command that an operator has not run yet. A command that already ran, was '
        + 'dismissed, or expired cannot be withdrawn.',
      inputSchema: REQUEST_ID_SCHEMA,
      name: MCP_REQUEST_CANCEL_TOOL_NAME,
    },
  ];
}

/** Manifest rows this transport cannot carry, enumerated for the instructions text. */
export function mcpOmittedCommandRowsV1(): readonly McpOmittedCommandRowV1[] {
  const rows: McpOmittedCommandRowV1[] = [];

  for (const descriptor of MANIFEST_ENTRIES) {
    if (descriptor.transports.includes('visible-fallback')) continue;
    if (descriptor.dispatch !== 'window-api-only' && descriptor.dispatch !== 'removed-provider') continue;

    rows.push(Object.freeze({
      label: descriptor.browserMethod ?? descriptor.command ?? '',
      reason: descriptor.dispatch,
    }));
  }

  return Object.freeze(rows);
}

/** Discloses the human-in-the-tab model, the omitted rows, and where tier truth lives. */
export function mcpInstructionsTextV1(): string {
  const omitted = mcpOmittedCommandRowsV1();
  const windowApiOnly = omitted.filter((row) => row.reason === 'window-api-only').map((row) => row.label);
  const removedProvider = omitted.filter((row) => row.reason === 'removed-provider').map((row) => row.label);

  return [
    `${APP_NAME} is a browser photo editor. This endpoint is a relay, not an executor.`,
    '',
    'Calling a command tool does not run it. The command is parked in a bounded queue and appears in the visible '
      + 'Agent Command inbox of the AI & Automation panel, labeled as external. A person loads and runs it there, '
      + 'through the same preview, confirmation, allowlist, and policy gates a hand-pasted command passes. There is no '
      + 'auto-run, not even for read-only commands.',
    '',
    'Every call returns immediately with a request id. Poll it with ' + MCP_REQUEST_STATUS_TOOL_NAME + '; withdraw '
      + 'not-yet-run work with ' + MCP_REQUEST_CANCEL_TOOL_NAME + '. Arrival is poll-only and the browser polls only '
      + 'while the AI & Automation panel is open, so a command submitted to an unattended tab expires unseen. Treat '
      + '“expired” as “nobody was looking”, not as a failure to retry blindly.',
    '',
    'Omitted commands. ' + countNoun(windowApiOnly.length, 'automation method')
      + (windowApiOnly.length === 1 ? ' is' : ' are') + ' reachable only from the '
      + 'in-page browser API and cannot ride this transport (' + windowApiOnly.join(', ') + '); '
      + countNoun(removedProvider.length, 'retired provider command')
      + (removedProvider.length === 1 ? ' remains' : ' remain') + ' parseable only so callers get a stable '
      + 'removal error (' + removedProvider.join(', ') + '). Omission is transport truth, not policy.',
    '',
    'Tool annotations describe whether a command reads or changes state. They are not permissions. Which editor '
      + 'commands an agent may reach, and which are destructive or manual-only, is decided in the browser by the '
      + 'capability catalog, the parity decisions, and the execution gates — see docs/CAPABILITY_MATRIX.md. A refusal '
      + 'from those gates is the authoritative answer.',
  ].join('\n');
}

function deepFreezeSchema(node: McpJsonSchemaNodeV1): McpJsonSchemaNodeV1 {
  if (node.type === 'array') {
    deepFreezeSchema(node.items);
  } else if (node.type === 'object') {
    for (const value of Object.values(node.properties)) deepFreezeSchema(value);
    Object.freeze(node.properties);
    if (node.required) Object.freeze(node.required);
  }

  return Object.freeze(node);
}

/** Deterministic and frozen: two calls produce structurally identical output. */
export function mcpToolCatalogV1(): readonly McpToolV1[] {
  const tools = [...commandTools(), ...transportTools()];

  for (const tool of tools) {
    // The transport rows are literals here, but they go through the same gate:
    // the invariant is "no catalog this function returns can advertise a name a
    // strict client rejects", not "the manifest rows were checked".
    if (!isMcpToolNameV1(tool.name)) {
      throw new Error('MCP tool "' + tool.name + '" is not a valid MCP tool name.');
    }
    deepFreezeSchema(tool.inputSchema);
    Object.freeze(tool.annotations);
    Object.freeze(tool);
  }

  return Object.freeze(tools);
}

export function mcpToolCatalogPayloadV1(generatedAt?: string): McpToolCatalogPayloadV1 {
  return Object.freeze({
    generatedAt: generatedAt ?? new Date().toISOString(),
    instructions: mcpInstructionsTextV1(),
    omittedCommands: mcpOmittedCommandRowsV1(),
    protocolVersion: MCP_PROTOCOL_VERSION,
    serverName: MCP_SERVER_NAME,
    serverVersion: MCP_SERVER_VERSION,
    tools: mcpToolCatalogV1(),
  });
}

/**
 * Fail-closed name lookup for `tools/call`: an unknown name has no tool, and a
 * transport tool never resolves to a manifest command.
 */
export function mcpToolByName(name: string): McpToolV1 | undefined {
  if (typeof name !== 'string') return undefined;

  return mcpToolCatalogV1().find((tool) => tool.name === name);
}
