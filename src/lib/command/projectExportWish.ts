/** What a sentence on a project page asks to export. Only Ask reads it, so it loads with Ask and not with the menus. */
import type { PaletteCommand } from './commandPaletteCore';
import {
  EXPORT_TWIN, getProjectExportTwin, handOverProjectExportScope, isProjectPageActive, switchedProjectCommandTwinFor,
  type ProjectExportScope, type ProjectExportTwinPort,
} from './projectCommandTwins';

const CHANGED_SCOPE_RE = /\b(?:changed|edited|updated|modified|revised|touched|worked on|altered|retouched|new since|since (?:the )?last export|what(?:'s| is| has)? changed)\b/u;
const CHOSEN_SCOPE_RE = /\b(?:selected|selection|chosen|chose|picked|picks|flagged|checked|marked|highlighted|these|those)\b/u;

/** Reads which photos of the project the sentence asks to export: `changed`, `chosen`, or `all`. */
export function readProjectExportScope(sentence: string): ProjectExportScope {
  const plain = sentence.trim().toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' ');
  if (CHANGED_SCOPE_RE.test(plain)) return 'changed';
  if (CHOSEN_SCOPE_RE.test(plain)) return 'chosen';
  return 'all';
}

const NEGATION_RE = /^(?:(?:no|nope),?\s+)?(?:don'?t|do not|never|not|without)\b/u;
const NON_PHOTO_EXPORT_TARGET_RE = /\b(?:psd|photoshop|ora|openraster|svg|video|mp4|gif|film|movie|slide ?show|moving picture|before and after|recipe|automation|palette|preset|look|layers?|open (?:photos?|pictures?|images?|tabs?))\b/u;
const SAVE_PROJECT_ONLY_RE = /^save (?:(?:the|this|my|our) )?project(?: file| as)?$/u;
const EXPORT_OR_DOWNLOAD_LEAD_RE = /^(?:export(?:ing)?|download(?:ing)?)(?:\b|$)/u;
const SAVE_PHOTOS_LEAD_RE = /^(?:save|saving)\b(?=.*\b(?:photos?|pictures?|pics?|images?|shots?|ones?|them|these|those|picks?|flagged|selected|selection|chosen|changed|edited|updated|modified|revised|what(?:'s| is| has)? changed|everything|all|jpe?g|jpg|png|webp|avif|tiff?|bmp|pdf|desktop|computer|downloads?|folder|zip)\b)/u;

/** True when normalized words (conversational edges stripped) ask to export/download project photos, not a layered/video/save-project command. */
export function isProjectExportWish(spoken: string): boolean {
  const plain = spoken.trim().toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' ');
  if (!plain || NEGATION_RE.test(plain) || NON_PHOTO_EXPORT_TARGET_RE.test(plain) || SAVE_PROJECT_ONLY_RE.test(plain)) return false;
  return EXPORT_OR_DOWNLOAD_LEAD_RE.test(plain) || SAVE_PHOTOS_LEAD_RE.test(plain);
}

/** Plain button label naming the chosen project export scope. */
export function projectExportTwinTitle(scope: ProjectExportScope, port: ProjectExportTwinPort | null = getProjectExportTwin()): string {
  if (scope === 'changed') return port && port.changedCount > 0 ? `Export ${port.changedCount} Changed` : 'Export Changed Photos';
  if (scope === 'chosen') return port && port.selectedCount > 0 ? `Export ${port.selectedCount} Selected` : 'Export Selected Photos';
  return EXPORT_TWIN.projectTitle;
}

/** Builds the project export twin command for `words`, never writing files until the window's own Export button is pressed. */
export function buildProjectExportTwinCommand(
  base: PaletteCommand,
  words: string,
  port: ProjectExportTwinPort | null = getProjectExportTwin(),
): PaletteCommand {
  const scope = readProjectExportScope(words);
  return {
    ...base,
    id: EXPORT_TWIN.projectCommandId,
    title: projectExportTwinTitle(scope, port),
    group: 'File',
    enabled: true,
    disabledReason: undefined,
    alreadySatisfied: false,
    opensWindow: true,
    run: () => {
      handOverProjectExportScope(scope);
      const currentPort = port ?? getProjectExportTwin();
      currentPort?.openExport(scope);
    },
  };
}

/** Resolves the switched export twin from `commands` when a project page is active. */
export function resolveProjectExportTwin(
  commands: readonly PaletteCommand[],
  words: string,
  onProjectPage = isProjectPageActive(),
): PaletteCommand[] {
  if (!onProjectPage) return [];
  const base = commands.find(command => EXPORT_TWIN.editorCommandIds.includes(command.id));
  if (!base) return [];
  return [buildProjectExportTwinCommand(base, words)];
}

/** Redirects any matched editor command whose project twin is switched on; leaves unlisted and unswitched commands intact. */
export function switchCommandsToProjectTwins(
  matched: readonly PaletteCommand[],
  allCommands: readonly PaletteCommand[],
  words: string,
  onProjectPage = isProjectPageActive(),
): PaletteCommand[] {
  if (!onProjectPage || matched.length === 0) return [...matched];
  const seen = new Set<string>();
  const switched: PaletteCommand[] = [];
  for (const command of matched) {
    const twin = switchedProjectCommandTwinFor(command);
    const next = twin?.kind === 'export'
      ? buildProjectExportTwinCommand(allCommands.find(entry => entry.id === twin.projectCommandId) ?? command, words)
      : command;
    if (seen.has(next.id)) continue;
    seen.add(next.id);
    switched.push(next);
  }
  return switched;
}
