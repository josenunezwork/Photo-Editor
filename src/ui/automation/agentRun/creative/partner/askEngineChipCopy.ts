import { ENGINE_STATE_WORDS } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import type { AskEngineChipKind } from './askEngineChipKind';

type ShownKind = Exclude<AskEngineChipKind, 'hidden'>;

export const ASK_ENGINE_CHIP_COPY = Object.freeze({
  /** The tip, and the button's name, for each look the chip can show. */
  tip: Object.freeze({
    on: ENGINE_STATE_WORDS.on,
    working: ENGINE_STATE_WORDS.working,
    off: ENGINE_STATE_WORDS.off,
    attention: ENGINE_STATE_WORDS.attention,
  } satisfies Record<ShownKind, string>),
  /** Visible words: none while on, so an idle engine is a glyph and only work, loss or trouble earns a word. */
  label: Object.freeze({
    on: null,
    working: ENGINE_STATE_WORDS.working,
    off: ENGINE_STATE_WORDS.off,
    attention: ENGINE_STATE_WORDS.attention,
  } satisfies Record<ShownKind, string | null>),
  /** The tip while the on engine is the replay stand-in: a scripted engine is never named as a real one that is on. */
  standInTip: ENGINE_STATE_WORDS.standIn,
  imagesOn: 'Paid images on',
  imagesOff: 'Paid images off',
});

/** The tip is the look's own words, then whether paid images are on once an engine is connected. */
export function askEngineChipTip(stateLabel: string, images: 'on' | 'off' | null): string {
  if (images === null) return stateLabel;
  return `${stateLabel} · ${images === 'on' ? ASK_ENGINE_CHIP_COPY.imagesOn : ASK_ENGINE_CHIP_COPY.imagesOff}`;
}

/**
 * The button's name holds its visible words, so a spoken "Engine off" still finds it. A tip that already says them is
 * the whole name: "Engine off, Engine off" is read twice.
 */
export function askEngineChipName(kind: ShownKind, tip: string): string {
  const label = ASK_ENGINE_CHIP_COPY.label[kind];
  return label === null || tip.toLowerCase().includes(label.toLowerCase()) ? tip : `${label}, ${tip}`;
}
