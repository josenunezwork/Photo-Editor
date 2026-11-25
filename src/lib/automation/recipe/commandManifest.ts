/**
 * Single source of truth for the automation command surface.
 *
 * Before this table the surface was hand-maintained in six places that had to
 * be edited together: the `GimpshopAutomationApi` interface, the two exported
 * transport string arrays, the agent capability registry, the runtime dispatch
 * chain, and the command parser's per-command switch. Everything except the
 * prose-bearing capability registry is now derived from `AUTOMATION_COMMAND_MANIFEST`:
 *
 * - `AUTOMATION_BROWSER_API_METHODS` (bridge.ts) = entries carrying `window-api`.
 * - `AUTOMATION_EVENT_COMMANDS`      (bridge.ts) = entries carrying `dom-event`.
 * - `parseAutomationCommand`         (commands.ts) switches on `payload`.
 * - `AutomationBridge` handleCommand switches on `dispatch`.
 * - `AUTOMATION_AGENT_CAPABILITIES`  (recipes.ts) is typed against the derived
 *   unions and checked for set identity by `validateAutomationManifest`.
 *
 * The table is intentionally verbose and closed: every field is a literal from a
 * closed enum, so adding a command is a compile error until every derived
 * surface is satisfied. Do not "simplify" the enums away — the closed posture is
 * the contract.
 */

/** Transports that can reach a command. An empty list means "parseable but unreachable". */
export type AutomationCommandTransport = 'window-api' | 'dom-event' | 'visible-fallback';

/**
 * Binds a command to the payload parser branch in `commands.ts`. Commands that
 * share a payload shape share a tag; `parseAutomationCommand` narrows the
 * descriptor on this tag so each branch sees only its own command names.
 */
export type AutomationCommandPayloadBinding =
  | 'not-parseable'
  | 'none'
  | 'task-pack-id'
  | 'editor-command-list'
  | 'editor-command-preview'
  | 'editor-command-run'
  | 'local-method'
  | 'layer-program-compile'
  | 'layer-program-run'
  | 'tone-policy'
  | 'blank-document'
  | 'image-data-url'
  | 'creative-brief'
  | 'openai-edit'
  | 'create-and-run-recipe-json'
  | 'create-and-run-recipe-json-variants'
  | 'recipe-id'
  | 'recipe-id-variables'
  | 'recipe-json-variables'
  | 'ai-treatment-artifact'
  | 'recipe-id-jobs'
  | 'recipe-json-jobs'
  | 'project-batch'
  | 'recipe-json'
  | 'project-name'
  | 'project-id'
  | 'project-metadata-patch'
  | 'project-management';

/**
 * How `AutomationBridge`'s DOM-event gateway routes a parsed command.
 *
 * - `runtime-session`: an editor mutation replayed through the shared runtime session.
 * - `bridge-handler`: a typed handler on the installed window API surface.
 * - `removed-provider`: parseable for stable errors only; the browser provider transport was removed.
 * - `window-api-only`: no DOM-event name at all, so the gateway never sees it.
 */
export type AutomationCommandDispatch =
  | 'runtime-session'
  | 'bridge-handler'
  | 'removed-provider'
  | 'window-api-only';

export interface AutomationCommandDescriptorShape {
  /** Explicit effect for commands with a separately generated capability entry. */
  readonly sideEffect?: 'none' | 'project-library';
  /** Window API method signature, or `null` when the command has no window API method. */
  readonly browserMethod: string | null;
  /** Canonical DOM-event / visible-fallback command name, or `null` for window-API-only methods. */
  readonly command: string | null;
  readonly dispatch: AutomationCommandDispatch;
  readonly payload: AutomationCommandPayloadBinding;
  readonly transports: readonly AutomationCommandTransport[];
}

const ALL_TRANSPORTS = ['window-api', 'dom-event', 'visible-fallback'] as const;

export const AUTOMATION_COMMAND_MANIFEST = [
  {
    browserMethod: 'listRecipes()',
    command: 'list-recipes',
    dispatch: 'bridge-handler',
    payload: 'none',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'getManifest()',
    command: 'get-manifest',
    dispatch: 'bridge-handler',
    payload: 'none',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'getPrompt()',
    command: 'get-prompt',
    dispatch: 'bridge-handler',
    payload: 'none',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'getStatus()',
    command: 'get-status',
    dispatch: 'bridge-handler',
    payload: 'none',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'listEditorCommands(request?)',
    command: 'list-editor-commands',
    dispatch: 'bridge-handler',
    payload: 'editor-command-list',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'previewEditorCommand(request)',
    command: 'preview-editor-command',
    dispatch: 'bridge-handler',
    payload: 'editor-command-preview',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'runEditorCommand(request)',
    command: 'run-editor-command',
    dispatch: 'runtime-session',
    payload: 'editor-command-run',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'runLocalMethod(request)',
    command: 'run-local-method',
    dispatch: 'bridge-handler',
    payload: 'local-method',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'compileLayerProgram(request)',
    command: 'compile-layer-program',
    dispatch: 'bridge-handler',
    payload: 'layer-program-compile',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'runLayerProgram(request)',
    command: 'run-layer-program',
    dispatch: 'bridge-handler',
    payload: 'layer-program-run',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'correctPhotoTone(policy)',
    command: 'correct-photo-tone',
    dispatch: 'runtime-session',
    payload: 'tone-policy',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'runOpenAiMockEdit(payload)',
    command: 'run-openai-mock-edit',
    dispatch: 'bridge-handler',
    payload: 'openai-edit',
    transports: ALL_TRANSPORTS,
  },
  {
    // Fixed-instruction smoke helpers: they take no operator payload, so there is
    // nothing for an Agent Command JSON body or DOM event to carry. Window API only.
    browserMethod: 'runOpenAiMockSmoke()',
    command: null,
    dispatch: 'window-api-only',
    payload: 'not-parseable',
    transports: ['window-api'],
  },
  {
    browserMethod: 'runOpenAiMockSourceImageSmoke()',
    command: null,
    dispatch: 'window-api-only',
    payload: 'not-parseable',
    transports: ['window-api'],
  },
  {
    browserMethod: 'getCreativeBriefExample()',
    command: 'get-creative-brief-example',
    dispatch: 'bridge-handler',
    payload: 'none',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'planCreativeBrief(briefOrJson)',
    command: 'plan-creative-brief',
    dispatch: 'bridge-handler',
    payload: 'creative-brief',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'listTaskPacks()',
    command: 'list-task-packs',
    dispatch: 'bridge-handler',
    payload: 'none',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'getTaskPackCommand(id)',
    command: 'get-task-pack-command',
    dispatch: 'bridge-handler',
    payload: 'task-pack-id',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'createBlankDocument(payload)',
    command: 'create-blank-document',
    dispatch: 'runtime-session',
    payload: 'blank-document',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'openImageDataUrl(payload)',
    command: 'open-image-data-url',
    dispatch: 'runtime-session',
    payload: 'image-data-url',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'createAndRunRecipeJson(payload)',
    command: 'create-and-run-recipe-json',
    dispatch: 'runtime-session',
    payload: 'create-and-run-recipe-json',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'createAndRunRecipeJsonVariants(payload)',
    command: 'create-and-run-recipe-json-variants',
    dispatch: 'runtime-session',
    payload: 'create-and-run-recipe-json-variants',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'validateRecipe(recipeOrJson)',
    command: 'validate-recipe',
    dispatch: 'bridge-handler',
    payload: 'recipe-json',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'importRecipeJson(json)',
    command: 'import-recipe-json',
    dispatch: 'bridge-handler',
    payload: 'recipe-json',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'deleteCustomRecipe(id)',
    command: 'delete-custom-recipe',
    dispatch: 'bridge-handler',
    payload: 'recipe-id',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'runRecipeById(id, variables?)',
    command: 'run-recipe-by-id',
    dispatch: 'runtime-session',
    payload: 'recipe-id-variables',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'runRecipeJson(json, variables?)',
    command: 'run-recipe-json',
    dispatch: 'runtime-session',
    payload: 'recipe-json-variables',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'runAiTreatmentArtifact(artifactJson)',
    command: 'run-ai-treatment-artifact',
    dispatch: 'runtime-session',
    payload: 'ai-treatment-artifact',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'runRecipeVariantsById(id, jobs)',
    command: 'run-recipe-variants-by-id',
    dispatch: 'runtime-session',
    payload: 'recipe-id-jobs',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'runRecipeJsonVariants(json, jobs)',
    command: 'run-recipe-json-variants',
    dispatch: 'runtime-session',
    payload: 'recipe-json-jobs',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'runProjectBatch(payload)',
    command: 'run-project-batch',
    dispatch: 'bridge-handler',
    payload: 'project-batch',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'runTaskPackById(id)',
    command: 'run-task-pack-by-id',
    dispatch: 'runtime-session',
    payload: 'task-pack-id',
    transports: ALL_TRANSPORTS,
  },
  // Durable local Library project group. Before the manifest existed these were
  // wired into the window API only (nothing in the manifest named them), so
  // they were unreachable over DOM events and the visible Agent Command inbox and
  // invisible to the capability registry. They are ordinary serializable
  // read/metadata operations over IndexedDB with no transient-user-activation
  // requirement, so they carry all three transports like their neighbours.
  {
    browserMethod: 'listProjects()',
    command: 'list-projects',
    dispatch: 'bridge-handler',
    payload: 'none',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'createProject(name)',
    command: 'create-project',
    dispatch: 'bridge-handler',
    payload: 'project-name',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'updateProjectMetadata(projectId, patch)',
    command: 'update-project-metadata',
    dispatch: 'bridge-handler',
    payload: 'project-metadata-patch',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'getProjectAnalytics(projectId)',
    command: 'get-project-analytics',
    dispatch: 'bridge-handler',
    payload: 'project-id',
    transports: ALL_TRANSPORTS,
  },
  {
    browserMethod: 'getProjectPhotoMeasurements(projectId)',
    command: 'get-project-photo-measurements',
    dispatch: 'bridge-handler',
    payload: 'project-id',
    transports: ALL_TRANSPORTS,
  },
  {
    // Window API only, declared explicitly rather than left implicit: the result
    // reports per-entry `FileSystemFileHandle` presence, which is only actionable
    // by a caller holding live user activation. An async DOM-event or Agent
    // Command inbox run cannot act on it, so it is not offered there.
    browserMethod: 'listRecentFiles()',
    command: null,
    dispatch: 'window-api-only',
    payload: 'not-parseable',
    transports: ['window-api'],
  },
  {
    // Window API only, declared explicitly rather than left implicit: re-granting
    // a `FileSystemFileHandle` requires transient user activation, which an async
    // DOM-event or Agent Command inbox run cannot supply. Exposing it on those
    // transports would fail unpredictably rather than fail closed.
    browserMethod: 'openProjectDocument(projectId, documentId)',
    command: null,
    dispatch: 'window-api-only',
    payload: 'not-parseable',
    transports: ['window-api'],
  },
  { browserMethod: 'listProjectDocuments(request)', command: 'list-project-documents', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'addPhotosToProject(request)', command: 'add-photos-to-project', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'renameDocuments(request)', command: 'rename-documents', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'saveDocumentVersion(request)', command: 'save-document-version', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'exportDocuments(request)', command: 'export-documents', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'deleteProject(request)', command: 'delete-project', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'setProjectBrief(request)', command: 'set-project-brief', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'queryProjectDocuments(request)', command: 'query-project-documents', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'setDocumentRating(request)', command: 'set-document-rating', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'setDocumentFlag(request)', command: 'set-document-flag', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'undoRenameDocuments(request)', command: 'undo-rename-documents', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'listVersions(request)', command: 'list-versions', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'restoreVersion(request)', command: 'restore-version', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'archiveProject(request)', command: 'archive-project', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'unarchiveProject(request)', command: 'unarchive-project', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'restoreProject(request)', command: 'restore-project', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'getProjectBrief(request)', command: 'get-project-brief', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'renameProject(request)', command: 'rename-project', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'runProjectSelection(request)', command: 'run-project-selection', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'getProjectBatchStatus(request)', command: 'get-project-batch-status', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS },
  { browserMethod: 'listProjectLooks(request)', command: 'list-project-looks', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS, sideEffect: 'none' },
  { browserMethod: 'getProjectLookResults(request)', command: 'get-project-look-results', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS, sideEffect: 'none' },
  { browserMethod: 'listProjectPhotoMeasurements(request)', command: 'list-project-photo-measurements', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS, sideEffect: 'none' },
  { browserMethod: 'runProjectLook(request)', command: 'run-project-look', dispatch: 'bridge-handler', payload: 'project-management', transports: ALL_TRANSPORTS, sideEffect: 'project-library' },
  // Retired browser provider commands. They stay parseable so callers keep
  // getting the stable "removed" error instead of a generic parse failure, but
  // they are on no transport and are absent from every derived list.
  {
    browserMethod: null,
    command: 'get-openai-edit-status',
    dispatch: 'removed-provider',
    payload: 'none',
    transports: [],
  },
  {
    browserMethod: null,
    command: 'run-openai-edit',
    dispatch: 'removed-provider',
    payload: 'openai-edit',
    transports: [],
  },
] as const satisfies readonly AutomationCommandDescriptorShape[];

export type AutomationCommandDescriptor = (typeof AUTOMATION_COMMAND_MANIFEST)[number];

/** `[T] extends [U]` keeps the check non-distributive over the transport literal. */
type HasTransport<D, T extends AutomationCommandTransport> =
  D extends { readonly transports: readonly (infer U)[] } ? ([T] extends [U] ? D : never) : never;

/** Every window API method signature declared by the manifest. */
export type AutomationBrowserApiMethod = NonNullable<HasTransport<AutomationCommandDescriptor, 'window-api'>['browserMethod']>;

/** Every DOM-event / visible-fallback command name declared by the manifest. */
export type AutomationEventCommand = NonNullable<HasTransport<AutomationCommandDescriptor, 'dom-event'>['command']>;

/** Every parseable command name, including the retired provider commands. */
export type AutomationCommandName = NonNullable<AutomationCommandDescriptor['command']>;

/** Commands the DOM-event gateway routes to a typed handler on the window API. */
export type AutomationBridgeHandlerCommand =
  NonNullable<Extract<AutomationCommandDescriptor, { dispatch: 'bridge-handler' }>['command']>;

/** Widened view for runtime iteration; the literal tuple rejects `includes` probes. */
const MANIFEST_ENTRIES: readonly AutomationCommandDescriptorShape[] = AUTOMATION_COMMAND_MANIFEST;

function manifestMethods(transport: AutomationCommandTransport): AutomationBrowserApiMethod[] {
  const methods: AutomationBrowserApiMethod[] = [];

  for (const descriptor of MANIFEST_ENTRIES) {
    if (!descriptor.transports.includes(transport) || descriptor.browserMethod === null) {
      continue;
    }

    methods.push(descriptor.browserMethod as AutomationBrowserApiMethod);
  }

  return methods;
}

function manifestCommands(transport: AutomationCommandTransport): AutomationEventCommand[] {
  const commands: AutomationEventCommand[] = [];

  for (const descriptor of MANIFEST_ENTRIES) {
    if (!descriptor.transports.includes(transport) || descriptor.command === null) {
      continue;
    }

    commands.push(descriptor.command as AutomationEventCommand);
  }

  return commands;
}

/** Window API method signatures, in manifest order. Re-exported by `bridge.ts`. */
export const AUTOMATION_MANIFEST_BROWSER_API_METHODS: readonly AutomationBrowserApiMethod[] = manifestMethods('window-api');

/** DOM `CustomEvent` command names, in manifest order. Re-exported by `bridge.ts`. */
export const AUTOMATION_MANIFEST_EVENT_COMMANDS: readonly AutomationEventCommand[] = manifestCommands('dom-event');

/** Command names the visible Agent Command inbox must accept, in manifest order. */
export const AUTOMATION_MANIFEST_VISIBLE_FALLBACK_COMMANDS: readonly AutomationEventCommand[] = manifestCommands('visible-fallback');

const DESCRIPTORS_BY_COMMAND = new Map<string, AutomationCommandDescriptor>(
  AUTOMATION_COMMAND_MANIFEST
    .filter((descriptor): descriptor is Extract<AutomationCommandDescriptor, { command: string }> => descriptor.command !== null)
    .map((descriptor) => [descriptor.command, descriptor]),
);

/** Fail-closed lookup: an unknown command name has no descriptor and no transport. */
export function automationCommandDescriptor(command: string): AutomationCommandDescriptor | undefined {
  return DESCRIPTORS_BY_COMMAND.get(command);
}

/** Bare window API property name for a declared method signature (`listRecipes()` -> `listRecipes`). */
export function automationBrowserApiMethodName(method: string): string {
  const parenthesis = method.indexOf('(');

  return parenthesis === -1 ? method : method.slice(0, parenthesis);
}

/** Declared window API property names, in manifest order. */
export const AUTOMATION_MANIFEST_BROWSER_API_METHOD_NAMES: readonly string[] =
  AUTOMATION_MANIFEST_BROWSER_API_METHODS.map(automationBrowserApiMethodName);
