import { firstTexts, storedRows, textRow } from '@/lib/platform/storedList';

export const MAX_FAVORITE_COMMANDS = 24;
export const FAVORITE_COMMANDS_STORAGE_KEY = 'gimpshop.favoriteCommands.v1';

/** The commands a person pinned with the star, newest first. Unlike the recent ones, use never drops one. */
export const favoriteCommands = storedRows({ key: FAVORITE_COMMANDS_STORAGE_KEY, row: textRow, tidy: firstTexts(MAX_FAVORITE_COMMANDS) });
