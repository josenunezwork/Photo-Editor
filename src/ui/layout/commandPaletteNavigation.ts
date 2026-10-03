import { firstActiveResultIndex, type PaletteCommandMatch } from '@/lib/command/commandPalette';

/** Command identity survives corpus refresh; missing inspection stays inert until explicit navigation. */
export interface CommandPaletteNavigation {
  readonly commandId: string | null;
  readonly page: number;
  readonly missing: boolean;
  readonly chooseInitial: boolean;
}

export function initialCommandPaletteNavigation(): CommandPaletteNavigation {
  return { commandId: null, page: 0, missing: false, chooseInitial: true };
}

export function inspectedCommandPaletteNavigation(commandId: string | null, page: number): CommandPaletteNavigation {
  return { commandId, page, missing: false, chooseInitial: false };
}

export function reconcileCommandPaletteNavigation(
  navigation: CommandPaletteNavigation,
  matches: readonly PaletteCommandMatch[],
  ordinaryCount: number,
  pageSize: number,
): { navigation: CommandPaletteNavigation; scopedIndex: number; activeIndex: number } {
  const lastPage = Math.max(0, Math.ceil(ordinaryCount / pageSize) - 1);
  let page = Math.min(navigation.page, lastPage);
  const firstActive = navigation.chooseInitial ? firstActiveResultIndex(matches) : -1;
  const firstOnInitialPage = firstActive >= pageSize && ordinaryCount > pageSize ? 0 : firstActive;
  let scopedIndex = navigation.missing ? -1 : navigation.chooseInitial
    ? firstOnInitialPage
    : navigation.commandId === null ? -1 : matches.findIndex((match) => match.command.id === navigation.commandId);
  const missing = navigation.missing || (!navigation.chooseInitial && navigation.commandId !== null && scopedIndex < 0);
  if (missing) scopedIndex = -1;
  if (scopedIndex >= 0) page = Math.min(Math.floor(scopedIndex / pageSize), lastPage);
  const commandId = navigation.chooseInitial && scopedIndex >= 0
    ? matches[scopedIndex].command.id : navigation.commandId;
  const chooseInitial = navigation.chooseInitial && scopedIndex < 0;
  const next = page === navigation.page && missing === navigation.missing
    && commandId === navigation.commandId && chooseInitial === navigation.chooseInitial
    ? navigation : { commandId, page, missing, chooseInitial };
  return { navigation: next, scopedIndex, activeIndex: scopedIndex < 0 ? -1 : scopedIndex - page * pageSize };
}
