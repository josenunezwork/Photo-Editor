import { firstTexts, storedRows, textRow } from '@/lib/platform/storedList';

export const MAX_RECENT_COMMANDS = 20;
export const RECENT_COMMANDS_STORAGE_KEY = 'gimpshop.recentCommands.v1';
const recent = storedRows({ key: RECENT_COMMANDS_STORAGE_KEY, row: textRow, tidy: firstTexts(MAX_RECENT_COMMANDS) });

export const loadRecentCommands = (): string[] => [...recent.read()];

/** Puts the command in front and gives back the list. */
export const rememberRecentCommand = (id: string): string[] => [...recent.change(ids => [id, ...ids]).value];

export function clearRecentCommands(): void { recent.change(() => []); }
