import type { LibraryProject } from '@/lib/library/types';

export type AskSetScopeChoice = 'tabs' | 'project' | 'selection';
export type { AskActiveScope } from '@/ui/automation/agentRun/creative/partner/scope/askSetScope';

export interface AskScopeInput {
  /** Whether a photo is open in the photo editor. */
  readonly hasOpenPhoto: boolean;
  /** Whether the hub (Projects / Start) is showing instead of the photo editor. */
  readonly hubOpen?: boolean;
  /** Explicit project Ask scope id while in a project. */
  readonly projectScopeId?: string | null;
  /** Remembered hub project id (stale while editing a single photo). */
  readonly hubProjectId?: string | null;
  /** Last scope used in a project; never carried over to an open photo. */
  readonly lastProjectScope?: AskSetScopeChoice | null;
}

export interface LiveSetProjectInput {
  readonly hubOpen: boolean;
  readonly hasOpenPhoto: boolean;
  readonly explicitProjectScopeId: string | null;
  readonly linkedProjectId: string | null;
  readonly hubProjectId: string | null;
  readonly startedInProjectScope: boolean;
}

export function initialAskSetScope(project: LibraryProject | undefined, selectedIds: readonly string[], sourceRefId?: string): AskSetScopeChoice {
  if (!project) return 'tabs';
  const selected = new Set(selectedIds);
  return project.documents.some(ref => ref.id !== sourceRefId && selected.has(ref.id)) ? 'selection' : 'project';
}

// `resolveAskScope` and `resolveLiveSetProjectId` have no reader in the app: the set's scope is decided by
// `scope/askSetScope` (its `as-shipped` rules are these, cell for cell). They stay until their test moves there.

/**
 * Resolves Ask's active scope: an open photo in the photo editor always yields `photo`,
 * whatever was last asked in a project or remains remembered in the hub.
 */
export function resolveAskScope(input: AskScopeInput): 'photo' | AskSetScopeChoice {
  if (input.hasOpenPhoto && !input.hubOpen) return 'photo';
  if (input.projectScopeId || input.hubProjectId) return input.lastProjectScope ?? 'project';
  return 'photo';
}

/**
 * Resolves the project that owns a live set review. Showing an open photo in the editor
 * (`hasOpenPhoto && !hubOpen`) ends any review started in project scope and never falls
 * back to a stale `hubProjectId` from an earlier project visit.
 */
export function resolveLiveSetProjectId(input: LiveSetProjectInput): string | null {
  if (input.hasOpenPhoto && !input.hubOpen) {
    if (input.startedInProjectScope) return null;
    return input.explicitProjectScopeId ?? input.linkedProjectId;
  }
  return input.explicitProjectScopeId ?? input.linkedProjectId ?? input.hubProjectId;
}
