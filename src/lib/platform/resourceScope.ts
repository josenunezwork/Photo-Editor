/** Stable wire identities: changing an unscoped name splits old and new tabs. */
export const PROCESS_RESOURCE_NAMES = {
  tileIntegrity: 'gimpshop-library-tile-integrity-v1',
  creativeContext: 'gimpshop-creative-context-v1',
  libraryChanges: 'gimpshop-library-v1',
  automationJobs: 'gimpshop-automation-jobs-v1',
  automationExecution: 'gimpshop-automation-execution',
  agentTasteLedger: 'gimpshop-agent-taste-ledger',
  recoverySessionOwner: 'gimpshop-recovery-session-owner-v1',
  projectPhotoOpen: 'gimpshop-project-photo-open-v1',
  projectPhotoWrite: 'gimpshop-project-photo-write-v1',
  methodKeepItem: 'gimpshop-method-keep-item-v1',
  recentFiles: 'gimpshop-recent-files-v1',
  replacedFiles: 'gimpshop-replaced-files-v1',
  openWindow: 'gimpshop-open-window-v1',
  workspaceErase: 'gimpshop-workspace-erase-v1',
  redoPhotos: 'gimpshop-redo-photos-v1',
  askSetJob: 'gimpshop-ask-set-job-v1',
} as const;

type ProcessResourceName = typeof PROCESS_RESOURCE_NAMES[keyof typeof PROCESS_RESOURCE_NAMES];

// Keep explicit configuration through module-cache resets. The property belongs
// to this realm's global object; Symbol.for does not share its value with peers.
const scopeKey = Symbol.for('gimpshop-process-resource-scope-v1');
const scopeHost = globalThis as typeof globalThis & { [scopeKey]?: string };

/**
 * Configure one realm before opening channels or acquiring locks. Peers using
 * the same storage must use the same scope. Do not switch a live instance's
 * scope: existing channels and in-flight locks keep their acquired identities.
 * Returns the previous scope so an isolated caller can restore its configuration.
 */
export function setResourceScope(scope: string): string {
  const previous = scopeHost[scopeKey] ?? '';
  scopeHost[scopeKey] = scope;
  return previous;
}

/** Resolve at acquisition time; registered bases contain no namespace separator. */
export function scopedResourceName(base: ProcessResourceName): string {
  const scope = scopeHost[scopeKey] ?? '';
  return scope === '' ? base : `${base}:${scope}`;
}
