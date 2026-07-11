export type EditorCommandSideEffect = 'destructive' | 'external' | 'read' | 'reversible-edit' | 'view';

export interface EditorCommandAutomationMeta {
  id: string;
  requiresConfirmation: boolean;
  requiresInput: boolean;
  sideEffect: EditorCommandSideEffect;
}

export interface EditorCommandSource {
  automation?: EditorCommandAutomationMeta;
  disabledReason?: string;
  enabled: boolean;
  group: string;
  id: string;
  keywords?: string;
  run: () => unknown | Promise<unknown>;
  shortcut?: string;
  title: string;
}

export interface AutomationEditorCommand {
  disabledReason?: string;
  enabled: boolean;
  group: string;
  id: string;
  keywords?: string;
  requiresConfirmation: boolean;
  requiresInput: boolean;
  shortcut?: string;
  sideEffect: EditorCommandSideEffect;
  title: string;
}

export interface AutomationEditorCommandListRequest {
  group?: string;
  includeDisabled?: boolean;
  limit?: number;
  query?: string;
}

export interface AutomationEditorCommandCatalog {
  commands: AutomationEditorCommand[];
  groups: string[];
  returned: number;
  total: number;
}

export interface AutomationEditorCommandRequest {
  id: string;
}

export interface AutomationEditorCommandRunRequest extends AutomationEditorCommandRequest {
  allowUi?: boolean;
  confirmed?: boolean;
}

export interface PreparedEditorCommandExecution {
  command: EditorCommandSource | null;
  descriptor: AutomationEditorCommand | null;
  errors: string[];
}

export interface ExecutedEditorCommand {
  awaited: boolean;
  result: unknown;
}

export const AUTOMATION_EDITOR_COMMAND_LIST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    query: { type: 'string', description: 'Optional title, group, or keyword search.' },
    group: { type: 'string', description: 'Optional exact command group such as Layer, View, Tools, or Presets.' },
    includeDisabled: { type: 'boolean', default: true },
    limit: { type: 'integer', minimum: 1, maximum: 500, default: 60 },
  },
} as const;

export const AUTOMATION_EDITOR_COMMAND_PREVIEW_SCHEMA = {
  type: 'object',
  required: ['id'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', minLength: 1 },
  },
} as const;

export const AUTOMATION_EDITOR_COMMAND_RUN_SCHEMA = {
  type: 'object',
  required: ['id'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', minLength: 1 },
    allowUi: { type: 'boolean', default: false, description: 'Allow a command that opens a visible dialog for human completion.' },
    confirmed: { type: 'boolean', default: false, description: 'Required for destructive or external side effects.' },
  },
} as const;

function slug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'command';
}

function stableCommandTitle(title: string): string {
  const normalized = title.trim().replace(/^\u2713\s+/, '');

  if (/^Undo(?:\s.+)?$/.test(normalized)) {
    return 'Undo';
  }
  if (/^Redo(?:\s.+)?$/.test(normalized)) {
    return 'Redo';
  }
  if (/^(?:Show|Hide)\s+/.test(normalized)) {
    return normalized.replace(/^(?:Show|Hide)\s+/, 'Toggle ');
  }
  if (/^(?:Enable|Disable)\s+/.test(normalized)) {
    return normalized.replace(/^(?:Enable|Disable)\s+/, 'Toggle ');
  }
  if (/^(?:Lock|Unlock) Layer$/.test(normalized)) {
    return 'Toggle Layer Lock';
  }
  if (/^(?:Enable|Disable) Layer Mask$/.test(normalized)) {
    return 'Toggle Layer Mask';
  }
  if (/^(?:Exit )?Zen Mode$/.test(normalized)) {
    return 'Toggle Zen Mode';
  }
  if (/^Switch to (?:Dark|Light) Theme$/.test(normalized)) {
    return 'Toggle Theme';
  }
  return normalized;
}

function inferredSideEffect(group: string, title: string): EditorCommandSideEffect {
  const normalizedGroup = group.trim().toLowerCase();
  const normalizedTitle = title.trim().toLowerCase();

  if (/^(new guide|clear guides)/.test(normalizedTitle)) {
    return 'reversible-edit';
  }

  if (normalizedTitle.startsWith('copy') || normalizedTitle.includes('handoff')) {
    return 'external';
  }

  if (/\bclear (?:history|recent)\b/.test(normalizedTitle)) {
    return 'destructive';
  }

  if (/^(view|window|help|tools|tool options)$/.test(normalizedGroup)) {
    return 'view';
  }

  if (/^(copy|show|hide|fit|actual size|zoom)/.test(normalizedTitle) && !normalizedTitle.startsWith('copy')) {
    return 'view';
  }

  if (normalizedGroup === 'file' || /\b(download|save|export|open|place|paste)\b/.test(normalizedTitle)) {
    return 'external';
  }

  if (/\b(clear history|flatten|delete|merge down|rasterize|apply layer mask|crop|cut pixels)\b/.test(normalizedTitle)) {
    return 'destructive';
  }

  if (/\b(status|summary|inspect)\b/.test(normalizedTitle)) {
    return 'read';
  }

  return 'reversible-edit';
}

export function editorCommandAutomationMeta(
  group: string,
  title: string,
  options: { id?: string; requiresInput?: boolean; sideEffect?: EditorCommandSideEffect } = {},
): EditorCommandAutomationMeta {
  const sideEffect = options.sideEffect ?? inferredSideEffect(group, title);

  return {
    id: options.id?.trim() || 'editor.' + slug(group) + '.' + slug(stableCommandTitle(title)),
    requiresConfirmation: sideEffect === 'destructive' || sideEffect === 'external',
    requiresInput: options.requiresInput ?? false,
    sideEffect,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export async function executePreparedEditorCommand(prepared: PreparedEditorCommandExecution): Promise<ExecutedEditorCommand> {
  if (!prepared.command || !prepared.descriptor) {
    throw new Error(prepared.errors.join('\n') || 'Editor command cannot run.');
  }

  const pending = prepared.command.run();
  const awaited = isRecord(pending) && typeof pending.then === 'function';
  const result = await pending;

  const explicitNoOp = isRecord(result) && result.status === 'no-op';
  const unchangedDocument = isRecord(result)
    && result.sideEffect === 'document'
    && typeof result.documentRevisionBefore === 'number'
    && typeof result.documentRevisionAfter === 'number'
    && result.documentRevisionBefore === result.documentRevisionAfter;

  if (explicitNoOp || unchangedDocument) {
    throw new Error(isRecord(result) && typeof result.reason === 'string' && result.reason.trim().length > 0
      ? result.reason
      : prepared.descriptor.title + ' did not change the editor.');
  }

  return { awaited, result };
}

export function editorCommandDescriptor(source: EditorCommandSource): AutomationEditorCommand {
  const automation = source.automation ?? editorCommandAutomationMeta(source.group, source.title, {
    id: 'editor.' + source.id.split(':').map(slug).join('.'),
  });

  return {
    ...(source.disabledReason ? { disabledReason: source.disabledReason } : {}),
    enabled: source.enabled,
    group: source.group,
    id: automation.id,
    ...(source.keywords ? { keywords: source.keywords } : {}),
    requiresConfirmation: automation.requiresConfirmation,
    requiresInput: automation.requiresInput,
    ...(source.shortcut ? { shortcut: source.shortcut } : {}),
    sideEffect: automation.sideEffect,
    title: source.title,
  };
}

function matchesQuery(command: AutomationEditorCommand, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

  if (tokens.length === 0) {
    return true;
  }

  const haystack = [command.id, command.title, command.group, command.keywords ?? ''].join(' ').toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export function listAutomationEditorCommands(
  sources: readonly EditorCommandSource[],
  request: AutomationEditorCommandListRequest = {},
): AutomationEditorCommandCatalog {
  const descriptors = sources.map(editorCommandDescriptor);
  const group = request.group?.trim().toLowerCase() ?? '';
  const query = request.query ?? '';
  const includeDisabled = request.includeDisabled ?? true;
  const limit = Math.max(1, Math.min(500, Math.round(request.limit ?? 60)));
  const filtered = descriptors.filter((command) => (
    (includeDisabled || command.enabled)
    && (group.length === 0 || command.group.toLowerCase() === group)
    && matchesQuery(command, query)
  ));

  return {
    commands: filtered.slice(0, limit),
    groups: Array.from(new Set(descriptors.map((command) => command.group))).sort((a, b) => a.localeCompare(b)),
    returned: Math.min(filtered.length, limit),
    total: filtered.length,
  };
}

export function findAutomationEditorCommand(
  sources: readonly EditorCommandSource[],
  id: string,
): { descriptor: AutomationEditorCommand; source: EditorCommandSource } | null {
  const normalizedId = id.trim();

  for (const source of sources) {
    const descriptor = editorCommandDescriptor(source);

    if (descriptor.id === normalizedId) {
      return { descriptor, source };
    }
  }

  return null;
}

export function prepareEditorCommandExecution(
  sources: readonly EditorCommandSource[],
  request: AutomationEditorCommandRunRequest,
): PreparedEditorCommandExecution {
  const found = findAutomationEditorCommand(sources, request.id);

  if (!found) {
    return { command: null, descriptor: null, errors: ['Editor command "' + request.id + '" was not found. List commands before executing.'] };
  }

  const errors: string[] = [];

  if (!found.descriptor.enabled) {
    errors.push(found.descriptor.disabledReason ?? (found.descriptor.title + ' is unavailable in the current editor state.'));
  }
  if (found.descriptor.requiresInput && request.allowUi !== true) {
    errors.push(found.descriptor.title + ' opens a visible dialog. Set allowUi to true only when a human can complete it.');
  }
  if (found.descriptor.requiresConfirmation && request.confirmed !== true) {
    errors.push(found.descriptor.title + ' has a ' + found.descriptor.sideEffect + ' side effect. Preview it, then set confirmed to true.');
  }

  return {
    command: errors.length === 0 ? found.source : null,
    descriptor: found.descriptor,
    errors,
  };
}
