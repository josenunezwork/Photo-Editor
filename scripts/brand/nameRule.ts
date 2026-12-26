import { APP_NAME, APP_SHORT_NAME } from '@/lib/brand';

const APP_NAME_PATTERN = new RegExp(String.raw`GIMPshop|\b(?:${[APP_NAME, APP_SHORT_NAME].map(name => name.replace(/[.]/gu, '\\.')).join('|')})\b`, 'u');

/** Words for a model or an agent, and the engine's own errors: exchanged, pinned, and not what a person reads. */
const NAME_KEPT_DIRECTORIES: readonly string[] = [
  'src/lib/brand.ts', 'desktop/src/brand.ts', 'src/engine/', 'src/driver/',
  'src/lib/automation/agent/', 'src/lib/automation/provider/', 'src/lib/automation/recipe/',
  'src/lib/automation/project/projectIntentDisclosure.ts', 'src/lib/automation/project/projectIntentPlanningContract.ts',
  'src/lib/automation/project/projectVisualAnalysisPlanning.ts', 'src/lib/automation/studio/prepareCandidate.ts',
];

/** Stored or matched text, by file: how many lines hold the name of the day it was written. */
export const NAME_KEPT: Readonly<Record<string, number>> = {
  // Compared with the sentence the renderer throws.
  'src/ui/canvas/engineErrorCopy.ts': 1,
  // The desktop app's data folder.
  'src/ui/automation/agentRun/generalImage/desktopEngineStart.ts': 1,
  // Written by `npm run brand`: this file imports nothing.
  'src/lib/platform/host/desktopBridgeContract.ts': 1,
  // The one place that tells a person the old name.
  'src/ui/whatsNew/whatsNewTable.tsx': 1,
};

/** The same for `desktop/src`: the keychain item and the data folders. */
export const DESKTOP_NAME_KEPT: Readonly<Record<string, number>> = {
  'desktop/src/main.ts': 2,
  'desktop/src/sections/folders.ts': 1,
  'desktop/src/sections/models.ts': 1,
};

/** Identifiers spell the name `Gimpshop`, so they never match. */
export function appNameRule(backlog: Readonly<Record<string, number>>) {
  return {
    rule: "the app's name is spelled out; use APP_NAME or APP_SHORT_NAME from src/lib/brand.ts, or count it in NAME_KEPT if it is stored or exchanged",
    pattern: APP_NAME_PATTERN,
    excludeDirectories: NAME_KEPT_DIRECTORIES,
    extensions: ['.ts', '.tsx'],
    skipComments: true,
    backlog,
  };
}
