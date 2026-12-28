/** What a capture may still do, asked between its steps. Until its last pixel is read the photo must stay as it is; after that it only has to be wanted. */
export interface RecoveryCaptureTurn {
  readonly goesOn: () => boolean;
  /** From here on one layer is read; `pixels` names the state it is in. A stroke begun and taken back meanwhile leaves the photo the same, but not what was read. */
  readonly beginLayer: (pixels: () => string) => void;
  /** After the check that follows a read, never before it: a photo changed during its last read is not one moment. */
  readonly noteRead: (count?: number) => void;
  /** The capture needs the renderer no more. */
  readonly release: () => void;
}

export function createRecoveryCaptureTurn({ reads, isCurrent, isStillWanted, onPixelsRead }: {
  reads: number;
  isCurrent?: () => boolean;
  isStillWanted?: () => boolean;
  onPixelsRead?: (whole: boolean) => void;
}): RecoveryCaptureTurn {
  let left = reads;
  let released = false;
  let isSteady = (): boolean => true;
  const release = (whole = false): void => {
    if (released) return;
    released = true;
    onPixelsRead?.(whole);
  };
  const noteRead = (count = 1): void => {
    left -= count;
    if (left <= 0) release(true);
  };
  noteRead(0);
  return {
    goesOn: () => (left > 0 ? isSteady() && (isCurrent?.() ?? true) : isStillWanted?.() ?? true),
    beginLayer: (pixels) => { const begun = pixels(); isSteady = () => pixels() === begun; },
    noteRead,
    release: () => { release(); },
  };
}
