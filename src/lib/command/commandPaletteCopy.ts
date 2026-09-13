import type { PaletteCommand } from './commandPaletteCore';

export function commandPaletteFavoriteCommandAriaLabel(command: PaletteCommand): string {
  const parts = [
    (command.enabled ? 'Run favorite command ' : 'Favorite command ') + command.title,
    command.group,
  ];

  if (command.shortcut) {
    parts.push('shortcut ' + command.shortcut);
  }

  if (!command.enabled) {
    const reason = command.disabledReason?.trim();
    parts.push(reason ? 'unavailable: ' + reason : 'unavailable');
  }

  return parts.join(', ');
}
