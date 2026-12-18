import type { AskEngineChipKind } from './askEngineChipKind';

export const ASK_ENGINE_CHIP_COPY = Object.freeze({
  label: Object.freeze({
    device: 'On this device',
    // Three of the attention states are a connected engine that Send still goes to, so this makes no device claim.
    attention: 'Needs attention',
    // Connected says a model can be used, not that these words go to it: the device may still draft them.
    ready: 'Model available',
    working: 'Using a model',
    linking: 'Connecting',
    unchecked: 'Not checked yet',
    checking: 'Checking…',
  } satisfies Record<AskEngineChipKind, string>),
  imagesOn: 'Images on',
  imagesOff: 'Images off',
  /** The tip while nothing is known: the engine state's own label ("Checking…") would claim a check that is not running. */
  uncheckedTip: 'Engine not checked yet. Click to check.',
});

/** The tip is the engine state's own label, then whether paid images are on once an engine is connected. */
export function askEngineChipTip(stateLabel: string, images: 'on' | 'off' | null): string {
  if (images === null) return stateLabel;
  return `${stateLabel} · ${images === 'on' ? ASK_ENGINE_CHIP_COPY.imagesOn : ASK_ENGINE_CHIP_COPY.imagesOff}`;
}

/**
 * The button's name holds its visible words, so a spoken "On this device" still finds it. A tip that already says
 * them is the whole name: "Checking…, Checking…" is read twice.
 */
export function askEngineChipName(kind: AskEngineChipKind, tip: string): string {
  const label = ASK_ENGINE_CHIP_COPY.label[kind];
  return tip.toLowerCase().includes(label.toLowerCase()) ? tip : `${label}, ${tip}`;
}
