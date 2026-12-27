import { useRef } from 'react';
import type { PaletteCommand } from '@/lib/command/commandPalette';
import { readLayerCommandId } from '@/lib/command/layerNames';
import { askToolsFor, type AskToolOffer } from './askEnginePrompt';

/**
 * The buttons under a message. Pressing the first of two changes the photo and Ask takes it up afresh, without its reply
 * (`takenUp`); the buttons then stay for the second press, as the menus have them now: enabled or not, under present titles.
 */
export function useAskToolOffer(read: AskToolOffer | null, messageId: string | undefined, takenUp: boolean, commands: readonly PaletteCommand[]): Readonly<{ offer: AskToolOffer | null; held: boolean }> {
  const shown = useRef<{ messageId: string | undefined; offer: AskToolOffer } | null>(null);
  if (read && read.commands.length > 0) shown.current = { messageId, offer: read };
  else if (takenUp && messageId !== undefined && shown.current?.messageId === messageId) {
    const { offer } = shown.current;
    return { held: true, offer: { ...offer, commands: [...offer.words].flatMap(([id, words]) =>
      // A button for a named layer is in no menu; its words are read again, for the layer as it is now.
      (readLayerCommandId(id).layerId === null ? commands : askToolsFor(commands, words, words)).find(command => command.id === id) ?? []) } };
  }
  return { held: false, offer: read };
}
